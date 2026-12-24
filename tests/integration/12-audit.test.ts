/** Behaviour added or corrected after the backend audit. Each block names the gap it closes. */
import { beforeAll, describe, expect, it } from 'vitest';
import { auth, ch, createAdmin, createSession, createUser, daysAgo, db, docsOf, editSession, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, progressSnapshot, resetEmulators, sleep, stats, today, waitFor, type TestUser } from './helpers';
import { addDays } from '@app/shared';

let admin: TestUser;

const PROSE = 'The Lord is near to all who call on him, and we can rest in his care today because he is faithful and kind and good to those who seek him with a whole heart every single morning of their lives.';
const planMeta = (title: string) => ({ title, description: 'A short devotional about rest.', emoji: '🌿', color: 'emerald', topics: ['Rest'] });
const planDays = (extra = '') => [{ n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'], blocks: [{ type: 'paragraph', text: `${PROSE} ${extra}`.trim() }] }];
const aud = (over: { groupIds?: string[]; churchIds?: string[]; friends?: boolean } = {}) => ({ groupIds: [], churchIds: [], friends: false, ...over });
const post = async (u: TestUser, text: string, audience: Parameters<typeof aud>[0]) => (await u.call<{ id: string }>('createPost', { kind: 'text', text, audience: aud(audience) })).id;
const ask = async (u: TestUser, text: string, audience: Parameters<typeof aud>[0], anonymous = false) => (await u.call<{ id: string }>('createPrayer', { text, audience: aud(audience), anonymous })).id;
const commentDoc = (u: TestUser, text: string, over: Record<string, unknown> = {}) => ({ authorUid: u.uid, authorName: u.name, authorPhoto: null, text, createdAt: new Date(), editedAt: null, ...over });
const reportsFor = async (path: string) => (await db.collection('reports').where('targetPath', '==', path).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>);
const listed = async (u: TestUser, where: { groupId?: string; churchId?: string }) => (await u.call<{ reports: { targetPath: string }[] }>('listReports', where)).reports.map((r) => r.targetPath);
const submitPublic = async (u: TestUser, planId: string) => {
  await u.call('submitPlan', { planId, scope: 'public' });
  return waitFor(async () => {
    const p = (await get(`plans/${planId}`))!;
    return p.status !== 'in_review' ? p : null;
  });
};

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
});

describe('A2: a reviewer\'s decision publishes exactly what was reviewed', () => {
  it('a held devotional cannot be edited until the decision is made', async () => {
    const author = await createUser();
    const { planId } = await author.call<{ planId: string }>('savePlan', { meta: planMeta('Held Still'), days: planDays('FLAGME') });
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held', latestRevision: 1 });
    await expectFail(author.call('savePlan', { planId, meta: planMeta('Swapped While Held'), days: planDays('Something nobody reviewed.') }), 'failed-precondition');
    expect(await get(`plans/${planId}`)).toMatchObject({ status: 'held', title: 'Held Still', latestRevision: 1 });
    expect((await get(`plans/${planId}/revisions/1/days/1`))!.blocks[0].text).toContain('FLAGME');
  });

  it('approval publishes the reviewed revision even when a newer, unreviewed edit exists', async () => {
    const author = await createUser();
    const { planId } = await author.call<{ planId: string }>('savePlan', { meta: planMeta('Reviewed Title'), days: planDays('FLAGME') });
    await submitPublic(author, planId);
    await admin.call('adminReviewDecision', { planId, decision: 'changes', reason: 'Please rework this.' });
    // The author edits. What the reviewer saw is revision 1 and stays as it was; the edit is revision 2.
    const edit = await author.call<{ revision: number }>('savePlan', { planId, meta: planMeta('Unreviewed Title'), days: [...planDays('Unreviewed words.'), { n: 2, title: 'Extra', passages: [], blocks: [{ type: 'paragraph', text: PROSE }] }] });
    expect(edit.revision).toBe(2);
    expect((await get(`plans/${planId}/revisions/1/days/1`))!.blocks[0].text).toContain('FLAGME');
    expect(await get(`plans/${planId}`)).toMatchObject({ latestRevision: 2, liveRevision: null, review: { revision: 1 } });

    // The admin now approves the item they reviewed (for instance from a queue entry that was still open).
    await admin.call('adminReviewDecision', { planId, decision: 'approve' });
    const p = (await get(`plans/${planId}`))!;
    expect(p).toMatchObject({ status: 'published', listed: true, liveRevision: 1, latestRevision: 2, title: 'Reviewed Title', dayCount: 1 });
    expect(await docsOf(`plans/${planId}/reviews`)).toEqual(expect.arrayContaining([expect.objectContaining({ stage: 'human', verdict: 'approve', revision: 1 })]));
    // A reader gets revision 1; the unreviewed edit is not reachable.
    const reader = await createUser();
    const { enrollmentId } = await reader.call<{ enrollmentId: string }>('startPlan', { planId });
    expect(await get(`users/${reader.uid}/enrollments/${enrollmentId}`)).toMatchObject({ revision: 1, dayCount: 1, planTitle: 'Reviewed Title' });
  });
});

