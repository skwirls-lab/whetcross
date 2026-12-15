/** Reports, routing, and the admin tools (§13.3–13.5). */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { LIMITS, idSchema, type Plan, type ReportTargetType } from '@app/shared';
import { FieldValue, action, auth, db, ensure, getProfile, now } from './core';
import { notify, notifyMany } from './notify';
import { RESEND_API_KEY, SUPPORT_EMAIL, isEmulator, secretValue } from './params';

export async function adminUids(): Promise<string[]> {
  return ((await db.doc('adminData/admins').get()).data()?.uids as string[] | undefined) ?? [];
}

/** Optional email to the support address. Does nothing unless both the address and the key are configured. */
export async function emailSupport(subject: string, text: string) {
  const to = SUPPORT_EMAIL.value();
  const key = secretValue(RESEND_API_KEY, 'RESEND_API_KEY');
  // Never from the emulator: tests and local runs must not reach outside services.
  if (!to || !key || isEmulator()) {
    console.log(JSON.stringify({ event: 'email_skipped', reason: !to ? 'no support address' : !key ? 'email key unset or disabled' : 'emulator', subject }));
    return;
  }
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM || 'onboarding@resend.dev', to: [to], subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error('email failed', e);
  }
}

/** Adds an item to the admin queue and tells every admin. A key makes the call safe to repeat. */
export async function alertAdmins(title: string, detail: string, key: string, extra: { kind?: 'review' | 'report' | 'alert' | 'unpublished'; path?: string | null; planId?: string | null; link?: string } = {}) {
  const ref = db.doc(`adminQueue/${key.replace(/[^\w-]/g, '_').slice(0, 120)}`);
  await ref.set({ kind: extra.kind ?? 'alert', title, detail, path: extra.path ?? null, planId: extra.planId ?? null, status: 'open', createdAt: now() });
  await notifyMany(await adminUids(), { type: 'admin', title, body: detail.slice(0, 160), link: extra.link ?? '/admin', tag: `adm_${ref.id}` });
  await emailSupport(title, detail);
}

// ---------- reports ----------

const TARGETS: Record<ReportTargetType, RegExp> = {
  post: /^posts\/[\w-]+$/,
  comment: /^(posts|prayerRequests)\/[\w-]+\/comments\/[\w-]+$|^churches\/[\w-]+\/announcements\/[\w-]+\/comments\/[\w-]+$|^groups\/[\w-]+\/planRuns\/[\w-]+\/days\/\d+\/comments\/[\w-]+$/,
  prayer: /^prayerRequests\/[\w-]+$/,
  plan: /^plans\/[\w-]+$/,
  profile: /^users\/[\w-]+$/,
  group: /^groups\/[\w-]+$/,
  church: /^churches\/[\w-]+$/,
  announcement: /^churches\/[\w-]+\/announcements\/[\w-]+$/,
};

