import { z } from 'zod';
import { defaultSettings, displayNameSchema, idSchema, LIMITS, timeZoneSchema, usernameSchema, type UserProfile } from '@app/shared';
import { FieldPath } from 'firebase-admin/firestore';
import { action, auth, db, deleteQuery, deleteTree, ensure, fail, friendUids, getMemberIndex, getProfile, now, publicUser, Timestamp, FieldValue, isBlockedEitherWay, friendshipId } from './core';
import { ADMIN_EMAILS } from './params';
import { leaveGroupInternal } from './groups';
import { pushToDevices } from './notify';
import { leaveChurchInternal } from './churches';
import { leaveRun } from './plans';
import { deletePrayerInternal, prayedMarkRef } from './prayer';

const TRANSLATION = z.string().min(2).max(12);

action(
  'completeOnboarding',
  z.object({
    displayName: displayNameSchema,
    username: usernameSchema,
    age13: z.boolean(),
    acceptTerms: z.boolean(),
    timeZone: timeZoneSchema,
    translation: TRANSLATION,
    autoLog: z.enum(['ask', 'always', 'never']),
    dailyReminder: z.boolean(),
    reminderMinutes: z.number().int().min(0).max(1439),
  }),
  { onboarded: false, rate: [10, 3600] },
  async (ctx, d) => {
    if (!d.age13) {
      // Under-13s may not have an account: remove the sign-in entirely.
      await auth.deleteUser(ctx.uid).catch(() => {});
      fail('failed-precondition', 'You must be 13 or older to use this app. Your sign-in has been removed.');
    }
    ensure(d.acceptTerms, 'failed-precondition', 'Please accept the terms to continue.');
    const lower = d.username.toLowerCase();
    const user = await auth.getUser(ctx.uid);
    await db.runTransaction(async (tx) => {
      const userRef = db.doc(`users/${ctx.uid}`);
      const nameRef = db.doc(`usernames/${lower}`);
      const [u, n] = await Promise.all([tx.get(userRef), tx.get(nameRef)]);
      if (u.exists) fail('already-exists', 'Your account is already set up.');
      if (n.exists && n.data()!.uid !== ctx.uid) fail('already-exists', 'That username is taken. Try another.');
      const profile: Omit<UserProfile, 'createdAt'> = {
        displayName: d.displayName,
        username: d.username,
        usernameLower: lower,
        photoURL: user.photoURL ?? null,
        bio: '',
        discoverable: false,
        showStatsToFriends: false,
        onboarded: true,
      };
      const settings = defaultSettings(d.timeZone);
      settings.translation = d.translation;
      settings.autoLog = d.autoLog;
      settings.notifications.dailyReminder = d.dailyReminder;
      settings.notifications.reminderMinutes = d.reminderMinutes;
      tx.set(userRef, { ...profile, createdAt: now() });
      tx.set(nameRef, { uid: ctx.uid });
      tx.set(db.doc(`users/${ctx.uid}/private/settings`), { ...settings, ageConfirmedAt: now(), termsAcceptedAt: now() });
      tx.set(db.doc(`users/${ctx.uid}/private/memberIndex`), { groupIds: [], churchIds: [], friendCount: 0 });
      tx.set(db.doc('adminData/counters'), { users: FieldValue.increment(1) }, { merge: true });
    });
    return { ok: true };
  },
);

/** Grants the admin claim to verified accounts whose email is listed in ADMIN_EMAILS, and removes it otherwise. */
action('syncClaims', z.object({}), { onboarded: false, rate: [30, 3600] }, async (ctx) => {
  const admins = ADMIN_EMAILS.value().split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const should = ctx.emailVerified && !!ctx.email && admins.includes(ctx.email.toLowerCase());
  if (should === ctx.admin) return { changed: false };
  const user = await auth.getUser(ctx.uid);
  await auth.setCustomUserClaims(ctx.uid, { ...(user.customClaims ?? {}), admin: should });
  await db.doc('adminData/admins').set({ uids: should ? FieldValue.arrayUnion(ctx.uid) : FieldValue.arrayRemove(ctx.uid) }, { merge: true });
  return { changed: true };
});

