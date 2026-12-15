/** §8: groups — creation, invites, approval, roles, removal, leaving, deletion, and nudges. */
import { beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '@app/shared';
import { ch, createSession, createUser, db, docsOf, exists, expectFail, get, ids, makeGroup, notifications, resetEmulators, today, waitFor, waitForNotification, type TestUser } from './helpers';

beforeAll(resetEmulators);

const index = async (u: TestUser) => (await get(`users/${u.uid}/private/memberIndex`))!.groupIds as string[];
const feed = (u: TestUser) => ids(`users/${u.uid}/feed`);
const post = async (u: TestUser, text: string, gid: string, friends = false) => (await u.call<{ id: string }>('createPost', { kind: 'text', text, audience: { groupIds: [gid], churchIds: [], friends } })).id;
const role = async (gid: string, u: TestUser) => (await get(`groups/${gid}/members/${u.uid}`))?.role as string | undefined;

describe('creating and joining', () => {
  let owner: TestUser, joiner: TestUser;
  let gid: string;
  let code: string;

  it('create: the group, the owner row, the invite, and the member index', async () => {
    owner = await createUser({ name: 'Grace Owner' });
    const unverified = await createUser({ verified: false });
    await expectFail(unverified.call('createGroup', { name: 'Unverified', timeZone: 'UTC' }), 'failed-precondition');
    await expectFail(owner.call('createGroup', { name: 'x', timeZone: 'UTC' }), 'invalid-argument');
    await expectFail(owner.call('createGroup', { name: 'Bad zone', timeZone: 'Nowhere/None' }), 'invalid-argument');
    const before = ((await get('adminData/counters'))?.groups as number | undefined) ?? 0;

    const res = await owner.call<{ id: string; inviteCode: string }>('createGroup', { name: 'Tuesday Group', description: 'We read together.', emoji: '🔥', color: 'sky', timeZone: 'America/New_York' });
    gid = res.id;
    code = res.inviteCode;
    expect(await get(`groups/${gid}`)).toMatchObject({ name: 'Tuesday Group', description: 'We read together.', emoji: '🔥', color: 'sky', timeZone: 'America/New_York', churchId: null, churchPending: null, listedInChurch: false, approveJoins: false, inviteEnabled: true, ownerUid: owner.uid, memberCount: 1, xp: 0, level: 1, totals: { chapters: 0, seconds: 0, sessions: 0, prayers: 0, plansCompleted: 0, fullHouseDays: 0, streak: 0, bestStreak: 0, lastActiveDate: null } });
    expect(await get(`groups/${gid}/members/${owner.uid}`)).toMatchObject({ role: 'owner', displayName: 'Grace Owner', username: owner.username });
    expect(await get(`invites/${code}`)).toMatchObject({ kind: 'group', id: gid });
    // The code is a secret for leaders: it is in private/invite, and nowhere on the document members can read.
    expect(await get(`groups/${gid}/private/invite`)).toMatchObject({ code });
    expect(JSON.stringify(await get(`groups/${gid}`))).not.toContain(code);
    expect(await get(`groups/${gid}`)).not.toHaveProperty('inviteCode');
    expect(await index(owner)).toEqual([gid]);
    expect((await get('adminData/counters'))!.groups).toBe(before + 1);
  });

  it('preview and join by invite link, with feed backfill', async () => {
    const earlier = await post(owner, 'Welcome, whoever joins next.', gid);
    await waitFor(async () => (await ids(`groups/${gid}/feed`)).includes(earlier));
    joiner = await createUser({ name: 'Joel Joiner' });
    const notYetOnboarded = await createUser({ onboard: false });
    expect(await notYetOnboarded.call('previewInvite', { code })).toMatchObject({ found: true, kind: 'group', id: gid, name: 'Tuesday Group', memberCount: 1 });
    expect(await joiner.call('previewInvite', { code: 'zzzzzzzzzz' })).toEqual({ found: false });
    await expectFail(notYetOnboarded.call('joinByInvite', { code }), 'failed-precondition');
    await expectFail(joiner.call('joinByInvite', { code: 'zzzzzzzzzz' }), 'not-found');

    expect(await joiner.call('joinByInvite', { code: code.toUpperCase() })).toEqual({ kind: 'group', id: gid, status: 'joined' });
    expect(await get(`groups/${gid}/members/${joiner.uid}`)).toMatchObject({ role: 'member', displayName: 'Joel Joiner', username: joiner.username });
    expect(await get(`groups/${gid}/members/${joiner.uid}`)).not.toHaveProperty('firstSessionAwarded');
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 2 });
    expect(await index(joiner)).toEqual([gid]);
    // Recent group posts are already in the new member's home feed.
    expect(await feed(joiner)).toContain(earlier);
    expect(await waitForNotification(owner.uid, 'group_join')).toMatchObject({ body: 'Joel Joiner joined the group.' });

    // Joining twice does not count twice.
    expect(await joiner.call('joinByInvite', { code })).toMatchObject({ status: 'joined' });
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 2 });
    expect(await ids(`groups/${gid}/members`)).toEqual([owner.uid, joiner.uid].sort());
  });

  it('reading already logged today counts for the group from the moment of joining', async () => {
    const reader = await createUser();
    await createSession(reader.uid, { passages: [ch('PSA', 1)] });
    await waitFor(async () => expect(await get(`users/${reader.uid}/private/stats`)).toMatchObject({ totalSessions: 1 }));
    const g = await makeGroup(await createUser(), [], { timeZone: 'UTC' });
    await reader.call('joinByInvite', { code: g.inviteCode });
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${today()}`)).toMatchObject({ activeCount: 1, memberCount: 2, xp: 50 }));
  });

  it('leaders regenerate or disable the invite link', async () => {
    await expectFail(joiner.call('setInvite', { groupId: gid, mode: 'regenerate' }), 'permission-denied');
    const { inviteCode: fresh } = await owner.call<{ inviteCode: string }>('setInvite', { groupId: gid, mode: 'regenerate' });
    expect(fresh).not.toBe(code);
    expect(await exists(`invites/${code}`)).toBe(false);
    expect(await get(`groups/${gid}`)).toMatchObject({ inviteEnabled: true });
    expect(await get(`groups/${gid}/private/invite`)).toMatchObject({ code: fresh });
    const late = await createUser();
    await expectFail(late.call('joinByInvite', { code }), 'not-found');
    expect(await late.call('joinByInvite', { code: fresh })).toMatchObject({ status: 'joined' });

    expect(await owner.call('setInvite', { groupId: gid, mode: 'disable' })).toEqual({ inviteCode: null });
    expect(await exists(`invites/${fresh}`)).toBe(false);
    expect(await get(`groups/${gid}`)).toMatchObject({ inviteEnabled: false, memberCount: 3 });
    expect(await exists(`groups/${gid}/private/invite`)).toBe(false);
    await expectFail((await createUser()).call('joinByInvite', { code: fresh }), 'not-found');
    expect(await ids('invites')).not.toContain(fresh);
  });

  it('enforces the size limit and the groups-per-person limit', async () => {
    const g = await makeGroup(await createUser());
    await db.doc(`groups/${g.id}`).update({ memberCount: LIMITS.groupMembersMax });
    const u = await createUser();
    await expectFail(u.call('joinByInvite', { code: g.inviteCode }), 'failed-precondition');
    expect(await exists(`groups/${g.id}/members/${u.uid}`)).toBe(false);
    expect(await index(u)).toEqual([]);
    await db.doc(`groups/${g.id}`).update({ memberCount: 1 });

    await db.doc(`users/${u.uid}/private/memberIndex`).update({ groupIds: Array.from({ length: LIMITS.groupsPerUserMax }, (_, i) => `g${i}`) });
    await expectFail(u.call('joinByInvite', { code: g.inviteCode }), 'failed-precondition');
    await expectFail(u.call('createGroup', { name: 'One too many', timeZone: 'UTC' }), 'failed-precondition');
    expect(await get(`groups/${g.id}`)).toMatchObject({ memberCount: 1 });
  });
});

describe('approval-required joins', () => {
  it('request, decline, request again, accept', async () => {
    const [owner, member, asker] = await Promise.all([createUser(), createUser(), createUser({ name: 'Asa Asker' })]);
    const g = await makeGroup(owner, [member]);
    await expectFail(member.call('updateGroup', { groupId: g.id, approveJoins: true }), 'permission-denied');
    await owner.call('updateGroup', { groupId: g.id, approveJoins: true, description: 'By approval.' });
    expect(await get(`groups/${g.id}`)).toMatchObject({ approveJoins: true, description: 'By approval.', memberCount: 2 });

    expect(await asker.call('joinByInvite', { code: g.inviteCode })).toEqual({ kind: 'group', id: g.id, status: 'requested' });
    expect(await get(`groups/${g.id}/joinRequests/${asker.uid}`)).toMatchObject({ displayName: 'Asa Asker', username: asker.username });
    expect(await exists(`groups/${g.id}/members/${asker.uid}`)).toBe(false);
    expect(await index(asker)).toEqual([]);
    expect(await get(`groups/${g.id}`)).toMatchObject({ memberCount: 2 });
    expect(await waitForNotification(owner.uid, 'join_request')).toMatchObject({ body: 'Asa Asker asked to join.' });
    expect((await notifications(member.uid)).filter((n) => n.type === 'join_request')).toEqual([]);

    await expectFail(member.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: true }), 'permission-denied');
    await expectFail(asker.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: true }), 'permission-denied');
    await owner.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: false });
    expect(await exists(`groups/${g.id}/joinRequests/${asker.uid}`)).toBe(false);
    expect(await exists(`groups/${g.id}/members/${asker.uid}`)).toBe(false);
    await expectFail(owner.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: true }), 'not-found');

    await asker.call('joinByInvite', { code: g.inviteCode });
    await owner.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: true });
    expect(await role(g.id, asker)).toBe('member');
    expect(await exists(`groups/${g.id}/joinRequests/${asker.uid}`)).toBe(false);
    expect(await get(`groups/${g.id}`)).toMatchObject({ memberCount: 3 });
    expect(await index(asker)).toEqual([g.id]);
    expect(await waitForNotification(asker.uid, 'join_accepted')).toMatchObject({ link: `/groups/${g.id}` });
    // Existing members use the link without a new request.
    expect(await member.call('joinByInvite', { code: g.inviteCode })).toMatchObject({ status: 'joined' });
    expect(await ids(`groups/${g.id}/joinRequests`)).toEqual([]);
  });
});

describe('roles, removal, leaving, and deletion', () => {
  let owner: TestUser, leader: TestUser, member: TestUser, other: TestUser, outsider: TestUser;
  let gid: string;

  beforeAll(async () => {
    [owner, leader, member, other, outsider] = await Promise.all([createUser({ name: 'Owner' }), createUser({ name: 'Leader' }), createUser({ name: 'Member' }), createUser({ name: 'Other' }), createUser()]);
    gid = (await makeGroup(owner, [leader, member, other])).id;
  });

  it('only the owner changes roles; leaders moderate members but not each other', async () => {
    await expectFail(member.call('setMemberRole', { groupId: gid, uid: other.uid, role: 'leader' }), 'permission-denied');
    await expectFail(owner.call('setMemberRole', { groupId: gid, uid: outsider.uid, role: 'leader' }), 'not-found');
    await owner.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'leader' });
    await owner.call('setMemberRole', { groupId: gid, uid: other.uid, role: 'leader' });
    expect(await role(gid, leader)).toBe('leader');
    await expectFail(leader.call('setMemberRole', { groupId: gid, uid: member.uid, role: 'leader' }), 'permission-denied');
    await expectFail(leader.call('removeMember', { groupId: gid, uid: other.uid }), 'permission-denied');
    await expectFail(leader.call('removeMember', { groupId: gid, uid: owner.uid }), 'permission-denied');
    await expectFail(member.call('removeMember', { groupId: gid, uid: other.uid }), 'permission-denied');
    await expectFail(leader.call('removeMember', { groupId: gid, uid: outsider.uid }), 'not-found');
    await expectFail(owner.call('setMemberRole', { groupId: gid, uid: owner.uid, role: 'member' }), 'failed-precondition');
    await owner.call('setMemberRole', { groupId: gid, uid: other.uid, role: 'member' });
    expect(await role(gid, other)).toBe('member');
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 4, ownerUid: owner.uid });
    // Leaders can edit settings.
    await leader.call('updateGroup', { groupId: gid, name: 'Renamed by a leader' });
    expect(await get(`groups/${gid}`)).toMatchObject({ name: 'Renamed by a leader' });
    await expectFail(outsider.call('updateGroup', { groupId: gid, name: 'Hijacked' }), 'permission-denied');
  });

  it('removing a member updates the index and count, and prunes feeds in both directions', async () => {
    const fromOwner = await post(owner, 'From the owner', gid);
    const fromMember = await post(member, 'From the member who will be removed', gid);
    const sid = await createSession(member.uid, { passages: [ch('ROM', 1)], groupIds: [gid], takeaway: 'Shared with the group' });
    await waitFor(async () => expect(await feed(member)).toEqual(expect.arrayContaining([fromOwner, fromMember, `s_${sid}`])));
    await waitFor(async () => expect(await ids(`groups/${gid}/feed`)).toEqual(expect.arrayContaining([fromOwner, fromMember, `s_${sid}`])));
    await waitFor(async () => expect(await feed(owner)).toEqual(expect.arrayContaining([fromMember, `s_${sid}`])));

    await leader.call('removeMember', { groupId: gid, uid: member.uid });
    expect(await exists(`groups/${gid}/members/${member.uid}`)).toBe(false);
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 3 });
    expect(await index(member)).toEqual([]);
    // The removed member no longer sees the group's posts...
    await waitFor(async () => expect((await feed(member)).filter((x) => x === fromOwner)).toEqual([]));
    await waitFor(async () => {
      for (const e of await docsOf(`users/${member.uid}/feed`)) expect(e.authorUid).toBe(member.uid);
      return true;
    });
    // ...and their own posts and sessions have left the group feed and the other members' home feeds.
    await waitFor(async () => expect((await ids(`groups/${gid}/feed`)).filter((x) => [fromMember, `s_${sid}`].includes(x))).toEqual([]));
    await waitFor(async () => expect((await feed(owner)).filter((x) => [fromMember, `s_${sid}`].includes(x))).toEqual([]));
    expect(await get(`sessions/${sid}`)).toMatchObject({ groupIds: [] });
    expect((await get(`posts/${fromMember}`))?.groupIds ?? []).toEqual([]);
    // The session is private again, so its post is gone; the reading itself is kept.
    await waitFor(async () => !(await exists(`posts/s_${sid}`)));
    expect(await get(`users/${member.uid}/private/stats`)).toMatchObject({ totalSessions: 1 });
    expect(await ids(`groups/${gid}/feed`)).toContain(fromOwner);
    // They cannot act in the group any more.
    await expectFail(member.call('sendNudge', { groupId: gid, uid: owner.uid, kind: 'cheering' }), 'permission-denied');
    await expectFail(post(member, 'Still here?', gid), 'invalid-argument');
  });

  it('a member leaves; the owner cannot leave while others remain', async () => {
    const mine = await post(other, 'From someone about to leave', gid, false);
    await waitFor(async () => (await ids(`groups/${gid}/feed`)).includes(mine));
    await expectFail(owner.call('leaveGroup', { groupId: gid }), 'failed-precondition');
    expect(await role(gid, owner)).toBe('owner');

    await other.call('leaveGroup', { groupId: gid });
    expect(await exists(`groups/${gid}/members/${other.uid}`)).toBe(false);
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 2 });
    expect(await index(other)).toEqual([]);
    await waitFor(async () => !(await ids(`groups/${gid}/feed`)).includes(mine));
    await waitFor(async () => !(await feed(owner)).includes(mine));
    await waitFor(async () => expect((await feed(other)).filter((x) => x !== mine)).toEqual([]));
    // Leaving twice, or a group you were never in, is a no-op.
    await other.call('leaveGroup', { groupId: gid });
    await outsider.call('leaveGroup', { groupId: gid });
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 2 });
  });

  it('ownership can be transferred, after which the old owner may leave', async () => {
    await expectFail(leader.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'owner' }), 'permission-denied');
    await owner.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'owner' });
    expect(await get(`groups/${gid}`)).toMatchObject({ ownerUid: leader.uid });
    expect(await role(gid, leader)).toBe('owner');
    expect(await role(gid, owner)).toBe('leader');
    expect(await waitForNotification(leader.uid, 'group_owner')).toBeTruthy();
    await owner.call('leaveGroup', { groupId: gid });
    expect(await get(`groups/${gid}`)).toMatchObject({ memberCount: 1, ownerUid: leader.uid });
    expect(await index(owner)).toEqual([]);
  });

  it('the last person leaving removes the group', async () => {
    const code = (await get(`groups/${gid}/private/invite`))!.code as string;
    await leader.call('leaveGroup', { groupId: gid });
    await waitFor(async () => !(await exists(`groups/${gid}`)));
    expect(await ids(`groups/${gid}/members`)).toEqual([]);
    expect(await exists(`invites/${code}`)).toBe(false);
    expect(await index(leader)).toEqual([]);
  });

  it('delete: only the owner; everything under the group goes and members lose access', async () => {
    const [o, m, n] = await Promise.all([createUser(), createUser(), createUser()]);
    const g = await makeGroup(o, [m, n]);
    const before = (await get('adminData/counters'))!.groups as number;
    const p1 = await post(m, 'Group only', g.id);
    const sid = await createSession(n.uid, { passages: [ch('EPH', 1)], groupIds: [g.id], friends: false });
    await waitFor(async () => expect(await feed(o)).toEqual(expect.arrayContaining([p1, `s_${sid}`])));
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${today()}`)).toMatchObject({ activeCount: 1 }));
    await waitFor(async () => (await ids(`groups/${g.id}/feed`)).length >= 3); // both posts and the first-badge event

    await expectFail(m.call('deleteGroup', { groupId: g.id }), 'permission-denied');
    await expectFail((await createUser()).call('deleteGroup', { groupId: g.id }), 'permission-denied');
    await o.call('deleteGroup', { groupId: g.id });

    expect(await exists(`groups/${g.id}`)).toBe(false);
    for (const sub of ['members', 'feed', 'days', 'internal', 'badges', 'joinRequests', 'prayers', 'planRuns']) expect(await ids(`groups/${g.id}/${sub}`)).toEqual([]);
    expect(await exists(`invites/${g.inviteCode}`)).toBe(false);
    for (const u of [o, m, n]) expect(await index(u)).toEqual([]);
    expect((await get('adminData/counters'))!.groups).toBe(before - 1);
    // Nobody's home feed still shows other people's posts from that group.
    await waitFor(async () => expect((await feed(o)).length).toBe(0));
    await waitFor(async () => expect((await feed(m)).filter((x) => x !== p1)).toEqual([]));
    // Posts and sessions no longer name the group.
    expect((await db.collection('posts').where('groupIds', 'array-contains', g.id).get()).size).toBe(0);
    expect((await db.collection('sessions').where('groupIds', 'array-contains', g.id).get()).size).toBe(0);
    await waitFor(async () => !(await exists(`posts/s_${sid}`)));
    // The group's own event posts (its first badge) do not outlive it.
    expect((await db.collection('posts').where('authorUid', '==', 'system').get()).docs.filter((d) => (d.data().groupIds as string[]).length === 0).map((d) => `${d.data().authorName}: ${d.data().text}`)).toEqual([]);
    // The reading stays with the people who did it.
    expect(await get(`users/${n.uid}/private/stats`)).toMatchObject({ totalSessions: 1 });
  });
});