action(
  'report',
  z.object({ targetType: z.enum(['post', 'comment', 'prayer', 'plan', 'profile', 'group', 'church', 'announcement']), targetPath: z.string().max(400), reason: z.string().trim().min(3).max(1000), groupId: idSchema.optional() }),
  { rate: [20, 86400] },
  async (ctx, d) => {
    ensure(TARGETS[d.targetType].test(d.targetPath), 'invalid-argument', 'Unknown item.');
    const target = await db.doc(d.targetPath).get();
    ensure(target.exists, 'not-found', 'That item is no longer there.');
    const data = target.data()!;
    const parts = d.targetPath.split('/');
    // A comment has no audience of its own: it belongs to the groups and churches its post or request was shared with.
    const home = d.targetType === 'comment' && (parts[0] === 'posts' || parts[0] === 'prayerRequests') ? ((await db.doc(`${parts[0]}/${parts[1]}`).get()).data() ?? {}) : data;
    const shared = (k: 'groupIds' | 'churchIds') => (d.targetType === 'plan' ? [] : ((home[k] as string[] | undefined) ?? []));
    const groupIds = parts[0] === 'groups' ? [parts[1]!] : shared('groupIds');
    const churchIds = parts[0] === 'churches' ? [parts[1]!] : shared('churchIds');
    // The first is the one the reporter was looking at, when they said so.
    const groupId = d.groupId && groupIds.includes(d.groupId) ? d.groupId : (groupIds[0] ?? null);
    const churchId = churchIds[0] ?? null;
    // One report per person per item.
    const id = createHash('sha256').update(`${ctx.uid}:${d.targetPath}`).digest('hex').slice(0, 32);
    const created = await db
      .doc(`reports/${id}`)
      .create({ reporter: ctx.uid, targetType: d.targetType, targetPath: d.targetPath, targetOwner: (data.authorUid as string | null | undefined) ?? (d.targetType === 'profile' ? parts[1]! : null), groupId, churchId, groupIds, churchIds, reason: d.reason, status: 'open', createdAt: now() })
      .then(() => true, () => false);
    if (!created) return { already: true };

    // Open reports only: ones an admin or leader has already dealt with do not count against the item again.
    const count = (await db.collection('reports').where('targetPath', '==', d.targetPath).where('status', '==', 'open').count().get()).data().count;
    const summary = `Reported ${d.targetType}: “${d.reason.slice(0, 200)}”`;

    if (d.targetType === 'plan') {
      const plan = data as Plan;
      await target.ref.update({ reportCount: count });
      if (plan.scope === 'public' && plan.listed && count >= LIMITS.reportsToUnpublish) {
        await target.ref.update({ listed: false, status: 'unpublished' });
        await alertAdmins('A devotional was unpublished after reports', `“${plan.title}” received ${count} reports and has been taken out of the library until you decide.`, `unpub_${target.id}`, { kind: 'unpublished', path: d.targetPath, planId: target.id, link: '/admin?tab=review' });
        if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: 'Your devotional is under review', body: `“${plan.title}” was reported and is hidden while we take a look.`, link: `/plans/${target.id}` });
        return { already: false };
      }
    }
    // Route to the people who can act: group leaders, church admins, and always the app admins.
    const to = new Set<string>();
    const tell = async (members: FirebaseFirestore.Query, link: string) => {
      const uids = (await members.get()).docs.map((m) => m.id).filter((u) => u !== ctx.uid && !to.has(u));
      uids.forEach((u) => to.add(u));
      await notifyMany(uids, { type: 'report', title: 'Something was reported', body: summary, link, tag: `rep_${id}` });
    };
    for (const g of groupIds) await tell(db.collection(`groups/${g}/members`).where('role', 'in', ['owner', 'leader']), `/groups/${g}?tab=reports`);
    for (const c of churchIds) await tell(db.collection(`churches/${c}/members`).where('role', '==', 'admin'), `/churches/${c}?tab=reports`);
    await alertAdmins('New report', summary, `rep_${id}`, { kind: 'report', path: d.targetPath, link: '/admin?tab=reports' });
    return { already: false };
  },
);

/** Leaders see open reports about content in their group or church. */
action('listReports', z.object({ groupId: idSchema.optional(), churchId: idSchema.optional() }), {}, async (ctx, d) => {
  const open = db.collection('reports').where('status', '==', 'open');
  let q: FirebaseFirestore.Query = open;
  // Reports name every group and church the item was shared with; older ones named only the first.
  let also: FirebaseFirestore.Query | null = null;
  if (d.groupId) {
    const role = (await db.doc(`groups/${d.groupId}/members/${ctx.uid}`).get()).data()?.role;
    ensure(ctx.admin || role === 'owner' || role === 'leader', 'permission-denied', 'Only group leaders can see reports.');
    q = open.where('groupIds', 'array-contains', d.groupId);
    also = open.where('groupId', '==', d.groupId);
  } else if (d.churchId) {
    ensure(ctx.admin || (await db.doc(`churches/${d.churchId}/members/${ctx.uid}`).get()).data()?.role === 'admin', 'permission-denied', 'Only church admins can see reports.');
    q = open.where('churchIds', 'array-contains', d.churchId);
    also = open.where('churchId', '==', d.churchId);
  } else ensure(ctx.admin, 'permission-denied', 'Administrators only.');
  const found = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const x of [q, also]) if (x) for (const r of (await x.limit(100).get()).docs) found.set(r.id, r);
  return {
    reports: await Promise.all(
      [...found.values()].slice(0, 100).map(async (r) => {
        const x = r.data();
        const t = (await db.doc(x.targetPath).get()).data();
        return { id: r.id, targetType: x.targetType, targetPath: x.targetPath, reason: x.reason, createdAt: x.createdAt?.toMillis?.() ?? 0, preview: t ? String(t.text ?? t.title ?? t.name ?? t.displayName ?? '').slice(0, 300) : null, authorName: t ? String(t.authorName ?? t.displayName ?? '') : '' };
      }),
    ),
  };
});