action(
  'updateProfile',
  z.object({
    displayName: displayNameSchema.optional(),
    username: usernameSchema.optional(),
    bio: z.string().trim().max(LIMITS.bioMax).optional(),
    discoverable: z.boolean().optional(),
    showStatsToFriends: z.boolean().optional(),
  }),
  { rate: [30, 3600] },
  async (ctx, d) => {
    const userRef = db.doc(`users/${ctx.uid}`);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const cur = snap.data() as UserProfile;
      const patch: Record<string, unknown> = {};
      for (const k of ['displayName', 'bio', 'discoverable', 'showStatsToFriends'] as const) if (d[k] !== undefined) patch[k] = d[k];
      if (d.username && d.username.toLowerCase() !== cur.usernameLower) {
        const lower = d.username.toLowerCase();
        const nameRef = db.doc(`usernames/${lower}`);
        if ((await tx.get(nameRef)).exists) fail('already-exists', 'That username is taken. Try another.');
        tx.set(nameRef, { uid: ctx.uid });
        tx.delete(db.doc(`usernames/${cur.usernameLower}`));
        patch.username = d.username;
        patch.usernameLower = lower;
      } else if (d.username) patch.username = d.username;
      tx.update(userRef, patch);
    });
    // Keep the denormalized name on membership rows current.
    if (d.displayName || d.username) {
      const p = (await getProfile(ctx.uid))!;
      const idx = await getMemberIndex(ctx.uid);
      const row = { displayName: p.displayName, username: p.username, photoURL: p.photoURL };
      await Promise.all([
        ...idx.groupIds.map((g) => db.doc(`groups/${g}/members/${ctx.uid}`).update(row).catch(() => {})),
        ...idx.churchIds.map((c) => db.doc(`churches/${c}/members/${ctx.uid}`).update(row).catch(() => {})),
      ]);
    }
  },
);

action('findUser', z.object({ username: usernameSchema }), { rate: [60, 3600] }, async (ctx, d) => {
  const n = await db.doc(`usernames/${d.username.toLowerCase()}`).get();
  if (!n.exists) return { user: null };
  const uid = n.data()!.uid as string;
  const p = await getProfile(uid);
  if (!p || uid === ctx.uid || !p.discoverable || (await isBlockedEitherWay(ctx.uid, uid))) return { user: null };
  return { user: { uid, displayName: p.displayName, username: p.username, photoURL: p.photoURL } };
});

/** "Send me a test" in Settings: shows someone at once whether notifications reach their devices. Leaves no record in the list. */
action('testPush', z.object({}), { rate: [10, 3600] }, async (ctx) => pushToDevices(ctx.uid, { type: 'test', title: 'Notifications are working', body: 'This is what a reminder or an encouragement will look like.', link: '/settings', tag: 'test' }));