describe('nudges', () => {
  it('one per sender-recipient pair per day, between members only, and recipients can opt out', async () => {
    const [a, b, c, outsider] = await Promise.all([createUser({ name: 'Sam' }), createUser(), createUser(), createUser()]);
    const g = await makeGroup(a, [b, c]);
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying' }), 'invalid-argument');
    await expectFail(outsider.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying' }), 'permission-denied');
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: outsider.uid, kind: 'praying' }), 'permission-denied');
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'shaming' }), 'invalid-argument');

    expect(await a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'praying' })).toEqual({ delivered: true });
    expect(await waitForNotification(b.uid, 'nudge')).toMatchObject({ title: 'Sam is praying for you today', link: `/groups/${g.id}`, read: false });
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'cheering' }), 'resource-exhausted');
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'praying' }), 'resource-exhausted');
    expect((await notifications(b.uid)).filter((n) => n.type === 'nudge')).toHaveLength(1);

    // Other pairs, and the reverse direction, are separate.
    expect(await a.call('sendNudge', { groupId: g.id, uid: c.uid, kind: 'cheering' })).toEqual({ delivered: true });
    expect(await waitForNotification(c.uid, 'nudge')).toMatchObject({ title: 'Sam is cheering you on' });
    expect(await b.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'cheering' })).toEqual({ delivered: true });

    // Someone who turned nudges off receives nothing.
    await db.doc(`users/${a.uid}/private/settings`).update({ 'notifications.nudges': false });
    expect(await c.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying' })).toEqual({ delivered: false });
    expect((await notifications(a.uid)).filter((n) => n.type === 'nudge')).toHaveLength(1);
    // Nothing about a nudge is posted to the group.
    expect((await db.collection('posts').where('groupIds', 'array-contains', g.id).get()).size).toBe(0);
  });
});