action('resolveReport', z.object({ id: idSchema, remove: z.boolean().default(false) }), {}, async (ctx, d) => {
  const ref = db.doc(`reports/${d.id}`);
  const r = (await ref.get()).data();
  ensure(r, 'not-found', 'That report is no longer there.');
  const groupIds = [...new Set([...((r.groupIds as string[] | undefined) ?? []), ...(r.groupId ? [r.groupId as string] : [])])];
  const churchIds = [...new Set([...((r.churchIds as string[] | undefined) ?? []), ...(r.churchId ? [r.churchId as string] : [])])];
  // The groups and churches this person may moderate, out of the ones the item was shared with.
  const myGroups: string[] = [];
  const myChurches: string[] = [];
  if (!ctx.admin) {
    for (const g of groupIds) if (['owner', 'leader'].includes((await db.doc(`groups/${g}/members/${ctx.uid}`).get()).data()?.role)) myGroups.push(g);
    for (const c of churchIds) if ((await db.doc(`churches/${c}/members/${ctx.uid}`).get()).data()?.role === 'admin') myChurches.push(c);
  }
  ensure(ctx.admin || myGroups.length || myChurches.length, 'permission-denied', 'You cannot resolve this report.');
  const type = r.targetType as ReportTargetType;
  const path = r.targetPath as string;
  if (d.remove) {
    if (type === 'comment' || type === 'announcement') await db.recursiveDelete(db.doc(path));
    else if (type === 'post') {
      // A leader removes the post from their group; an admin removes it everywhere.
      const snap = await db.doc(path).get();
      if (snap.exists) {
        ensure(ctx.admin || myGroups.length, 'permission-denied', 'Only a group leader or an administrator can remove this.');
        const left = ctx.admin ? [] : ((snap.data()!.groupIds as string[]) ?? []).filter((g) => !myGroups.includes(g));
        if (snap.id.startsWith('s_')) await db.doc(`sessions/${snap.id.slice(2)}`).update(ctx.admin ? { groupIds: left, friends: false } : { groupIds: left }).catch(() => {});
        if (!left.length && (ctx.admin || (!snap.data()!.friends && !((snap.data()!.churchIds as string[] | undefined) ?? []).length))) await db.recursiveDelete(snap.ref);
        else await snap.ref.update({ groupIds: left });
      }
    } else if (type === 'prayer') {
      // An admin removes the request altogether. A leader or church admin takes it out of their own group or church;
      // the other audiences it was shared with keep it.
      const { authorOf, deletePrayerInternal, removePrayerFromAudiences } = await import('./prayer');
      if (ctx.admin || (await authorOf(path.split('/')[1]!)) === ctx.uid) await deletePrayerInternal(path.split('/')[1]!);
      else await removePrayerFromAudiences(path.split('/')[1]!, { groupIds: myGroups, churchIds: myChurches });
    } else ensure(ctx.admin && false, 'failed-precondition', 'Use the admin tools to act on this kind of item.');
  }
  const same = await db.collection('reports').where('targetPath', '==', r.targetPath).get();
  // A leader answers for their own group or church. If the item is still there for other groups or churches, the
  // reports stay open for those; otherwise they are closed, along with their entries in the admin queue.
  const stillThere = type === 'post' || type === 'prayer' ? (await db.doc(path).get()).exists : !d.remove;
  await Promise.all(
    same.docs.map(async (x) => {
      const data = x.data();
      const g = [...new Set([...((data.groupIds as string[] | undefined) ?? []), ...(data.groupId ? [data.groupId as string] : [])])].filter((id) => !myGroups.includes(id));
      const c = [...new Set([...((data.churchIds as string[] | undefined) ?? []), ...(data.churchId ? [data.churchId as string] : [])])].filter((id) => !myChurches.includes(id));
      const others = !ctx.admin && (type === 'post' || type === 'prayer') && stillThere && d.remove && (g.length > 0 || c.length > 0);
      if (others) return void (await x.ref.update({ groupIds: g, churchIds: c, groupId: g[0] ?? null, churchId: c[0] ?? null }));
      await x.ref.update({ status: 'resolved', resolvedBy: ctx.uid, resolvedAt: now() });
      await db.doc(`adminQueue/rep_${x.id}`).set({ status: 'done' }, { merge: true }).catch(() => {});
    }),
  );
});

// ---------- admin tools ----------