describe('A3: invite codes are kept out of documents members can read', () => {
  it('a group or church made before the change is moved over the first time its link is replaced', async () => {
    const owner = await createUser();
    const g = await makeGroup(owner);
    // The old shape: code on the group document, nothing in private/invite.
    await db.doc(`groups/${g.id}/private/invite`).delete();
    await db.doc(`groups/${g.id}`).update({ inviteCode: g.inviteCode });
    const { inviteCode } = await owner.call<{ inviteCode: string }>('setInvite', { groupId: g.id, mode: 'regenerate' });
    expect(await exists(`invites/${g.inviteCode}`)).toBe(false);
    expect(await get(`groups/${g.id}/private/invite`)).toMatchObject({ code: inviteCode });
    const doc = (await get(`groups/${g.id}`))!;
    expect(doc).toMatchObject({ inviteEnabled: true });
    expect(doc).not.toHaveProperty('inviteCode');
    expect((await (await createUser()).call('joinByInvite', { code: inviteCode })).status).toBe('joined');
  });

  it('turning a church link off and on again keeps the code in private/invite only', async () => {
    const pastor = await createUser();
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Invite Church' });
    expect(await pastor.call('setChurchInvite', { churchId: church.id, mode: 'disable' })).toEqual({ inviteCode: null });
    expect(await get(`churches/${church.id}`)).toMatchObject({ inviteEnabled: false });
    expect(await exists(`churches/${church.id}/private/invite`)).toBe(false);
    expect(await exists(`invites/${church.inviteCode}`)).toBe(false);
    const { inviteCode } = await pastor.call<{ inviteCode: string }>('setChurchInvite', { churchId: church.id, mode: 'regenerate' });
    expect(await get(`churches/${church.id}/private/invite`)).toMatchObject({ code: inviteCode });
    expect(await get(`churches/${church.id}`)).toMatchObject({ inviteEnabled: true });
    expect(JSON.stringify(await get(`churches/${church.id}`))).not.toContain(inviteCode);
  });

  it('deleting a group removes its code and its invite', async () => {
    const owner = await createUser();
    const g = await makeGroup(owner);
    await owner.call('deleteGroup', { groupId: g.id });
    expect(await exists(`invites/${g.inviteCode}`)).toBe(false);
    expect(await exists(`groups/${g.id}/private/invite`)).toBe(false);
  });
});

