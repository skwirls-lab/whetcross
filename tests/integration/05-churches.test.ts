/** §9: churches — creation, joining, linking groups, auto-join, announcements, roles, and leaving. */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAdmin, createUser, db, exists, expectFail, get, ids, makeGroup, notifications, resetEmulators, waitFor, waitForNotification, type TestUser } from './helpers';

let pastor: TestUser; // church admin
let leader: TestUser; // owns a group, ordinary church member
let member: TestUser; // ordinary church member
let outsider: TestUser;
let cid: string;
let churchCode: string;
let gid: string;
let groupCode: string;

const churches = async (u: TestUser) => (await get(`users/${u.uid}/private/memberIndex`))!.churchIds as string[];
const church = () => get(`churches/${cid}`);

beforeAll(async () => {
  await resetEmulators();
  [pastor, leader, member, outsider] = await Promise.all([createUser({ name: 'Pastor Paul' }), createUser({ name: 'Lydia Leader' }), createUser({ name: 'Mia Member' }), createUser()]);
  const g = await makeGroup(leader, [], { name: 'Young Adults' });
  gid = g.id;
  groupCode = g.inviteCode;
});

describe('churches', () => {
  it('create: the creator is the admin and the first member', async () => {
    const unverified = await createUser({ verified: false });
    await expectFail(unverified.call('createChurch', { name: 'Unverified Church' }), 'failed-precondition');
    const res = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Grace Chapel', city: 'Springfield', description: 'A local church.', statementOfFaith: 'We believe.' });
    cid = res.id;
    churchCode = res.inviteCode;
    expect(await church()).toMatchObject({ name: 'Grace Chapel', city: 'Springfield', description: 'A local church.', statementOfFaith: 'We believe.', verified: false, autoJoinFromGroups: true, inviteEnabled: true, memberCount: 1, groupCount: 0, totalXp: 0, activeThisWeek: 0, createdBy: pastor.uid });
    expect(await get(`churches/${cid}/members/${pastor.uid}`)).toMatchObject({ role: 'admin', displayName: 'Pastor Paul' });
    expect(await get(`invites/${churchCode}`)).toMatchObject({ kind: 'church', id: cid });
    // Anyone signed in can read a church document, so the code is kept in private/invite for its admins.
    expect(await get(`churches/${cid}/private/invite`)).toMatchObject({ code: churchCode });
    expect(JSON.stringify(await church())).not.toContain(churchCode);
    expect(await churches(pastor)).toEqual([cid]);
  });

  it('join by the church invite link', async () => {
    expect(await member.call('previewInvite', { code: churchCode })).toMatchObject({ found: true, kind: 'church', id: cid, name: 'Grace Chapel', memberCount: 1 });
    expect(await member.call('joinByInvite', { code: churchCode })).toEqual({ kind: 'church', id: cid, status: 'joined' });
    expect(await get(`churches/${cid}/members/${member.uid}`)).toMatchObject({ role: 'member', displayName: 'Mia Member', username: member.username });
    expect(await church()).toMatchObject({ memberCount: 2 });
    expect(await churches(member)).toEqual([cid]);
    await member.call('joinByInvite', { code: churchCode });
    expect(await church()).toMatchObject({ memberCount: 2 });
  });

  it('a group links when a church admin approves its request', async () => {
    // The leader has to belong to the church first.
    await expectFail(leader.call('requestChurchLink', { groupId: gid, churchId: cid }), 'permission-denied');
    await leader.call('joinByInvite', { code: churchCode });
    await expectFail(member.call('requestChurchLink', { groupId: gid, churchId: cid }), 'permission-denied');
    await expectFail(leader.call('requestChurchLink', { groupId: gid, churchId: 'no-such-church' }), 'not-found');

    await leader.call('requestChurchLink', { groupId: gid, churchId: cid });
    expect(await get(`groups/${gid}`)).toMatchObject({ churchId: null, churchPending: cid });
    expect(await church()).toMatchObject({ groupCount: 0 });
    expect(await waitForNotification(pastor.uid, 'church_link')).toMatchObject({ id: `link_${gid}`, title: 'Grace Chapel' });

    await expectFail(leader.call('respondChurchLink', { churchId: cid, groupId: gid, accept: true }), 'permission-denied');
    await pastor.call('respondChurchLink', { churchId: cid, groupId: gid, accept: false });
    expect(await get(`groups/${gid}`)).toMatchObject({ churchId: null, churchPending: null });
    expect(await church()).toMatchObject({ groupCount: 0 });
    await expectFail(pastor.call('respondChurchLink', { churchId: cid, groupId: gid, accept: true }), 'not-found');

    await db.doc(`groups/${gid}`).update({ xp: 120 });
    await leader.call('requestChurchLink', { groupId: gid, churchId: cid });
    await pastor.call('respondChurchLink', { churchId: cid, groupId: gid, accept: true });
    expect(await get(`groups/${gid}`)).toMatchObject({ churchId: cid, churchPending: null });
    expect(await church()).toMatchObject({ groupCount: 1, totalXp: 120 });
    await waitFor(async () => expect((await notifications(leader.uid)).filter((n) => n.type === 'church_link').map((n) => n.body)).toContain('Your group is now linked to the church.'));
    // Asking again for the same church does not count the group twice.
    await pastor.call('requestChurchLink', { groupId: gid, churchId: cid }).catch(() => {});
    expect(await church()).toMatchObject({ groupCount: 1, totalXp: 120 });
  });

  it('a church admin who leads a group links it directly', async () => {
    const g = await makeGroup(pastor);
    await pastor.call('requestChurchLink', { groupId: g.id, churchId: cid });
    expect(await get(`groups/${g.id}`)).toMatchObject({ churchId: cid, churchPending: null });
    expect(await church()).toMatchObject({ groupCount: 2 });
    // Unlinking, and deleting a linked group, keep the church's count right.
    await pastor.call('requestChurchLink', { groupId: g.id, churchId: null });
    expect(await get(`groups/${g.id}`)).toMatchObject({ churchId: null, listedInChurch: false });
    expect(await church()).toMatchObject({ groupCount: 1 });
    await pastor.call('requestChurchLink', { groupId: g.id, churchId: cid });
    expect(await church()).toMatchObject({ groupCount: 2 });
    await pastor.call('deleteGroup', { groupId: g.id });
    expect(await church()).toMatchObject({ groupCount: 1, totalXp: 120 });
  });

  it('joining a linked group joins the church automatically, unless the church turned that off', async () => {
    const auto = await createUser({ name: 'Auto Joiner' });
    await auto.call('joinByInvite', { code: groupCode, toldChurch: cid });
    await waitFor(async () => expect(await get(`churches/${cid}/members/${auto.uid}`)).toMatchObject({ role: 'member', displayName: 'Auto Joiner' }));
    expect(await churches(auto)).toEqual([cid]);
    expect(await church()).toMatchObject({ memberCount: 4 });

    await expectFail(leader.call('updateChurch', { churchId: cid, autoJoinFromGroups: false }), 'permission-denied');
    await pastor.call('updateChurch', { churchId: cid, autoJoinFromGroups: false, city: 'Shelbyville' });
    expect(await church()).toMatchObject({ autoJoinFromGroups: false, city: 'Shelbyville', name: 'Grace Chapel' });
    const manual = await createUser();
    await manual.call('joinByInvite', { code: groupCode, toldChurch: cid });
    expect(await exists(`groups/${gid}/members/${manual.uid}`)).toBe(true);
    expect(await exists(`churches/${cid}/members/${manual.uid}`)).toBe(false);
    expect(await churches(manual)).toEqual([]);
    expect(await church()).toMatchObject({ memberCount: 4 });
  });

  it('a listed group takes join requests from church members', async () => {
    await expectFail(member.call('requestJoinGroup', { groupId: gid }), 'not-found');
    await leader.call('updateGroup', { groupId: gid, listedInChurch: true });
    await expectFail(outsider.call('requestJoinGroup', { groupId: gid }), 'permission-denied');
    await member.call('requestJoinGroup', { groupId: gid });
    expect(await get(`groups/${gid}/joinRequests/${member.uid}`)).toMatchObject({ displayName: 'Mia Member' });
    expect(await waitForNotification(leader.uid, 'join_request')).toMatchObject({ body: 'Mia Member asked to join.' });
    await leader.call('respondJoinRequest', { groupId: gid, uid: member.uid, accept: true });
    expect(await get(`groups/${gid}/members/${member.uid}`)).toMatchObject({ role: 'member' });
  });

  it('announcements: admins post, members are told, reactions and comments are counted', async () => {
    await expectFail(member.call('postAnnouncement', { churchId: cid, text: 'Not an admin' }), 'permission-denied');
    await expectFail(pastor.call('postAnnouncement', { churchId: cid, text: '   ' }), 'invalid-argument');
    const { id } = await pastor.call<{ id: string }>('postAnnouncement', { churchId: cid, text: 'Service is at ten this Sunday.' });
    const path = `churches/${cid}/announcements/${id}`;
    expect(await get(path)).toMatchObject({ authorUid: pastor.uid, authorName: 'Pastor Paul', text: 'Service is at ten this Sunday.', reactionCounts: {}, commentCount: 0 });
    expect(await waitForNotification(member.uid, 'announcement')).toMatchObject({ id: `ann_${id}`, title: 'Grace Chapel', body: 'Service is at ten this Sunday.', link: `/churches/${cid}` });
    expect(await waitForNotification(leader.uid, 'announcement')).toBeTruthy();
    expect((await notifications(pastor.uid)).filter((n) => n.type === 'announcement')).toEqual([]);
    expect((await notifications(outsider.uid)).filter((n) => n.type === 'announcement')).toEqual([]);

    await db.doc(`${path}/reactions/${member.uid}`).set({ type: 'amen', createdAt: new Date() });
    await db.doc(`${path}/reactions/${leader.uid}`).set({ type: 'heart', createdAt: new Date() });
    await db.doc(`${path}/comments/c1`).set({ authorUid: member.uid, authorName: 'Mia Member', authorPhoto: null, text: 'See you there.', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await get(path)).toMatchObject({ reactionCounts: { amen: 1, heart: 1 }, commentCount: 1 }));

    await expectFail(member.call('removeComment', { path: `${path}/comments/c1` }), 'permission-denied');
    await pastor.call('removeComment', { path: `${path}/comments/c1` });
    await waitFor(async () => expect(await get(path)).toMatchObject({ commentCount: 0 }));

    await expectFail(member.call('deleteAnnouncement', { churchId: cid, id }), 'permission-denied');
    await pastor.call('deleteAnnouncement', { churchId: cid, id });
    expect(await exists(path)).toBe(false);
    expect(await ids(`${path}/reactions`)).toEqual([]);
  });

  it('roles: a church always keeps an admin; admins remove members', async () => {
    await expectFail(member.call('setChurchRole', { churchId: cid, uid: member.uid, role: 'admin' }), 'permission-denied');
    await expectFail(pastor.call('setChurchRole', { churchId: cid, uid: outsider.uid, role: 'admin' }), 'not-found');
    await expectFail(pastor.call('setChurchRole', { churchId: cid, uid: pastor.uid, role: 'member' }), 'failed-precondition');
    await expectFail(pastor.call('leaveChurch', { churchId: cid }), 'failed-precondition');
    expect(await get(`churches/${cid}/members/${pastor.uid}`)).toMatchObject({ role: 'admin' });

    await pastor.call('setChurchRole', { churchId: cid, uid: leader.uid, role: 'admin' });
    expect(await get(`churches/${cid}/members/${leader.uid}`)).toMatchObject({ role: 'admin' });
    await expectFail(pastor.call('removeChurchMember', { churchId: cid, uid: leader.uid }), 'failed-precondition');
    await expectFail(member.call('removeChurchMember', { churchId: cid, uid: pastor.uid }), 'permission-denied');

    const before = (await church())!.memberCount as number;
    await leader.call('removeChurchMember', { churchId: cid, uid: member.uid });
    expect(await exists(`churches/${cid}/members/${member.uid}`)).toBe(false);
    expect(await churches(member)).toEqual([]);
    expect(await church()).toMatchObject({ memberCount: before - 1 });
    // Removal from the church does not remove them from their group.
    expect(await exists(`groups/${gid}/members/${member.uid}`)).toBe(true);
  });

  it('leave: the member row, the count, and the index', async () => {
    const before = (await church())!.memberCount as number;
    await pastor.call('leaveChurch', { churchId: cid });
    expect(await exists(`churches/${cid}/members/${pastor.uid}`)).toBe(false);
    expect(await churches(pastor)).toEqual([]);
    expect(await church()).toMatchObject({ memberCount: before - 1 });
    await expectFail(pastor.call('postAnnouncement', { churchId: cid, text: 'I left' }), 'permission-denied');
    await pastor.call('leaveChurch', { churchId: cid });
    await outsider.call('leaveChurch', { churchId: cid });
    expect(await church()).toMatchObject({ memberCount: before - 1 });
    await expectFail(leader.call('leaveChurch', { churchId: cid }), 'failed-precondition');
  });

  it('invite links can be replaced, and only a global admin verifies a church', async () => {
    const { inviteCode } = await leader.call<{ inviteCode: string }>('setChurchInvite', { churchId: cid, mode: 'regenerate' });
    expect(await exists(`invites/${churchCode}`)).toBe(false);
    await expectFail(outsider.call('joinByInvite', { code: churchCode }), 'not-found');
    expect(await outsider.call('joinByInvite', { code: inviteCode })).toMatchObject({ kind: 'church', status: 'joined' });

    await expectFail(leader.call('adminVerifyChurch', { churchId: cid, verified: true }), 'permission-denied');
    const admin = await createAdmin();
    await admin.call('adminVerifyChurch', { churchId: cid, verified: true });
    expect(await church()).toMatchObject({ verified: true });
    // A global admin may act as a church admin without being a member.
    await admin.call('updateChurch', { churchId: cid, description: 'Edited by support.' });
    expect(await church()).toMatchObject({ description: 'Edited by support.' });
  });
});