action('adminLookupUser', z.object({ query: z.string().trim().min(1).max(200) }), { admin: true }, async (_ctx, d) => {
  let uid: string | null = null;
  if (d.query.includes('@')) uid = await auth.getUserByEmail(d.query).then((u) => u.uid, () => null);
  if (!uid) uid = ((await db.doc(`usernames/${d.query.toLowerCase().replace(/^@/, '')}`).get()).data()?.uid as string | undefined) ?? null;
  if (!uid && (await db.doc(`users/${d.query}`).get()).exists) uid = d.query;
  if (!uid) return { user: null };
  const [p, ent, idx, stats, a] = await Promise.all([getProfile(uid), db.doc(`users/${uid}/private/entitlement`).get(), db.doc(`users/${uid}/private/memberIndex`).get(), db.doc(`users/${uid}/private/stats`).get(), auth.getUser(uid).catch(() => null)]);
  return {
    user: {
      uid,
      displayName: p?.displayName ?? '',
      username: p?.username ?? '',
      email: a?.email ?? null,
      createdAt: a?.metadata.creationTime ?? null,
      lastSignIn: a?.metadata.lastSignInTime ?? null,
      entitlement: ent.data() ?? null,
      groups: (idx.data()?.groupIds ?? []).length,
      totalSessions: stats.data()?.totalSessions ?? 0,
    },
  };
});

action('adminSetUser', z.object({ uid: z.string().min(1).max(128), tier: z.enum(['free', 'supporter']).optional(), suspended: z.boolean().optional(), suspendedFromPublishing: z.boolean().optional() }), { admin: true }, async (ctx, d) => {
  const patch: Record<string, unknown> = {};
  if (d.tier) Object.assign(patch, { tier: d.tier, source: d.tier === 'supporter' ? 'admin' : 'default', expiresAt: null });
  if (d.suspended !== undefined) patch.suspended = d.suspended;
  if (d.suspendedFromPublishing !== undefined) patch.suspendedFromPublishing = d.suspendedFromPublishing;
  await db.doc(`users/${d.uid}/private/entitlement`).set(patch, { merge: true });
  if (d.suspended !== undefined) await auth.updateUser(d.uid, { disabled: d.suspended }).catch(() => {});
  console.log(JSON.stringify({ event: 'admin_set_user', by: ctx.uid, target: d.uid, patch }));
});

action('adminVerifyChurch', z.object({ churchId: idSchema, verified: z.boolean() }), { admin: true }, async (_ctx, d) => {
  await db.doc(`churches/${d.churchId}`).update({ verified: d.verified });
});

action('adminSetAiConfig', z.object({ enabled: z.boolean().optional(), monthlyBudgetUsd: z.number().min(0).max(10_000).optional() }), { admin: true }, async (_ctx, d) => {
  await db.doc('config/ai').set(d, { merge: true });
});

action(
  'adminSetTranslations',
  z.object({ remote: z.array(z.object({ id: z.string().regex(/^[A-Z0-9]{2,10}$/), name: z.string().trim().min(1).max(80), copyright: z.string().trim().max(1000), apiBibleId: z.string().trim().min(1).max(64), offlineAllowed: z.boolean() })).max(20) }),
  { admin: true },
  async (_ctx, d) => {
    await db.doc('config/translations').set({ remote: d.remote, updatedAt: now() });
  },
);

action('adminRebuildUser', z.object({ uid: z.string().min(1).max(128) }), { admin: true }, async (_ctx, d) => {
  const { rebuildUser } = await import('./sessions');
  return rebuildUser(d.uid);
});

action('adminCloseQueueItem', z.object({ id: z.string().min(1).max(200) }), { admin: true }, async (_ctx, d) => {
  await db.doc(`adminQueue/${d.id}`).update({ status: 'done' });
});

/** Daily job: a small set of numbers for the admin metrics page. */
export async function computeMetrics() {
  const day = new Date().toISOString().slice(0, 10);
  const since = (days: number) => new Date(Date.now() - days * 86400_000);
  const count = async (q: FirebaseFirestore.Query) => (await q.count().get()).data().count;
  const [users, groups, churches, sessionsDay, sessionsWeek, plans] = await Promise.all([
    count(db.collection('users')),
    count(db.collection('groups')),
    count(db.collection('churches')),
    count(db.collection('sessions').where('createdAt', '>=', since(1))),
    count(db.collection('sessions').where('createdAt', '>=', since(7))),
    count(db.collection('plans').where('listed', '==', true)),
  ]);
  const week = await db.collection('sessions').where('createdAt', '>=', since(7)).select('uid').limit(20_000).get();
  const weeklyActive = new Set(week.docs.map((s) => s.data().uid)).size;
  const row = { day, users, groups, churches, sessionsDay, sessionsWeek, weeklyActive, publicPlans: plans, at: now() };
  await db.doc(`adminData/metrics/days/${day}`).set(row);
  await db.doc('adminData/metrics').set({ latest: row, counters: FieldValue.delete() }, { merge: true });
}
