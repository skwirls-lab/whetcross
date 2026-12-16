/** §13.3–13.5: reports and their routing, resolving, and the admin tools (with the denials that protect them). */
import { beforeAll, describe, expect, it } from 'vitest';
import { auth, callFunction, createAdmin, createSession, createUser, db, docsOf, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, resetEmulators, waitFor, type TestUser } from './helpers';

let admin: TestUser;
let leader: TestUser, author: TestUser, reporter: TestUser, bystander: TestUser, outsider: TestUser;
let gid: string;

const post = async (u: TestUser, text: string, audience: { groupIds?: string[]; friends?: boolean }) => (await u.call<{ id: string }>('createPost', { kind: 'text', text, audience: { groupIds: [], churchIds: [], friends: false, ...audience } })).id;
const reportsFor = async (path: string) => (await db.collection('reports').where('targetPath', '==', path).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>);

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
  [leader, author, reporter, bystander, outsider] = await Promise.all([createUser({ name: 'Lee Leader' }), createUser({ name: 'Avery Author' }), createUser({ name: 'Rae Reporter' }), createUser(), createUser()]);
  gid = (await makeGroup(leader, [author, reporter, bystander])).id;
});

describe('reports', () => {
  let postId: string;
  let reportId: string;

  it('report: one per person per item, routed to the group\'s leaders and the admins', async () => {
    postId = await post(author, 'Something unkind.', { groupIds: [gid] });
    await expectFail(reporter.call('report', { targetType: 'post', targetPath: `users/${author.uid}`, reason: 'Wrong type for this path' }), 'invalid-argument');
    await expectFail(reporter.call('report', { targetType: 'post', targetPath: 'posts/does-not-exist', reason: 'Nothing there' }), 'not-found');
    await expectFail(reporter.call('report', { targetType: 'post', targetPath: `posts/${postId}`, reason: 'x' }), 'invalid-argument');
    await expectFail(reporter.call('report', { targetType: 'post', targetPath: `groups/${gid}/internal/x`, reason: 'Probing' }), 'invalid-argument');

    expect(await reporter.call('report', { targetType: 'post', targetPath: `posts/${postId}`, reason: 'This is unkind.', groupId: gid })).toEqual({ already: false });
    const [r] = await reportsFor(`posts/${postId}`);
    reportId = r!.id;
    expect(r).toMatchObject({ reporter: reporter.uid, targetType: 'post', targetPath: `posts/${postId}`, targetOwner: author.uid, groupId: gid, churchId: null, reason: 'This is unkind.', status: 'open' });
    expect(await reporter.call('report', { targetType: 'post', targetPath: `posts/${postId}`, reason: 'Reporting again.' })).toEqual({ already: true });
    expect(await reportsFor(`posts/${postId}`)).toHaveLength(1);

    // The leader and the admin hear about it; the author and the reporter do not.
    expect((await notifications(leader.uid)).find((n) => n.id === `rep_${reportId}`)).toMatchObject({ type: 'report', link: `/groups/${gid}?tab=reports` });
    expect(await get(`adminQueue/rep_${reportId}`)).toMatchObject({ kind: 'report', path: `posts/${postId}`, status: 'open' });
    expect((await notifications(admin.uid)).find((n) => n.id === `adm_rep_${reportId}`)).toMatchObject({ type: 'admin', title: 'New report' });
    for (const u of [author, reporter, bystander]) expect((await notifications(u.uid)).filter((n) => n.type === 'report' || n.type === 'admin')).toEqual([]);
    // Nothing happens to the post until someone decides.
    expect(await exists(`posts/${postId}`)).toBe(true);
  });

  it('listReports: leaders see their group\'s, admins see everything, nobody else sees any', async () => {
    await expectFail(bystander.call('listReports', { groupId: gid }), 'permission-denied');
    await expectFail(outsider.call('listReports', { groupId: gid }), 'permission-denied');
    await expectFail(leader.call('listReports', {}), 'permission-denied');
    await expectFail(author.call('listReports', {}), 'permission-denied');

    const mine = await leader.call<{ reports: Record<string, unknown>[] }>('listReports', { groupId: gid });
    expect(mine.reports).toEqual([expect.objectContaining({ id: reportId, targetType: 'post', targetPath: `posts/${postId}`, reason: 'This is unkind.', preview: 'Something unkind.', authorName: 'Avery Author' })]);
    // The listing does not say who reported.
    expect(JSON.stringify(mine)).not.toContain(reporter.uid);
    expect(JSON.stringify(mine)).not.toContain('Rae Reporter');

    const otherGroup = await makeGroup(outsider);
    expect(await outsider.call('listReports', { groupId: otherGroup.id })).toEqual({ reports: [] });
    const all = await admin.call<{ reports: { id: string }[] }>('listReports', {});
    expect(all.reports.map((r) => r.id)).toContain(reportId);
  });

  it('resolveReport: a leader removes the post from their group; the report and queue item close', async () => {
    await expectFail(bystander.call('resolveReport', { id: reportId, remove: true }), 'permission-denied');
    await expectFail(author.call('resolveReport', { id: reportId }), 'permission-denied');
    await expectFail(outsider.call('resolveReport', { id: reportId, remove: true }), 'permission-denied');
    await expectFail(leader.call('resolveReport', { id: 'no-such-report' }), 'not-found');
    expect(await exists(`posts/${postId}`)).toBe(true);

    await leader.call('resolveReport', { id: reportId, remove: true });
    expect(await exists(`posts/${postId}`)).toBe(false);
    expect(await get(`reports/${reportId}`)).toMatchObject({ status: 'resolved', resolvedBy: leader.uid });
    expect(await get(`adminQueue/rep_${reportId}`)).toMatchObject({ status: 'done' });
    await waitFor(async () => !(await ids(`groups/${gid}/feed`)).includes(postId));
    expect(await leader.call('listReports', { groupId: gid })).toEqual({ reports: [] });
  });

  it('a leader\'s removal leaves a friends-shared post with the author\'s friends; dismissing removes nothing', async () => {
    await makeFriends(author, outsider);
    const shared = await post(author, 'Shared widely.', { groupIds: [gid], friends: true });
    const fine = await post(author, 'Perfectly fine.', { groupIds: [gid] });
    await reporter.call('report', { targetType: 'post', targetPath: `posts/${shared}`, reason: 'Not for this group.' });
    await bystander.call('report', { targetType: 'post', targetPath: `posts/${shared}`, reason: 'Agreed, not for this group.' });
    await reporter.call('report', { targetType: 'post', targetPath: `posts/${fine}`, reason: 'I just disagree.' });
    const [a, b] = await reportsFor(`posts/${shared}`);
    await leader.call('resolveReport', { id: a!.id, remove: true });
    expect(await get(`posts/${shared}`)).toMatchObject({ groupIds: [], friends: true });
    // Every report about the same item closes together.
    expect(await get(`reports/${b!.id}`)).toMatchObject({ status: 'resolved' });
    await waitFor(async () => (await ids(`users/${outsider.uid}/feed`)).includes(shared) && !(await ids(`groups/${gid}/feed`)).includes(shared));

    const [c] = await reportsFor(`posts/${fine}`);
    await leader.call('resolveReport', { id: c!.id });
    expect(await exists(`posts/${fine}`)).toBe(true);
    expect(await get(`reports/${c!.id}`)).toMatchObject({ status: 'resolved' });
    expect(await ids(`groups/${gid}/feed`)).toContain(fine);
  });

  it('comments, session posts, and prayer requests can be removed through a report', async () => {
    const parent = await post(author, 'A post with a comment.', { groupIds: [gid] });
    await db.doc(`posts/${parent}/comments/bad`).set({ authorUid: bystander.uid, authorName: 'Bystander', authorPhoto: null, text: 'A rude comment.', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await get(`posts/${parent}`)).toMatchObject({ commentCount: 1 }));
    await reporter.call('report', { targetType: 'comment', targetPath: `posts/${parent}/comments/bad`, reason: 'Rude.', groupId: gid });
    const [c] = await reportsFor(`posts/${parent}/comments/bad`);
    // The comment itself has no group; with no group on the report only an admin can act.
    expect(c).toMatchObject({ targetOwner: bystander.uid, targetType: 'comment' });
    await (c!.groupId ? leader : admin).call('resolveReport', { id: c!.id, remove: true });
    expect(await exists(`posts/${parent}/comments/bad`)).toBe(false);
    await waitFor(async () => expect(await get(`posts/${parent}`)).toMatchObject({ commentCount: 0 }));

    const sid = await createSession(author.uid, { title: 'A session post', type: 'devotional', takeaway: 'Reported takeaway', groupIds: [gid] });
    await waitFor(() => exists(`posts/s_${sid}`));
    await reporter.call('report', { targetType: 'post', targetPath: `posts/s_${sid}`, reason: 'Not appropriate.' });
    const [s] = await reportsFor(`posts/s_${sid}`);
    await leader.call('resolveReport', { id: s!.id, remove: true });
    // The session stops being shared, so the trigger does not bring the post back.
    expect(await get(`sessions/${sid}`)).toMatchObject({ groupIds: [] });
    await waitFor(async () => !(await exists(`posts/s_${sid}`)));
    expect(await exists(`sessions/${sid}`)).toBe(true);

    const prayer = (await author.call<{ id: string }>('createPrayer', { text: 'A request that gets reported.', audience: { groupIds: [gid], churchIds: [], friends: false }, anonymous: true })).id;
    await reporter.call('report', { targetType: 'prayer', targetPath: `prayerRequests/${prayer}`, reason: 'This is spam.' });
    const [p] = await reportsFor(`prayerRequests/${prayer}`);
    // An anonymous request is reported without exposing its author.
    expect(p).toMatchObject({ targetOwner: null, groupId: gid });
    await leader.call('resolveReport', { id: p!.id, remove: true });
    expect(await exists(`prayerRequests/${prayer}`)).toBe(false);
    expect(await ids(`groups/${gid}/prayers`)).not.toContain(prayer);
  });

  it('profile reports go to admins only', async () => {
    await reporter.call('report', { targetType: 'profile', targetPath: `users/${author.uid}`, reason: 'Offensive bio.' });
    const [r] = await reportsFor(`users/${author.uid}`);
    expect(r).toMatchObject({ targetOwner: author.uid, groupId: null, churchId: null });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ kind: 'report', status: 'open' });
    await expectFail(leader.call('resolveReport', { id: r!.id }), 'permission-denied');
    // Removing a profile is not something "remove" does; an admin acts with the user tools instead.
    await expectFail(admin.call('resolveReport', { id: r!.id, remove: true }), 'failed-precondition');
    expect(await exists(`users/${author.uid}`)).toBe(true);
    await admin.call('resolveReport', { id: r!.id });
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'resolved', resolvedBy: admin.uid });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'done' });
  });

  it('church content is routed to church admins', async () => {
    const church = await leader.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Report Church' });
    await reporter.call('joinByInvite', { code: church.inviteCode });
    const { id } = await leader.call<{ id: string }>('postAnnouncement', { churchId: church.id, text: 'An announcement someone objects to.' });
    const path = `churches/${church.id}/announcements/${id}`;
    await reporter.call('report', { targetType: 'announcement', targetPath: path, reason: 'Misleading.' });
    const [r] = await reportsFor(path);
    expect(r).toMatchObject({ churchId: church.id, groupId: null });
    expect((await notifications(leader.uid)).find((n) => n.id === `rep_${r!.id}`)).toMatchObject({ type: 'report' });
    await expectFail(reporter.call('listReports', { churchId: church.id }), 'permission-denied');
    expect((await leader.call<{ reports: { id: string }[] }>('listReports', { churchId: church.id })).reports.map((x) => x.id)).toEqual([r!.id]);
    await expectFail(reporter.call('resolveReport', { id: r!.id, remove: true }), 'permission-denied');
    await leader.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(path)).toBe(false);
    // The announcement was the church admin's own. Taking it down is theirs to do; closing a report about their
    // own content is not, so it stays in the site admins' queue until one of them has looked.
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'open', churchIds: [] });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'open' });
    expect((await leader.call<{ reports: { id: string }[] }>('listReports', { churchId: church.id })).reports).toEqual([]);
    await admin.call('resolveReport', { id: r!.id });
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'resolved', resolvedBy: admin.uid });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'done' });
  });
});