describe('A4: reading dated in the future earns nothing for a group', () => {
  it('counts for the reader\'s own day but not for the group\'s', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const g = await makeGroup(a, [b]);
    const tomorrow = addDays(today(), 1);
    await createSession(b.uid, { passages: [ch('JHN', 1)], localDate: tomorrow, groupIds: [g.id] });
    await waitFor(async () => expect(await get(`users/${b.uid}/days/${tomorrow}`)).toMatchObject({ sessions: 1, qualifying: true }));
    // A second, ordinary session today shows the trigger has finished with the first.
    await createSession(b.uid, { passages: [ch('JHN', 2)], groupIds: [g.id] });
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${today()}`)).toMatchObject({ activeCount: 1, xp: 50 }));
    expect(await exists(`groups/${g.id}/days/${tomorrow}`)).toBe(false);
    expect(await exists(`groups/${g.id}/internal/${tomorrow}`)).toBe(false);
    expect(await get(`groups/${g.id}`)).toMatchObject({ xp: 50 + 25, totals: { sessions: 1, chapters: 1 } });
  });
});

describe('A5: sharing needs a verified email address', () => {
  it('an unverified member\'s session counts privately and for the group, but is not posted until they verify', async () => {
    const [owner, friend] = await Promise.all([createUser(), createUser()]);
    const u = await createUser({ verified: false, name: 'Una Unverified' });
    const g = await makeGroup(owner, [u]);
    await db.doc(`friendships/${[u.uid, friend.uid].sort().join('_')}`).set({ uids: [u.uid, friend.uid].sort(), createdAt: new Date() });
    const sid = await createSession(u.uid, { passages: [ch('JHN', 3)], takeaway: 'Not shared yet', groupIds: [g.id], friends: true });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 1, currentStreak: 1 }));
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${today()}`)).toMatchObject({ activeCount: 1 }));
    await sleep(800);
    expect(await exists(`posts/s_${sid}`)).toBe(false);
    expect(await ids(`groups/${g.id}/feed`)).not.toContain(`s_${sid}`);
    expect(await ids(`users/${friend.uid}/feed`)).toEqual([]);
    // Their choice of audience is kept on the session, for when they verify.
    expect(await get(`sessions/${sid}`)).toMatchObject({ groupIds: [g.id], friends: true });

    await auth.updateUser(u.uid, { emailVerified: true });
    await editSession(u.uid, sid, { passages: [ch('JHN', 3)], takeaway: 'Shared now', groupIds: [g.id], friends: true });
    await waitFor(async () => expect(await get(`posts/s_${sid}`)).toMatchObject({ authorUid: u.uid, text: 'Shared now', groupIds: [g.id], friends: true }));
    await waitFor(async () => (await ids(`groups/${g.id}/feed`)).includes(`s_${sid}`) && (await ids(`users/${friend.uid}/feed`)).includes(`s_${sid}`));
  });

  it('a verified member\'s post disappears if their address stops being verified and the session is saved again', async () => {
    const owner = await createUser();
    const u = await createUser();
    const g = await makeGroup(owner, [u]);
    const sid = await createSession(u.uid, { passages: [ch('JHN', 4)], groupIds: [g.id] });
    await waitFor(() => exists(`posts/s_${sid}`));
    await auth.updateUser(u.uid, { emailVerified: false });
    await editSession(u.uid, sid, { passages: [ch('JHN', 4)], takeaway: 'Edited', groupIds: [g.id] });
    await waitFor(async () => !(await exists(`posts/s_${sid}`)));
  });
});

