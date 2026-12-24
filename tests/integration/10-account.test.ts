/** §4.4: account export and the deletion cascade. */
import { beforeAll, describe, expect, it } from 'vitest';
import { auth, ch, createAdmin, createSession, createUser, daysAgo, db, docsOf, dumpAll, exists, expectFail, friendshipId, get, ids, makeFriends, makeGroup, resetEmulators, today, waitFor } from './helpers';

beforeAll(resetEmulators);

const PROSE = 'The Lord is near to all who call on him, and we can rest in his care today because he is faithful and kind and good to those who seek him with a whole heart every single morning of their lives.';
const planDays = [{ n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'], blocks: [{ type: 'paragraph', text: PROSE }] }];
const planMeta = (title: string) => ({ title, description: 'About rest.', emoji: '🌿', color: 'emerald', topics: [] });
const aud = (over: { groupIds?: string[]; friends?: boolean } = {}) => ({ groupIds: [], churchIds: [], friends: false, ...over });

/** Every document whose path or contents mention the uid. */
async function mentions(uid: string): Promise<string[]> {
  return (await dumpAll()).filter((d) => d.path.includes(uid) || JSON.stringify(d.data).includes(uid)).map((d) => d.path).sort();
}

describe('exportMyData', () => {
  it('returns everything the account owns, and nothing of anyone else\'s', async () => {
    const [u, other] = await Promise.all([createUser({ name: 'Exa Exporter' }), createUser({ name: 'Someone Else' })]);
    const g = await makeGroup(u, [other]);
    const sid = await createSession(u.uid, { passages: [ch('JHN', 1)], durationSec: 700, takeaway: 'In the beginning', groupIds: [g.id] }, { note: 'My private note.' });
    await createSession(other.uid, { passages: [ch('JHN', 2)], takeaway: 'Not mine', groupIds: [g.id] }, { note: 'Their private note.' });
    await waitFor(async () => expect(await get(`users/${u.uid}/private/stats`)).toMatchObject({ totalSessions: 1 }));
    await waitFor(() => exists(`posts/s_${sid}`));
    const postId = (await u.call<{ id: string }>('createPost', { kind: 'text', text: 'A post of mine', audience: aud({ groupIds: [g.id] }) })).id;
    const theirPost = (await other.call<{ id: string }>('createPost', { kind: 'text', text: 'A post of theirs', audience: aud({ groupIds: [g.id] }) })).id;
    await db.doc(`posts/${theirPost}/comments/mine`).set({ authorUid: u.uid, authorName: 'Exa Exporter', authorPhoto: null, text: 'A comment of mine', createdAt: new Date(), editedAt: null });
    await db.doc(`posts/${postId}/comments/theirs`).set({ authorUid: other.uid, authorName: 'Someone Else', authorPhoto: null, text: 'A comment of theirs', createdAt: new Date(), editedAt: null });
    const pal = await createUser({ name: 'Pal Friend' });
    await makeFriends(u, pal);
    await db.doc(`users/${u.uid}/devices/d1`).set({ token: 'my-device-token', platform: 'web', updatedAt: new Date() });
    const prayerId = (await u.call<{ id: string }>('createPrayer', { text: 'An anonymous request of mine', audience: aud({ groupIds: [g.id] }), anonymous: true })).id;
    await other.call('createPrayer', { text: 'A request of theirs', audience: aud({ groupIds: [g.id] }) });
    const { planId } = await u.call<{ planId: string }>('savePlan', { meta: planMeta('My draft plan'), days: planDays });
    const { enrollmentId } = await u.call<{ enrollmentId: string }>('startPlan', { planId: 'b_gospels-30' });
    const ai = await u.ai<{ threadId: string }>({ mode: 'chat', text: 'A question of mine' });
    await db.doc(`users/${u.uid}/annotations/a1`).set({ type: 'note', ref: 'JHN.1.1', ord: 1, color: null, text: 'A verse note', createdAt: new Date(), updatedAt: new Date() });
    await db.doc(`users/${u.uid}/prayerList/p1`).set({ text: 'My own list item', done: false, remind: 'daily', createdAt: new Date() });

    const out = await u.call<Record<string, any>>('exportMyData');
    expect(Object.keys(out).sort()).toEqual(['aiThreads', 'annotations', 'comments', 'days', 'devices', 'enrollments', 'exportedAt', 'feedback', 'friends', 'meetups', 'milestones', 'notifications', 'plans', 'posts', 'prayerList', 'prayerRequests', 'private', 'profile', 'sessions'].sort());
    expect(out.profile).toMatchObject({ displayName: 'Exa Exporter', username: u.username });
    expect(typeof out.profile.createdAt).toBe('string'); // timestamps are ISO strings
    expect(new Date(out.exportedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(Object.keys(out.private).sort()).toEqual(expect.arrayContaining(['coverage', 'memberIndex', 'settings', 'stats']));
    expect(out.private.stats).toMatchObject({ totalSessions: 1, totalSeconds: 700 });
    expect(out.private.settings).toMatchObject({ timeZone: 'UTC' });
    expect(out.sessions).toEqual([expect.objectContaining({ id: sid, takeaway: 'In the beginning', durationSec: 700, privateNote: 'My private note.', localDate: today() })]);
    expect(out.days).toEqual([expect.objectContaining({ id: today(), sessions: 1 })]);
    expect(out.milestones.map((m: { id: string }) => m.id)).toContain('first-session');
    expect(out.posts.map((p: { id: string }) => p.id).sort()).toEqual([postId, `s_${sid}`].sort());
    expect(out.prayerRequests).toEqual([expect.objectContaining({ id: prayerId, text: 'An anonymous request of mine', anonymous: true })]);
    expect(out.plans).toEqual([expect.objectContaining({ id: planId, title: 'My draft plan' })]);
    expect(out.enrollments).toEqual([expect.objectContaining({ id: enrollmentId, planId: 'b_gospels-30' })]);
    expect(out.annotations).toEqual([expect.objectContaining({ id: 'a1', text: 'A verse note' })]);
    expect(out.prayerList).toEqual([expect.objectContaining({ id: 'p1', text: 'My own list item' })]);
    expect(out.aiThreads).toHaveLength(1);
    expect(out.aiThreads[0]).toMatchObject({ id: ai.threadId, title: 'A question of mine' });
    expect(out.aiThreads[0].messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);

    // Comments (with where they are), friends, devices, and notifications.
    expect(out.comments).toEqual([expect.objectContaining({ id: 'mine', path: `posts/${theirPost}/comments/mine`, text: 'A comment of mine' })]);
    expect(out.friends).toEqual([{ uid: pal.uid, displayName: 'Pal Friend', username: pal.username, photoURL: null }]);
    expect(out.devices).toEqual([expect.objectContaining({ id: 'd1', token: 'my-device-token', platform: 'web' })]);
    expect(out.notifications).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'friend_accepted', read: false })]));
    for (const n of out.notifications) expect(typeof n.createdAt).toBe('string');

    // Other people appear only where they touched this account: the friends list and the notices it was sent.
    const text = JSON.stringify({ ...out, friends: [], notifications: [] });
    for (const theirs of ['Their private note.', 'Not mine', 'A post of theirs', 'A request of theirs', 'A comment of theirs', 'Someone Else', other.uid, pal.uid]) expect(text).not.toContain(theirs);
    // An export is the caller's own; there is no way to ask for someone else's.
    const again = await other.call<Record<string, any>>('exportMyData', { uid: u.uid });
    expect(again.profile).toMatchObject({ displayName: 'Someone Else' });
    expect(JSON.stringify(again)).not.toContain('My private note.');
  });
});