action('blockUser', z.object({ uid: idSchema, block: z.boolean() }), { rate: [60, 3600] }, async (ctx, d) => {
  ensure(d.uid !== ctx.uid, 'invalid-argument', 'You cannot block yourself.');
  const ref = db.doc(`blocks/${ctx.uid}_${d.uid}`);
  if (!d.block) return void (await ref.delete());
  // The name is kept on the block so the blocker can still recognise who to unblock; the profile itself is hidden both ways.
  const blockedName = (await getProfile(d.uid))?.displayName ?? null;
  await ref.set({ blocker: ctx.uid, blocked: d.uid, blockedName, createdAt: now() });
  // Blocking ends a friendship and clears pending requests in both directions.
  // In one transaction, so two calls at once (or a block racing an unfriend) take the count down once.
  const friendship = db.doc(`friendships/${friendshipId(ctx.uid, d.uid)}`);
  await db.runTransaction(async (tx) => {
    if (!(await tx.get(friendship)).exists) return;
    tx.delete(friendship);
    for (const u of [ctx.uid, d.uid]) tx.set(db.doc(`users/${u}/private/memberIndex`), { friendCount: FieldValue.increment(-1) }, { merge: true });
  });
  await Promise.all([db.doc(`friendRequests/${ctx.uid}_${d.uid}`).delete(), db.doc(`friendRequests/${d.uid}_${ctx.uid}`).delete()]);
  await Promise.all([db.doc(`users/${ctx.uid}/notifications/fr_${d.uid}`).delete(), db.doc(`users/${d.uid}/notifications/fr_${ctx.uid}`).delete()]);
  await Promise.all([deleteQuery(db.collection(`users/${ctx.uid}/feed`).where('authorUid', '==', d.uid)), deleteQuery(db.collection(`users/${d.uid}/feed`).where('authorUid', '==', ctx.uid))]);
});

const toJson = (v: unknown): unknown => {
  if (v instanceof Timestamp) return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(toJson);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
  return v;
};

action('exportMyData', z.object({}), { rate: [5, 3600] }, async (ctx) => {
  const u = db.doc(`users/${ctx.uid}`);
  const dump = async (q: FirebaseFirestore.Query | FirebaseFirestore.CollectionReference) => (await q.get()).docs.map((d) => ({ id: d.id, ...(toJson(d.data()) as object) }));
  const sessions = await db.collection('sessions').where('uid', '==', ctx.uid).get();
  const notes = await Promise.all(sessions.docs.map(async (s) => [s.id, (await s.ref.collection('private').doc('note').get()).data()?.text ?? ''] as const));
  const noteById = new Map(notes);
  const priv = await u.collection('private').get();
  const threads = await u.collection('aiThreads').get();
  return {
    exportedAt: new Date().toISOString(),
    profile: toJson((await u.get()).data()),
    private: Object.fromEntries(priv.docs.map((d) => [d.id, toJson(d.data())])),
    sessions: sessions.docs.map((s) => ({ id: s.id, ...(toJson(s.data()) as object), privateNote: noteById.get(s.id) })),
    annotations: await dump(u.collection('annotations')),
    prayerList: await dump(u.collection('prayerList')),
    enrollments: await dump(u.collection('enrollments')),
    milestones: await dump(u.collection('milestones')),
    days: await dump(u.collection('days')),
    posts: await dump(db.collection('posts').where('authorUid', '==', ctx.uid)),
    prayerRequests: await Promise.all((await u.collection('prayerFeed').where('mine', '==', true).get()).docs.map(async (e) => ({ id: e.id, ...(toJson((await db.doc(`prayerRequests/${e.id}`).get()).data() ?? {}) as object) }))),
    plans: await dump(db.collection('plans').where('authorUid', '==', ctx.uid)),
    aiThreads: await Promise.all(threads.docs.map(async (t) => ({ id: t.id, ...(toJson(t.data()) as object), messages: await dump(t.ref.collection('messages').orderBy('createdAt')) }))),
    // Comments carry their path, since the same id can occur under different posts.
    comments: (await db.collectionGroup('comments').where('authorUid', '==', ctx.uid).get()).docs.map((d) => ({ id: d.id, path: d.ref.path, ...(toJson(d.data()) as object) })),
    friends: (await Promise.all((await friendUids(ctx.uid)).map(async (f) => ({ uid: f, profile: await getProfile(f) })))).map((f) => (f.profile ? publicUser(f.uid, f.profile) : { uid: f.uid })),
    // Meetups this person planned in the groups they are in.
    meetups: (await Promise.all((await getMemberIndex(ctx.uid)).groupIds.map((g) => db.collection(`groups/${g}/meetups`).where('createdBy', '==', ctx.uid).get()))).flatMap((q) => q.docs.map((d) => ({ id: d.id, path: d.ref.path, ...(toJson(d.data()) as object) }))),
    devices: await dump(u.collection('devices')),
    notifications: await dump(u.collection('notifications')),
  };
});

