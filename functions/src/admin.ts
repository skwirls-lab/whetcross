/** Reports, routing, and the admin tools (§13.3–13.5). */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { LIMITS, idSchema, type Plan, type ReportTargetType } from '@app/shared';
import { FieldValue, action, auth, db, ensure, getProfile, now } from './core';
import { notify, notifyMany } from './notify';
import { RESEND_API_KEY, SUPPORT_EMAIL, secretValue } from './params';

export async function adminUids(): Promise<string[]> {
  return ((await db.doc('adminData/admins').get()).data()?.uids as string[] | undefined) ?? [];
}

/** Optional email to the support address. Does nothing unless both the address and the key are configured. */
export async function emailSupport(subject: string, text: string) {
  const to = SUPPORT_EMAIL.value();
  const key = secretValue(RESEND_API_KEY, 'RESEND_API_KEY');
  if (!to || !key) return;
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
    const groupId = parts[0] === 'groups' ? parts[1]! : (d.groupId && ((data.groupIds as string[] | undefined) ?? []).includes(d.groupId) ? d.groupId : (((data.groupIds as string[] | undefined) ?? [])[0] ?? null));
    const churchId = parts[0] === 'churches' ? parts[1]! : null;
    // One report per person per item.
    const id = createHash('sha256').update(`${ctx.uid}:${d.targetPath}`).digest('hex').slice(0, 32);
    const created = await db
      .doc(`reports/${id}`)
      .create({ reporter: ctx.uid, targetType: d.targetType, targetPath: d.targetPath, targetOwner: (data.authorUid as string | null | undefined) ?? (d.targetType === 'profile' ? parts[1]! : null), groupId, churchId, reason: d.reason, status: 'open', createdAt: now() })
      .then(() => true, () => false);
    if (!created) return { already: true };

    const count = (await db.collection('reports').where('targetPath', '==', d.targetPath).count().get()).data().count;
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
    if (groupId && d.targetType !== 'plan') for (const m of (await db.collection(`groups/${groupId}/members`).where('role', 'in', ['owner', 'leader']).get()).docs) to.add(m.id);
    if (churchId) for (const m of (await db.collection(`churches/${churchId}/members`).where('role', '==', 'admin').get()).docs) to.add(m.id);
    to.delete(ctx.uid);
    await notifyMany([...to], { type: 'report', title: 'Something was reported', body: summary, link: groupId ? `/groups/${groupId}?tab=reports` : `/churches/${churchId}?tab=reports`, tag: `rep_${id}` });
    await alertAdmins('New report', summary, `rep_${id}`, { kind: 'report', path: d.targetPath, link: '/admin?tab=reports' });
    return { already: false };
  },
);

/** Leaders see open reports about content in their group or church. */
action('listReports', z.object({ groupId: idSchema.optional(), churchId: idSchema.optional() }), {}, async (ctx, d) => {
  let q: FirebaseFirestore.Query = db.collection('reports').where('status', '==', 'open');
  if (d.groupId) {
    const role = (await db.doc(`groups/${d.groupId}/members/${ctx.uid}`).get()).data()?.role;
    ensure(ctx.admin || role === 'owner' || role === 'leader', 'permission-denied', 'Only group leaders can see reports.');
    q = q.where('groupId', '==', d.groupId);
  } else if (d.churchId) {
    ensure(ctx.admin || (await db.doc(`churches/${d.churchId}/members/${ctx.uid}`).get()).data()?.role === 'admin', 'permission-denied', 'Only church admins can see reports.');
    q = q.where('churchId', '==', d.churchId);
  } else ensure(ctx.admin, 'permission-denied', 'Administrators only.');
  const snap = await q.limit(100).get();
  return {
    reports: await Promise.all(
      snap.docs.map(async (r) => {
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
  let allowed = ctx.admin;
  if (!allowed && r.groupId) allowed = ['owner', 'leader'].includes((await db.doc(`groups/${r.groupId}/members/${ctx.uid}`).get()).data()?.role);
  if (!allowed && r.churchId) allowed = (await db.doc(`churches/${r.churchId}/members/${ctx.uid}`).get()).data()?.role === 'admin';
  ensure(allowed, 'permission-denied', 'You cannot resolve this report.');
  if (d.remove) {
    const type = r.targetType as ReportTargetType;
    const path = r.targetPath as string;
    if (type === 'comment' || type === 'announcement') await db.recursiveDelete(db.doc(path));
    else if (type === 'post') {
      // A leader removes the post from their group; an admin removes it everywhere.
      const snap = await db.doc(path).get();
      if (snap.exists) {
        const groupIds = ctx.admin ? [] : ((snap.data()!.groupIds as string[]) ?? []).filter((g) => g !== r.groupId);
        if (snap.id.startsWith('s_')) await db.doc(`sessions/${snap.id.slice(2)}`).update(ctx.admin ? { groupIds, friends: false } : { groupIds }).catch(() => {});
        if (!groupIds.length && (ctx.admin || !snap.data()!.friends)) await db.recursiveDelete(snap.ref);
        else await snap.ref.update({ groupIds });
      }
    } else if (type === 'prayer') {
      const { deletePrayerInternal } = await import('./prayer');
      ensure(ctx.admin || r.groupId, 'permission-denied', 'Only an administrator can remove this.');
      await deletePrayerInternal(path.split('/')[1]!);
    } else ensure(ctx.admin && false, 'failed-precondition', 'Use the admin tools to act on this kind of item.');
  }
  const same = await db.collection('reports').where('targetPath', '==', r.targetPath).get();
  await Promise.all(same.docs.map((x) => x.ref.update({ status: 'resolved', resolvedBy: ctx.uid, resolvedAt: now() })));
  await db.doc(`adminQueue/rep_${d.id}`).set({ status: 'done' }, { merge: true }).catch(() => {});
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