describe('deleteAccount', () => {
  it('requires the typed confirmation', async () => {
    const u = await createUser();
    await expectFail(u.call('deleteAccount', {}), 'invalid-argument');
    await expectFail(u.call('deleteAccount', { confirm: 'delete' }), 'invalid-argument');
    expect(await exists(`users/${u.uid}`)).toBe(true);
    expect((await auth.getUser(u.uid)).uid).toBe(u.uid);
  });

  it('removes the account and everything that refers to it, and leaves other people\'s things intact', async () => {
    await createAdmin();
    const [v, friend, mate, blocked, blocker, asker, asked] = await Promise.all([createUser({ name: 'Vera Leaving' }), createUser({ name: 'Faith Friend' }), createUser({ name: 'Matt Mate' }), createUser(), createUser(), createUser(), createUser()]);
    const usersBefore = (await get('adminData/counters'))!.users as number;

    // Friends, requests in both directions, blocks in both directions.
    await makeFriends(v, friend);
    await makeFriends(v, mate);
    await asker.call('sendFriendRequest', { uid: v.uid });
    await v.call('sendFriendRequest', { uid: asked.uid });
    await v.call('blockUser', { uid: blocked.uid, block: true });
    await blocker.call('blockUser', { uid: v.uid, block: true });

    // Groups: one they own with another member, one they own alone, one they belong to, one they asked to join.
    const owned = await makeGroup(v, [mate], { name: 'Owned With Others' });
    const alone = await makeGroup(v, [], { name: 'Owned Alone' });
    const joined = await makeGroup(mate, [v, friend], { name: 'Joined' });
    const gated = await makeGroup(asked, [], { name: 'Asked To Join' });
    await asked.call('updateGroup', { groupId: gated.id, approveJoins: true });
    expect(await v.call('joinByInvite', { code: gated.inviteCode })).toMatchObject({ status: 'requested' });
    await mate.call('sendNudge', { groupId: joined.id, uid: v.uid, kind: 'praying' });
    await v.call('sendNudge', { groupId: joined.id, uid: mate.uid, kind: 'cheering' });

    // A church they created, with another admin so it survives them, and an announcement of theirs.
    const church = await v.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Their Church' });
    await mate.call('joinByInvite', { code: church.inviteCode });
    await v.call('setChurchRole', { churchId: church.id, uid: mate.uid, role: 'admin' });
    const announcement = (await v.call<{ id: string }>('postAnnouncement', { churchId: church.id, text: 'An announcement from the one leaving.' })).id;
    const theirAnnouncement = (await mate.call<{ id: string }>('postAnnouncement', { churchId: church.id, text: 'An announcement that stays.' })).id;
    await db.doc(`churches/${church.id}/announcements/${theirAnnouncement}/comments/vc`).set({ authorUid: v.uid, authorName: 'Vera Leaving', authorPhoto: null, text: 'Comment on an announcement', createdAt: new Date(), editedAt: null });
    await db.doc(`churches/${church.id}/announcements/${theirAnnouncement}/reactions/${v.uid}`).set({ type: 'amen', createdAt: new Date() });

    // Sessions (private and shared, with a note), posts, and things on other people's posts.
    const privateSession = await createSession(v.uid, { passages: [ch('GEN', 1)], localDate: daysAgo(1) }, { note: 'A private note.' });
    const sharedSession = await createSession(v.uid, { passages: [ch('GEN', 2)], takeaway: 'Shared takeaway', groupIds: [joined.id, owned.id], friends: true });
    const ownPost = (await v.call<{ id: string }>('createPost', { kind: 'text', text: 'A post by the one leaving', audience: aud({ groupIds: [joined.id], friends: true }) })).id;
    const matesPost = (await mate.call<{ id: string }>('createPost', { kind: 'text', text: 'A post that stays', audience: aud({ groupIds: [joined.id] }) })).id;
    await db.doc(`posts/${matesPost}/comments/vc`).set({ authorUid: v.uid, authorName: 'Vera Leaving', authorPhoto: null, text: 'Comment by the one leaving', createdAt: new Date(), editedAt: null });
    await db.doc(`posts/${matesPost}/comments/fc`).set({ authorUid: friend.uid, authorName: 'Faith Friend', authorPhoto: null, text: 'Comment that stays', createdAt: new Date(), editedAt: null });
    await db.doc(`posts/${matesPost}/reactions/${v.uid}`).set({ type: 'heart', createdAt: new Date() });
    await db.doc(`posts/${matesPost}/reactions/${friend.uid}`).set({ type: 'pray', createdAt: new Date() });
    await db.doc(`posts/${ownPost}/comments/mc`).set({ authorUid: mate.uid, authorName: 'Matt Mate', authorPhoto: null, text: 'Comment on their post', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await get(`posts/${matesPost}`)).toMatchObject({ commentCount: 2, reactionCounts: { heart: 1, pray: 1 } }));
    await waitFor(async () => (await ids(`users/${friend.uid}/feed`)).includes(ownPost) && (await ids(`users/${friend.uid}/feed`)).includes(`s_${sharedSession}`) && (await ids(`groups/${joined.id}/feed`)).includes(ownPost));
    await waitFor(async () => expect(await get(`users/${v.uid}/private/stats`)).toMatchObject({ totalSessions: 2 }));
    await waitFor(async () => expect(await get(`groups/${joined.id}/internal/${today()}`)).toMatchObject({ members: { [v.uid]: { active: true } } }));

    // Prayer: their own requests (named and anonymous), and their prayers and comments on someone else's.
    const namedPrayer = (await v.call<{ id: string }>('createPrayer', { text: 'A named request', audience: aud({ groupIds: [joined.id], friends: true }) })).id;
    const anonPrayer = (await v.call<{ id: string }>('createPrayer', { text: 'An anonymous request', audience: aud({ groupIds: [joined.id] }), anonymous: true })).id;
    const matesPrayer = (await mate.call<{ id: string }>('createPrayer', { text: 'A request that stays', audience: aud({ groupIds: [joined.id] }) })).id;
    await mate.call('prayFor', { id: namedPrayer });
    await v.call('prayFor', { id: matesPrayer });
    await friend.call('prayFor', { id: matesPrayer });
    await db.doc(`prayerRequests/${matesPrayer}/comments/vc`).set({ authorUid: v.uid, authorName: 'Vera Leaving', authorPhoto: null, text: 'Prayer comment by the one leaving', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await get(`prayerRequests/${matesPrayer}`)).toMatchObject({ commentCount: 1, prayedCount: 2 }));

    // Plans (a private draft and a published public one), an enrollment, a group run they started, AI, and the rest.
    const draft = (await v.call<{ planId: string }>('savePlan', { meta: planMeta('Their private draft'), days: planDays })).planId;
    const pub = (await v.call<{ planId: string }>('savePlan', { meta: planMeta('Their public devotional'), days: planDays })).planId;
    await v.call('submitPlan', { planId: pub, scope: 'public' });
    await waitFor(async () => expect(await get(`plans/${pub}`)).toMatchObject({ status: 'published', listed: true }));
    await v.call('startPlan', { planId: 'b_gospels-30' });
    const run = await v.call<{ runId: string }>('startGroupRun', { groupId: owned.id, planId: 'b_book_PHM_1', startDate: today() });
    await v.ai({ mode: 'chat', text: 'A question before leaving' });
    await v.call('report', { targetType: 'post', targetPath: `posts/${matesPost}`, reason: 'A report by the one leaving' });
    await mate.call('report', { targetType: 'profile', targetPath: `users/${v.uid}`, reason: 'A report about the one leaving' });
    await mate.call('report', { targetType: 'post', targetPath: `posts/${ownPost}`, reason: 'A report about their post' });
    await db.doc(`users/${v.uid}/devices/d1`).set({ token: 'fcm-token', platform: 'web', updatedAt: new Date() });
    await db.doc(`users/${v.uid}/annotations/a1`).set({ type: 'highlight', ref: 'GEN.1.1', ord: 1, color: 'yellow', text: '', createdAt: new Date(), updatedAt: new Date() });
    await db.doc(`users/${v.uid}/prayerList/p1`).set({ text: 'A list item', done: false, remind: null, createdAt: new Date() });
    expect((await mentions(v.uid)).length).toBeGreaterThan(40);
    // The harder-to-find traces are really there beforehand.
    await waitFor(() => exists(`reminders/${v.uid}`));
    await waitFor(() => exists(`users/${v.uid}/reacted/posts__${matesPost}`));
    expect((await ids('nudges')).filter((id) => id.includes(v.uid))).toHaveLength(2);
    expect((await ids('rateLimits')).some((id) => id.startsWith(`${v.uid}_`))).toBe(true);
    expect(await exists(`groups/${gated.id}/joinRequests/${v.uid}`)).toBe(true);
    expect(await get(`groups/${owned.id}/planRuns/${run.runId}`)).toMatchObject({ startedBy: v.uid, joinedCount: 1 });
    expect((await docsOf(`prayerRequests/${matesPrayer}/prayed`)).map((m) => m.uid).sort()).toEqual([v.uid, friend.uid].sort());

    await v.call('deleteAccount', { confirm: 'DELETE' });

    // The sign-in is gone and the username is free again.
    await expect(auth.getUser(v.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect(await exists(`usernames/${v.username}`)).toBe(false);
    const reuse = await createUser({ onboard: false });
    await reuse.call('completeOnboarding', { displayName: 'New Person', username: v.username, age13: true, acceptTerms: true, timeZone: 'UTC', translation: 'KJV', autoLog: 'ask', dailyReminder: false, reminderMinutes: 420 });
    expect(await get(`usernames/${v.username}`)).toEqual({ uid: reuse.uid });
    expect((await get('adminData/counters'))!.users).toBe(usersBefore); // one left, one arrived

    // Nothing anywhere still names the uid: not in a path, not in a field. (Triggers finish asynchronously.)
    await waitFor(async () => expect(await mentions(v.uid)).toEqual([]), 40_000, 500);
    // Nor their name, outside the notices other people were sent at the time ("Vera joined the group").
    expect((await dumpAll()).filter((d) => !/^users\/[^/]+\/notifications\//.test(d.path) && JSON.stringify(d.data).includes('Vera Leaving')).map((d) => d.path)).toEqual([]);

    // Spot checks by category.
    expect(await exists(`users/${v.uid}`)).toBe(false);
    for (const sub of ['private', 'days', 'milestones', 'feed', 'notifications', 'enrollments', 'aiThreads', 'aiUsage', 'devices', 'annotations', 'prayerList', 'prayerFeed', 'prayedLog']) expect(await ids(`users/${v.uid}/${sub}`)).toEqual([]);
    expect((await db.collection('sessions').where('uid', '==', v.uid).get()).size).toBe(0);
    for (const s of [privateSession, sharedSession]) expect(await ids(`sessions/${s}/private`)).toEqual([]);
    expect((await db.collection('posts').where('authorUid', '==', v.uid).get()).size).toBe(0);
    expect(await ids(`posts/${ownPost}/comments`)).toEqual([]);
    expect(await exists(`friendships/${friendshipId(v.uid, friend.uid)}`)).toBe(false);
    expect(await get(`users/${friend.uid}/private/memberIndex`)).toMatchObject({ friendCount: 0 });
    expect(await get(`users/${mate.uid}/private/memberIndex`)).toMatchObject({ friendCount: 0 });
    expect(await ids('friendRequests')).toEqual([]);
    expect(await ids('blocks')).toEqual([]);
    for (const p of [namedPrayer, anonPrayer]) {
      expect(await exists(`prayerRequests/${p}`)).toBe(false);
      expect(await exists(`prayerRequests/${p}/private/author`)).toBe(false);
      expect(await ids(`groups/${joined.id}/prayers`)).not.toContain(p);
      expect(await ids(`users/${mate.uid}/prayerFeed`)).not.toContain(p);
    }
    expect(await exists(`plans/${draft}`)).toBe(false);
    expect(await exists(`plans/${pub}`)).toBe(false);
    expect(await exists(`churches/${church.id}/announcements/${announcement}`)).toBe(false);

    // Groups: ownership passed on, the solitary group removed, membership and counts corrected.
    expect(await get(`groups/${owned.id}`)).toMatchObject({ ownerUid: mate.uid, memberCount: 1 });
    expect(await get(`groups/${owned.id}/members/${mate.uid}`)).toMatchObject({ role: 'owner' });
    expect(await exists(`groups/${alone.id}`)).toBe(false);
    expect(await exists(`invites/${alone.inviteCode}`)).toBe(false);
    expect(await get(`groups/${joined.id}`)).toMatchObject({ memberCount: 2 });
    expect(await ids(`groups/${joined.id}/members`)).toEqual([mate.uid, friend.uid].sort());
    expect(await ids(`groups/${gated.id}/joinRequests`)).toEqual([]);
    expect(await get(`churches/${church.id}`)).toMatchObject({ memberCount: 1 });
    // The group plan they started carries on without them, and no longer counts them.
    expect(await get(`groups/${owned.id}/planRuns/${run.runId}`)).toMatchObject({ startedBy: null, joinedCount: 0, status: 'active' });
    // Their prayer for someone else still counts, without their name on it.
    expect((await docsOf(`prayerRequests/${matesPrayer}/prayed`)).map((m) => [m.uid, m.name]).sort()).toEqual([[friend.uid, 'Faith Friend'], [null, null]].sort());
    expect(await exists(`reminders/${v.uid}`)).toBe(false);
    expect(await ids('nudges')).toEqual([]);
    expect((await ids('rateLimits')).filter((id) => id.startsWith(`${v.uid}_`))).toEqual([]);
    expect((await get(`groups/${joined.id}/internal/${today()}`))!.members).toEqual({});

    // Other people's things are still there, with counts that no longer include the deleted account.
    expect(await get(`posts/${matesPost}`)).toMatchObject({ text: 'A post that stays', commentCount: 1, reactionCounts: { pray: 1 } });
    expect(await ids(`posts/${matesPost}/comments`)).toEqual(['fc']);
    expect(await ids(`posts/${matesPost}/reactions`)).toEqual([friend.uid]);
    expect(await get(`prayerRequests/${matesPrayer}`)).toMatchObject({ text: 'A request that stays', commentCount: 0, prayedCount: 2 });
    expect(await exists(`churches/${church.id}/announcements/${theirAnnouncement}`)).toBe(true);
    expect(await ids(`churches/${church.id}/announcements/${theirAnnouncement}/comments`)).toEqual([]);
    expect(await get(`users/${friend.uid}`)).toMatchObject({ displayName: 'Faith Friend' });
    expect((await ids(`users/${friend.uid}/feed`)).filter((x) => [ownPost, `s_${sharedSession}`, `pa_${namedPrayer}`].includes(x))).toEqual([]);
    expect(await ids(`users/${mate.uid}/feed`)).toContain(matesPost);
  });

  it('can keep published public devotionals, anonymously', async () => {
    const author = await createUser({ name: 'Kept Author' });
    const pub = (await author.call<{ planId: string }>('savePlan', { meta: planMeta('A devotional worth keeping'), days: planDays })).planId;
    const priv = (await author.call<{ planId: string }>('savePlan', { meta: planMeta('A private plan'), days: planDays })).planId;
    await author.call('submitPlan', { planId: pub, scope: 'public' });
    await author.call('submitPlan', { planId: priv, scope: 'private' });
    await waitFor(async () => expect(await get(`plans/${pub}`)).toMatchObject({ status: 'published', listed: true }));
    await author.call('deleteAccount', { confirm: 'DELETE', keepPublicPlans: true });

    expect(await get(`plans/${pub}`)).toMatchObject({ title: 'A devotional worth keeping', authorUid: null, authorName: 'A former member', status: 'published', listed: true, liveRevision: 1 });
    expect(await ids(`plans/${pub}/revisions/1/days`)).toEqual(['1']);
    expect(await exists(`plans/${priv}`)).toBe(false);
    await waitFor(async () => expect(await mentions(author.uid)).toEqual([]), 30_000, 500);
    expect((await dumpAll()).filter((d) => !/^users\/[^/]+\/notifications\//.test(d.path) && JSON.stringify(d.data).includes('Kept Author')).map((d) => d.path)).toEqual([]);
    // Someone else can still use it.
    const reader = await createUser();
    expect((await reader.call<{ enrollmentId: string }>('startPlan', { planId: pub })).enrollmentId).toBeTruthy();
  });

  it('works for an account that never finished onboarding', async () => {
    const u = await createUser({ onboard: false });
    await u.call('deleteAccount', { confirm: 'DELETE' });
    await expect(auth.getUser(u.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect(await mentions(u.uid)).toEqual([]);
  });
});