describe('A8: who has had the welcome bonus is not on the member row', () => {
  it('is recorded under internal, once: leaving and rejoining does not earn it again', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const g = await makeGroup(a, [b]);
    expect((await get(`groups/${g.id}/internal/welcomed`))!.uids).toEqual([a.uid]);
    await createSession(b.uid, { passages: [ch('ROM', 1)] });
    await waitFor(async () => expect(await get(`groups/${g.id}`)).toMatchObject({ xp: 50 + 25 }));
    expect((await get(`groups/${g.id}/internal/welcomed`))!.uids.sort()).toEqual([a.uid, b.uid].sort());
    for (const m of await docsOf(`groups/${g.id}/members`)) expect(m).not.toHaveProperty('firstSessionAwarded');

    await b.call('leaveGroup', { groupId: g.id });
    expect((await b.call('joinByInvite', { code: g.inviteCode })).status).toBe('joined');
    await createSession(b.uid, { passages: [ch('ROM', 2)], localDate: daysAgo(1) });
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${daysAgo(1)}`)).toMatchObject({ activeCount: 1, xp: 50 }));
    // 50 for each of the two days and one welcome bonus, not two.
    expect(await get(`groups/${g.id}`)).toMatchObject({ xp: 50 + 25 + 50 });
  });
});

describe('A9: the name and photo on a comment are the author\'s real ones', () => {
  it('whatever the client sent is replaced from the profile, wherever the comment is', async () => {
    const [owner, m] = await Promise.all([createUser({ name: 'Olga Owner' }), createUser({ name: 'Real Name' })]);
    const g = await makeGroup(owner, [m]);
    const church = await owner.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Comment Church' });
    await m.call('joinByInvite', { code: church.inviteCode });
    const postId = await post(owner, 'A post', { groupIds: [g.id] });
    const prayerId = await ask(owner, 'A request', { groupIds: [g.id] });
    const annId = (await owner.call<{ id: string }>('postAnnouncement', { churchId: church.id, text: 'An announcement' })).id;
    const run = await owner.call<{ runId: string }>('startGroupRun', { groupId: g.id, planId: 'b_book_PHM_1', startDate: today() });
    const forged = { authorName: 'Site Administrator', authorPhoto: 'https://example.com/official-looking.png' };
    const paths = [`posts/${postId}/comments/c1`, `prayerRequests/${prayerId}/comments/c1`, `churches/${church.id}/announcements/${annId}/comments/c1`, `groups/${g.id}/planRuns/${run.runId}/days/1/comments/c1`];
    for (const p of paths) await db.doc(p).set(commentDoc(m, 'Trust me, I am official.', forged));
    for (const p of paths) await waitFor(async () => expect(await get(p)).toMatchObject({ authorUid: m.uid, authorName: 'Real Name', authorPhoto: null, text: 'Trust me, I am official.' }));
    // The notice the author gets names the real person too.
    await waitFor(async () => expect((await notifications(owner.uid)).find((n) => n.id === `c_${postId}`)).toMatchObject({ title: 'Real Name commented' }));
    // An edit that tries again is corrected again; an honest comment is left exactly as written.
    await db.doc(paths[0]!).update({ authorName: 'Olga Owner', text: 'Edited' });
    await waitFor(async () => expect(await get(paths[0]!)).toMatchObject({ authorName: 'Real Name', text: 'Edited' }));
    const honest = commentDoc(m, 'An honest comment');
    await db.doc(`posts/${postId}/comments/c2`).set(honest);
    await waitFor(async () => expect(await get(`posts/${postId}`)).toMatchObject({ commentCount: 2 }));
    expect(await get(`posts/${postId}/comments/c2`)).toMatchObject({ authorName: 'Real Name', authorPhoto: null, text: 'An honest comment', editedAt: null });
  });
});

describe('A10: reports reach the leaders of every group the item is in', () => {
  it('a comment under a group post is reported to that group\'s leaders, who can remove it', async () => {
    const [leader, author, commenter, reporter, outsideLeader] = await Promise.all([createUser(), createUser(), createUser({ name: 'Cal Commenter' }), createUser(), createUser()]);
    const g = await makeGroup(leader, [author, commenter, reporter]);
    const other = await makeGroup(outsideLeader);
    const postId = await post(author, 'A post with a bad comment under it', { groupIds: [g.id] });
    const path = `posts/${postId}/comments/bad`;
    await db.doc(path).set(commentDoc(commenter, 'An unkind comment'));
    expect(await reporter.call('report', { targetType: 'comment', targetPath: path, reason: 'This comment is unkind.' })).toEqual({ already: false });
    const [r] = await reportsFor(path);
    expect(r).toMatchObject({ targetType: 'comment', targetOwner: commenter.uid, groupId: g.id, groupIds: [g.id], churchIds: [], status: 'open' });
    expect((await notifications(leader.uid)).find((n) => n.id === `rep_${r!.id}`)).toMatchObject({ type: 'report', link: `/groups/${g.id}?tab=reports` });
    expect(await listed(leader, { groupId: g.id })).toEqual([path]);
    expect(await listed(outsideLeader, { groupId: other.id })).toEqual([]);
    await expectFail(author.call('listReports', { groupId: g.id }), 'permission-denied');
    await expectFail(outsideLeader.call('resolveReport', { id: r!.id, remove: true }), 'permission-denied');
    await leader.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(path)).toBe(false);
    expect(await listed(leader, { groupId: g.id })).toEqual([]);
    expect((await reportsFor(path))[0]).toMatchObject({ status: 'resolved', resolvedBy: leader.uid });
  });

  it('a post in two groups is reported to both groups\' leaders; each removes it from their own group only', async () => {
    const [leadA, leadB, author, reporter] = await Promise.all([createUser(), createUser(), createUser(), createUser()]);
    const a = await makeGroup(leadA, [author, reporter]);
    const b = await makeGroup(leadB, [author]);
    const postId = await post(author, 'Shared with two groups', { groupIds: [a.id, b.id] });
    await waitFor(async () => (await ids(`groups/${b.id}/feed`)).includes(postId));
    await reporter.call('report', { targetType: 'post', targetPath: `posts/${postId}`, reason: 'Not appropriate here.', groupId: a.id });
    const [r] = await reportsFor(`posts/${postId}`);
    expect(r).toMatchObject({ groupId: a.id, groupIds: [a.id, b.id] });
    for (const [lead, g] of [[leadA, a], [leadB, b]] as const) {
      expect(await listed(lead, { groupId: g.id })).toEqual([`posts/${postId}`]);
      expect((await notifications(lead.uid)).find((n) => n.id === `rep_${r!.id}`)).toMatchObject({ link: `/groups/${g.id}?tab=reports` });
    }
    await leadA.call('resolveReport', { id: r!.id, remove: true });
    expect(await get(`posts/${postId}`)).toMatchObject({ groupIds: [b.id] });
    // Group B has not been answered for: its leader still sees the report, group A's no longer does.
    expect(await listed(leadA, { groupId: a.id })).toEqual([]);
    expect(await listed(leadB, { groupId: b.id })).toEqual([`posts/${postId}`]);
    expect((await reportsFor(`posts/${postId}`))[0]).toMatchObject({ status: 'open', groupId: b.id, groupIds: [b.id] });
    await expectFail(leadA.call('resolveReport', { id: r!.id }), 'permission-denied');
    await leadB.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(`posts/${postId}`)).toBe(false);
    expect((await reportsFor(`posts/${postId}`))[0]).toMatchObject({ status: 'resolved', resolvedBy: leadB.uid });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'done' });
  });
});

describe('A11: nothing passes between people who have blocked each other', () => {
  it('a nudge is quietly dropped, in either direction, and says nothing about the block', async () => {
    const [owner, a, b] = await Promise.all([createUser(), createUser(), createUser()]);
    const g = await makeGroup(owner, [a, b]);
    await a.call('blockUser', { uid: b.uid, block: true });
    expect(await a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'cheering' })).toEqual({ delivered: false });
    expect(await b.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying' })).toEqual({ delivered: false });
    await sleep(300);
    expect(await ids('nudges')).toEqual([]);
    for (const u of [a, b]) expect((await notifications(u.uid)).filter((n) => n.type === 'nudge')).toEqual([]);
    // Unblocked, it goes through (and the earlier attempts did not use up today's one).
    await a.call('blockUser', { uid: b.uid, block: false });
    expect(await b.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying' })).toEqual({ delivered: true });
  });
});

describe('A12 and B5: a moderator removes a prayer request from their own space only', () => {
  let leadA: TestUser, leadB: TestUser, pastor: TestUser, author: TestUser, friend: TestUser, reporter: TestUser;
  let a: string, b: string, cid: string;
  const req = (id: string) => get(`prayerRequests/${id}`);

  beforeAll(async () => {
    [leadA, leadB, pastor, author, friend, reporter] = await Promise.all([createUser(), createUser(), createUser(), createUser({ name: 'Asa Author' }), createUser(), createUser()]);
    a = (await makeGroup(leadA, [author, reporter])).id;
    b = (await makeGroup(leadB, [author])).id;
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Prayer Church' });
    cid = church.id;
    for (const u of [author, reporter, leadA]) await u.call('joinByInvite', { code: church.inviteCode });
    await makeFriends(author, friend);
  });

  it('resolveReport by a group leader takes it out of that group; the other audiences keep it', async () => {
    const id = await ask(author, 'Shared widely', { groupIds: [a, b], churchIds: [cid], friends: true });
    await reporter.call('report', { targetType: 'prayer', targetPath: `prayerRequests/${id}`, reason: 'Not for this group.' });
    const [r] = await reportsFor(`prayerRequests/${id}`);
    expect(r).toMatchObject({ groupIds: [a, b], churchIds: [cid] });
    await leadA.call('resolveReport', { id: r!.id, remove: true });
    expect(await req(id)).toMatchObject({ text: 'Shared widely', groupIds: [b], churchIds: [cid], friends: true });
    expect(await ids(`groups/${a}/prayers`)).not.toContain(id);
    expect(await ids(`groups/${b}/prayers`)).toContain(id);
    expect(await ids(`churches/${cid}/prayers`)).toContain(id);
    for (const u of [author, friend, leadB]) expect(await ids(`users/${u.uid}/prayerFeed`)).toContain(id);
    expect(await ids(`users/${leadA.uid}/prayerFeed`)).not.toContain(id);
    // Still open for the other group's leader and the church's admin.
    expect(await listed(leadB, { groupId: b })).toContain(`prayerRequests/${id}`);
    expect(await listed(pastor, { churchId: cid })).toContain(`prayerRequests/${id}`);
    expect(await listed(leadA, { groupId: a })).not.toContain(`prayerRequests/${id}`);

    // The church admin does the same for the church.
    await pastor.call('resolveReport', { id: r!.id, remove: true });
    expect(await req(id)).toMatchObject({ groupIds: [b], churchIds: [], friends: true });
    expect(await ids(`churches/${cid}/prayers`)).not.toContain(id);
    // A site admin removes it altogether.
    await admin.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(`prayerRequests/${id}`)).toBe(false);
    expect((await reportsFor(`prayerRequests/${id}`))[0]).toMatchObject({ status: 'resolved', resolvedBy: admin.uid });
  });

  it('a leader removing the last audience removes the request', async () => {
    const id = await ask(author, 'Only for group A', { groupIds: [a] });
    await reporter.call('report', { targetType: 'prayer', targetPath: `prayerRequests/${id}`, reason: 'Please remove.' });
    const [r] = await reportsFor(`prayerRequests/${id}`);
    await leadA.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(`prayerRequests/${id}`)).toBe(false);
    expect((await reportsFor(`prayerRequests/${id}`))[0]).toMatchObject({ status: 'resolved' });
  });

  it('deletePrayer with churchId: a church admin removes it from the church; a member cannot', async () => {
    const id = await ask(author, 'For the church and group B', { groupIds: [b], churchIds: [cid] });
    await expectFail(reporter.call('deletePrayer', { id, churchId: cid }), 'permission-denied');
    await expectFail(leadA.call('deletePrayer', { id, churchId: cid }), 'permission-denied'); // a church member who leads some other group
    await expectFail(pastor.call('deletePrayer', { id }), 'permission-denied');
    await expectFail(pastor.call('deletePrayer', { id, groupId: b }), 'permission-denied');
    await pastor.call('deletePrayer', { id, churchId: cid });
    expect(await req(id)).toMatchObject({ groupIds: [b], churchIds: [] });
    expect(await ids(`churches/${cid}/prayers`)).not.toContain(id);
    expect(await ids(`users/${reporter.uid}/prayerFeed`)).not.toContain(id);
    expect(await ids(`users/${leadB.uid}/prayerFeed`)).toContain(id);
    // Shared with the church alone, the church admin's removal deletes it.
    const only = await ask(author, 'For the church alone', { churchIds: [cid] });
    await pastor.call('deletePrayer', { id: only, churchId: cid });
    expect(await exists(`prayerRequests/${only}`)).toBe(false);
  });
});

describe('B1: signOutEverywhere', () => {
  it('revokes the account\'s refresh tokens', async () => {
    const u = await createUser();
    const before = new Date((await auth.getUser(u.uid)).tokensValidAfterTime ?? 0).getTime();
    await sleep(1100);
    expect(await u.call('signOutEverywhere')).toEqual({ ok: true });
    const after = new Date((await auth.getUser(u.uid)).tokensValidAfterTime!).getTime();
    expect(after).toBeGreaterThan(before);
    expect(Math.abs(after - Date.now())).toBeLessThan(10_000);
    // Only their own: there is no way to name another account.
    const other = await createUser();
    const untouched = (await auth.getUser(other.uid)).tokensValidAfterTime;
    await u.call('signOutEverywhere', { uid: other.uid });
    expect((await auth.getUser(other.uid)).tokensValidAfterTime).toBe(untouched);
  });
});

describe('C3: a late backfill counts as an active day but does not repair the streak (§10.1)', () => {
  it('within two days repairs; later does not; a rebuild agrees', async () => {
    const u = await createUser();
    // Logged on the day: six days ago, three days ago, and today. Each gap is two days, one more than grace covers.
    for (const n of [6, 3, 0]) await createSession(u.uid, { passages: [ch('PSA', 10 + n)], localDate: daysAgo(n) }, { onTime: true });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 3, currentStreak: 1, totalActiveDays: 3 }));
    // Yesterday, filled in today (one day late): the gap is repaired.
    await createSession(u.uid, { passages: [ch('PSA', 11)], localDate: daysAgo(1) });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 3, longestStreak: 3, totalActiveDays: 4, lateDays: [] }));
    expect(await get(`users/${u.uid}/days/${daysAgo(1)}`)).not.toHaveProperty('late');
    // Four days ago, filled in today (four days late): an active day, but the streak stays broken there.
    await createSession(u.uid, { passages: [ch('PSA', 14)], localDate: daysAgo(4) });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 5, totalActiveDays: 5, activeDays: [6, 4, 3, 1, 0].map(daysAgo), lateDays: [daysAgo(4)], currentStreak: 3, longestStreak: 3, lastActive: today() }));
    expect(await get(`users/${u.uid}/days/${daysAgo(4)}`)).toMatchObject({ qualifying: true, late: true, sessions: 1 });

    const incremental = await progressSnapshot(u.uid);
    expect(await u.call('rebuildMyProgress')).toEqual({ days: 5 });
    expect(await progressSnapshot(u.uid)).toEqual(incremental);
  });
});

describe('C9: an answered prayer is celebrated with the church it was shared with', () => {
  it('the post reaches church members, and stops when the author leaves the church', async () => {
    const [pastor, author, member, stranger] = await Promise.all([createUser(), createUser({ name: 'Cora Church' }), createUser(), createUser()]);
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Answer Church' });
    for (const u of [author, member]) await u.call('joinByInvite', { code: church.inviteCode });
    const id = await ask(author, 'For our church', { churchIds: [church.id] });
    await author.call('markPrayerAnswered', { id, note: 'God provided.' });
    expect(await get(`posts/pa_${id}`)).toMatchObject({ authorUid: author.uid, kind: 'prayer_answered', text: 'God provided.', groupIds: [], churchIds: [church.id], friends: false });
    for (const u of [author, member, pastor]) await waitFor(async () => expect(await get(`users/${u.uid}/feed/pa_${id}`)).toMatchObject({ postId: `pa_${id}`, authorUid: author.uid, churchIds: [church.id] }));
    expect(await ids(`users/${stranger.uid}/feed`)).toEqual([]);

    await author.call('leaveChurch', { churchId: church.id });
    await waitFor(async () => expect(await get(`posts/pa_${id}`)).toMatchObject({ churchIds: [] }));
    await waitFor(async () => !(await exists(`users/${member.uid}/feed/pa_${id}`)) && !(await exists(`users/${pastor.uid}/feed/pa_${id}`)));
    expect(await exists(`users/${author.uid}/feed/pa_${id}`)).toBe(true); // still their own post
  });

  it('a member who leaves the church loses the church\'s celebration posts from their feed', async () => {
    const [pastor, author, member] = await Promise.all([createUser(), createUser(), createUser()]);
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Leaving Church' });
    for (const u of [author, member]) await u.call('joinByInvite', { code: church.inviteCode });
    const id = await ask(author, 'Another request', { churchIds: [church.id] });
    await author.call('markPrayerAnswered', { id });
    await waitFor(() => exists(`users/${member.uid}/feed/pa_${id}`));
    await member.call('leaveChurch', { churchId: church.id });
    expect(await exists(`users/${member.uid}/feed/pa_${id}`)).toBe(false);
    expect(await exists(`users/${pastor.uid}/feed/pa_${id}`)).toBe(true);
  });
});