/** Removes the account and everything it owns. Public devotionals are deleted or kept anonymously, as chosen. */
export async function deleteAccountData(uid: string, keepPublicPlans: boolean) {
  const profile = await getProfile(uid);
  const idx = await getMemberIndex(uid);
  const userRef = db.doc(`users/${uid}`);
  const attempt = async (what: string, fn: () => Promise<unknown>) => fn().catch((e) => console.error('delete account:', what, e));
  const del = async (q: FirebaseFirestore.Query) => {
    const snap = await q.get();
    for (const d of snap.docs) await deleteTree(d.ref);
  };

  // The profile and the username go first. From here on the session and post triggers see that the account is gone
  // and leave its derived data alone, instead of writing it back while it is being removed.
  const first = db.batch();
  first.delete(userRef);
  if (profile) first.delete(db.doc(`usernames/${profile.usernameLower}`));
  await first.commit();

  // Their prayer requests go while their groups and friendships still exist: those are how the copies in other
  // people's lists are found.
  const myPrayers = await db.collection(`users/${uid}/prayerFeed`).where('mine', '==', true).get();
  for (const e of myPrayers.docs) await attempt('prayer request', () => deletePrayerInternal(e.id));

  // Things in other people's spaces that can only be found from this account's own records.
  const enrollments = await userRef.collection('enrollments').get();
  for (const e of enrollments.docs) {
    const x = e.data() as { runId?: string | null; groupId?: string | null };
    if (!x.runId || !x.groupId) continue;
    await attempt('plan run counts', () => leaveRun(x.groupId!, x.runId!, uid));
  }
  const reacted = await userRef.collection('reacted').get();
  for (const r of reacted.docs) await attempt('reaction', () => db.doc(r.data().path as string).delete());
  const prayed = await userRef.collection('prayedLog').get();
  for (const p of prayed.docs) {
    // The prayer still happened, so the count stays; only the name comes off it.
    await attempt('prayed marker', async () => {
      const marks = await db.collection(`prayerRequests/${p.id}/prayed`).where('uid', '==', uid).get();
      await Promise.all(marks.docs.map((m) => m.ref.update({ uid: null, name: null, photoURL: null })));
      // The once-a-day check is keyed by their uid; the request may be gone already.
      await prayedMarkRef(p.id, uid).delete();
    });
  }
  const { clearJoinRequest } = await import('./groups');
  for (const g of idx.requestedGroupIds ?? []) await attempt('join request', () => clearJoinRequest(g, uid));

  for (const g of idx.groupIds) {
    const groupRef = db.doc(`groups/${g}`);
    await attempt('group internals', async () => {
      // Which days they were active on is kept only as a count from here on.
      const internal = await groupRef.collection('internal').get();
      await Promise.all(
        internal.docs.map((d) => {
          const x = d.data();
          if (x.members && uid in (x.members as object)) return d.ref.update(new FieldPath('members', uid), FieldValue.delete());
          if (Array.isArray(x.uids) && x.uids.includes(uid)) return d.ref.update({ uids: FieldValue.arrayRemove(uid) });
          return null;
        }),
      );
      const runs = await groupRef.collection('planRuns').where('startedBy', '==', uid).get();
      await Promise.all(runs.docs.map((r) => r.ref.update({ startedBy: null })));
    });
    await attempt('leave group', () => leaveGroupInternal(g, uid, { deleting: true }));
  }
  for (const c of idx.churchIds) {
    await attempt('announcements', () => del(db.collection(`churches/${c}/announcements`).where('authorUid', '==', uid)));
    await attempt('leave church', () => leaveChurchInternal(c, uid));
  }
  await attempt('churches created', async () => {
    const made = await db.collection('churches').where('createdBy', '==', uid).get();
    await Promise.all(made.docs.map((c) => c.ref.update({ createdBy: null })));
  });

  const friends = await friendUids(uid);
  await Promise.all(friends.map((f) => db.doc(`users/${f}/private/memberIndex`).set({ friendCount: FieldValue.increment(-1) }, { merge: true })));
  // Friends' feeds and inboxes: once the friendship is gone, the post trigger no longer knows to look there.
  for (const f of friends) {
    await attempt('friend feed', () => deleteQuery(db.collection(`users/${f}/feed`).where('authorUid', '==', uid)));
    await attempt('friend notices', () => deleteQuery(db.collection(`users/${f}/notifications`).where('link', '==', `/u/${uid}`)));
    await attempt('friend request notice', () => db.doc(`users/${f}/notifications/fr_${uid}`).delete());
  }
  const asked = await db.collection('friendRequests').where('from', '==', uid).get();
  await Promise.all(asked.docs.map((r) => db.doc(`users/${r.data().to}/notifications/fr_${uid}`).delete()));
  await deleteQuery(db.collection('friendships').where('uids', 'array-contains', uid));
  await deleteQuery(db.collection('friendRequests').where('from', '==', uid));
  await deleteQuery(db.collection('friendRequests').where('to', '==', uid));
  await deleteQuery(db.collection('blocks').where('blocker', '==', uid));
  await deleteQuery(db.collection('blocks').where('blocked', '==', uid));
  await deleteQuery(db.collection('nudges').where('from', '==', uid));
  await deleteQuery(db.collection('nudges').where('to', '==', uid));

  await del(db.collection('sessions').where('uid', '==', uid));
  await del(db.collection('posts').where('authorUid', '==', uid));
  await deleteQuery(db.collectionGroup('comments').where('authorUid', '==', uid));
  // Reports they made, and reports about them or their things (which are gone now), with their admin queue entries.
  for (const field of ['reporter', 'targetOwner']) {
    const reports = await db.collection('reports').where(field, '==', uid).get();
    await Promise.all(reports.docs.flatMap((r) => [r.ref.delete(), db.doc(`adminQueue/rep_${r.id}`).delete()]));
  }

  const plans = await db.collection('plans').where('authorUid', '==', uid).get();
  for (const p of plans.docs) {
    const d = p.data();
    if (keepPublicPlans && d.scope === 'public' && d.status === 'published') await p.ref.update({ authorUid: null, authorName: 'A former member' });
    else await deleteTree(p.ref);
  }
  await db.doc(`reminders/${uid}`).delete();
  await db.doc('adminData/admins').set({ uids: FieldValue.arrayRemove(uid) }, { merge: true });
  await deleteTree(userRef);
  await auth.deleteUser(uid).catch(() => {});
  // Rate-limit counters are keyed by uid; this call's own counter is among them. The upper bound is written as an
  // escape on purpose: typed as the character itself it is invisible, and the range reads as empty.
  await deleteQuery(db.collection('rateLimits').where(FieldPath.documentId(), '>=', `${uid}_`).where(FieldPath.documentId(), '<', `${uid}_\uf8ff`));
  if (profile) await db.doc('adminData/counters').set({ users: FieldValue.increment(-1) }, { merge: true });
}

action('deleteAccount', z.object({ confirm: z.literal('DELETE'), keepPublicPlans: z.boolean().default(false) }), { onboarded: false, rate: [3, 3600] }, async (ctx, d) => {
  await deleteAccountData(ctx.uid, d.keepPublicPlans);
});

/** Ends every session of this account on every device: refresh tokens issued before now stop working. */
action('signOutEverywhere', z.object({}), { onboarded: false, rate: [10, 3600] }, async (ctx) => {
  await auth.revokeRefreshTokens(ctx.uid);
  // Signed out everywhere also means no device keeps receiving this account's notifications.
  await deleteQuery(db.collection(`users/${ctx.uid}/devices`));
});