describe('admin actions', () => {
  it('every admin action refuses a non-admin, and an unauthenticated caller', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['adminLookupUser', { query: author.username }],
      ['adminSetUser', { uid: author.uid, suspended: true, suspendedFromPublishing: true }],
      ['adminVerifyChurch', { churchId: 'c1', verified: true }],
      ['adminSetAiConfig', { enabled: false, monthlyBudgetUsd: 9999 }],
      ['adminSetTranslations', { remote: [] }],
      ['adminRebuildUser', { uid: author.uid }],
      ['adminCloseQueueItem', { id: 'x' }],
      ['adminFeaturePlan', { planId: 'p1', featured: true }],
      ['adminReviewDecision', { planId: 'p1', decision: 'approve' }],
    ];
    for (const [name, data] of calls) {
      // A group leader is still not an administrator.
      await expectFail(leader.call(name, data), 'permission-denied');
      await expectFail(callFunction('api', { action: name, data }), 'unauthenticated');
    }
    expect(await exists(`users/${author.uid}/private/standing`)).toBe(false);
    expect(await exists('config/ai')).toBe(false);
    expect(await exists('config/translations')).toBe(false);
    expect((await auth.getUser(author.uid)).disabled).toBe(false);
  });

  it('lookup, standing, translations, and the queue', async () => {
    for (const q of [author.username, `@${author.username.toUpperCase()}`, author.email, author.uid]) {
      const { user } = await admin.call<{ user: Record<string, unknown> }>('adminLookupUser', { query: q });
      expect(user).toMatchObject({ uid: author.uid, displayName: 'Avery Author', username: author.username, email: author.email, groups: 1, standing: null });
    }
    expect(await admin.call('adminLookupUser', { query: 'nobody-by-this-name' })).toEqual({ user: null });

    await admin.call('adminSetUser', { uid: author.uid, suspendedFromPublishing: true });
    expect(await get(`users/${author.uid}/private/standing`)).toEqual({ suspendedFromPublishing: true });
    expect((await admin.call<{ user: Record<string, unknown> }>('adminLookupUser', { query: author.uid })).user).toMatchObject({ standing: { suspendedFromPublishing: true } });
    await admin.call('adminSetUser', { uid: author.uid, suspendedFromPublishing: false });
    expect(await get(`users/${author.uid}/private/standing`)).toEqual({ suspendedFromPublishing: false });
    // There are no account levels to set: an unknown field is ignored, and a call that changes nothing writes nothing.
    await admin.call('adminSetUser', { uid: leader.uid, dailyLimit: 100000 });
    expect(await exists(`users/${leader.uid}/private/standing`)).toBe(false);

    const remote = [{ id: 'NIV', name: 'New International Version', copyright: '© Biblica', apiBibleId: 'abc123', offlineAllowed: false }];
    await admin.call('adminSetTranslations', { remote });
    expect(await get('config/translations')).toMatchObject({ remote });
    await expectFail(admin.call('adminSetTranslations', { remote: [{ ...remote[0], id: 'lower case' }] }), 'invalid-argument');

    await db.doc('adminQueue/manual-item').set({ kind: 'alert', title: 'Look at this', detail: '', status: 'open' });
    await admin.call('adminCloseQueueItem', { id: 'manual-item' });
    expect(await get('adminQueue/manual-item')).toMatchObject({ status: 'done' });
    expect((await docsOf('adminQueue')).filter((q) => q.status === 'open' && q.kind === 'report')).toEqual([]);
  });

  it('a suspended account is refused everywhere, cannot sign in, and is restored when unsuspended', async () => {
    const u = await createUser({ name: 'Soon Suspended' });
    const g = await makeGroup(u);
    await admin.call('adminSetUser', { uid: u.uid, suspended: true });
    expect(await get(`users/${u.uid}/private/standing`)).toEqual({ suspended: true });
    expect((await auth.getUser(u.uid)).disabled).toBe(true);

    // The token issued before the suspension is still cryptographically valid; every action must refuse it.
    const attempts: [string, Record<string, unknown>][] = [
      ['updateProfile', { bio: 'Still here' }],
      ['createPost', { kind: 'text', text: 'Hello', audience: { groupIds: [g.id], churchIds: [], friends: false } }],
      ['createGroup', { name: 'Another group', timeZone: 'UTC' }],
      ['sendFriendRequest', { uid: author.uid }],
      ['createPrayer', { text: 'Pray', audience: { groupIds: [g.id], churchIds: [], friends: false } }],
      ['joinByInvite', { code: 'whatever' }],
      ['report', { targetType: 'profile', targetPath: `users/${author.uid}`, reason: 'Revenge report' }],
      ['savePlan', { meta: { title: 'A plan', description: '', emoji: '', color: '', topics: [] }, days: [{ n: 1, title: '', passages: ['PSA.1.1'], blocks: [] }] }],
      ['exportMyData', {}],
    ];
    for (const [name, data] of attempts) {
      const e = await expectFail(u.call(name, data), 'permission-denied');
      expect(e.message).toContain('suspended');
    }
    expect(await get(`users/${u.uid}`)).toMatchObject({ bio: '' });
    expect((await db.collection('posts').where('authorUid', '==', u.uid).get()).size).toBe(0);
    await expect(u.refresh()).rejects.toThrow(/USER_DISABLED/);

    await admin.call('adminSetUser', { uid: u.uid, suspended: false });
    expect((await auth.getUser(u.uid)).disabled).toBe(false);
    await u.refresh();
    await u.call('updateProfile', { bio: 'Back again' });
    expect(await get(`users/${u.uid}`)).toMatchObject({ bio: 'Back again' });
  });
});
