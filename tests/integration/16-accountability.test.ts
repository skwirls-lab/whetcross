/**
 * Open accountability: a group's owner can let members see each other's daily reading (whether they read, minutes,
 * chapters) from the day it is switched on. Everything else about groups is as it was: a group that is off shows
 * counts, never who (those tests are in 04-groups and 12-audit and are not repeated here).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ch, createAdmin, createSession, createUser, daysAgo, db, deleteSession, editSession, exists, expectFail, FieldValue, get, ids, makeGroup, notifications, resetEmulators, Timestamp, today, waitFor, waitForNotification, type TestUser } from './helpers';

beforeAll(resetEmulators);

const NOTICE = 'Members of this group can see each other\'s daily reading: whether you read, how long, and how many chapters.';
const dayId = (u: TestUser, date = today()) => `${u.uid}_${date}`;
const memberDays = (gid: string) => ids(`groups/${gid}/memberDays`);
const memberDay = (gid: string, u: TestUser, date = today()) => get(`groups/${gid}/memberDays/${dayId(u, date)}`);
const updateTime = async (path: string) => (await db.doc(path).get()).updateTime?.toMillis();
const events = async (gid: string) => (await db.collection('posts').where('groupIds', 'array-contains', gid).get()).docs.map((d) => d.data()).filter((p) => p.kind === 'group_event' && /Open accountability/.test(p.text as string));
const turn = (owner: TestUser, gid: string, on: boolean) => owner.call('updateGroup', { groupId: gid, openAccountability: on });
/** Recomputes every day of the user's from scratch and returns when all of it, group days included, is written. */
const settle = (u: TestUser) => u.call('rebuildMyProgress');
/** A session shared with friends gets a post once the whole trigger has run: a marker that it is done. */
const posted = (id: string) => waitFor(() => exists(`posts/s_${id}`));

describe('the switch', () => {
  let owner: TestUser, leader: TestUser, member: TestUser;
  let gid: string;

  it('is off for a new group unless chosen at creation', async () => {
    owner = await createUser({ name: 'Olive Owner' });
    leader = await createUser({ name: 'Leo Leader' });
    member = await createUser({ name: 'Mary Member' });
    gid = (await makeGroup(owner, [leader, member])).id;
    await owner.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'leader' });
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: false, openAccountabilitySince: null });

    const pair = await owner.call<{ id: string }>('createGroup', { name: 'Accountability pair', timeZone: 'UTC', openAccountability: true });
    expect(await get(`groups/${pair.id}`)).toMatchObject({ openAccountability: true, openAccountabilitySince: today() });
    await expectFail(owner.call('createGroup', { name: 'Bad flag', timeZone: 'UTC', openAccountability: 'yes' }), 'invalid-argument');
  });

  it('only the owner turns it on: a leader, a member, an outsider and a site admin are refused, and nothing changes', async () => {
    const outsider = await createUser();
    const admin = await createAdmin();
    await expectFail(turn(leader, gid, true), 'permission-denied');
    await expectFail(turn(member, gid, true), 'permission-denied');
    await expectFail(turn(outsider, gid, true), 'permission-denied');
    await expectFail(turn(admin, gid, true), 'permission-denied');
    // A refused request changes none of the other settings it carried either.
    const before = await get(`groups/${gid}`);
    await expectFail(leader.call('updateGroup', { groupId: gid, name: 'Renamed by the leader', openAccountability: true }), 'permission-denied');
    expect(await get(`groups/${gid}`)).toEqual(before);
    expect(before).toMatchObject({ openAccountability: false, openAccountabilitySince: null });
    expect(await memberDays(gid)).toEqual([]);
    expect(await events(gid)).toEqual([]);
    for (const u of [owner, leader, member]) expect((await notifications(u.uid)).filter((n) => n.type === 'group_accountability')).toEqual([]);
    // Leaders still change what they always could, and that leaves the switch alone.
    await leader.call('updateGroup', { groupId: gid, description: 'Edited by the leader.' });
    expect(await get(`groups/${gid}`)).toMatchObject({ description: 'Edited by the leader.', openAccountability: false, openAccountabilitySince: null });
    await expectFail(owner.call('updateGroup', { groupId: gid, openAccountability: 'on' }), 'invalid-argument');
  });

  it('the owner turns it on: the date is recorded, every other member is told, and the feed says so', async () => {
    await turn(owner, gid, true);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: true, openAccountabilitySince: today(), description: 'Edited by the leader.' });
    for (const u of [leader, member]) {
      const n = await waitForNotification(u.uid, 'group_accountability');
      expect(n).toMatchObject({ id: `accountability_${gid}`, read: false, link: `/groups/${gid}?tab=progress` });
      expect(n.title).toMatch(/open accountability is on$/);
      expect(n.body).toContain('whether you read, how long, and how many chapters');
    }
    expect((await notifications(owner.uid)).filter((n) => n.type === 'group_accountability')).toEqual([]);
    const posts = await events(gid);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ authorUid: 'system', groupIds: [gid] });
    expect(posts[0]!.text).toContain(`Open accountability is on. ${NOTICE}`);
    // The event reaches the group feed like any other.
    await waitFor(async () => (await db.collection(`groups/${gid}/feed`).get()).size >= 1);
  });

  it('turning it on again is not a change: no second notice, no second post, the date stays', async () => {
    await db.doc(`groups/${gid}`).update({ openAccountabilitySince: daysAgo(2) });
    await turn(owner, gid, true);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: true, openAccountabilitySince: daysAgo(2) });
    expect(await events(gid)).toHaveLength(1);
    await db.doc(`groups/${gid}`).update({ openAccountabilitySince: today() });
  });

  it('a leader or member cannot turn it off; the owner can, and everyone is told again', async () => {
    await expectFail(turn(leader, gid, false), 'permission-denied');
    await expectFail(turn(member, gid, false), 'permission-denied');
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: true });
    await turn(owner, gid, false);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: false, openAccountabilitySince: null });
    for (const u of [leader, member]) {
      // The same notice is replaced, so the list holds one about this group, saying how things stand now.
      const mine = await waitFor(async () => {
        const list = (await notifications(u.uid)).filter((n) => n.type === 'group_accountability');
        return list.length === 1 && /is off$/.test(list[0]!.title as string) ? list : null;
      });
      expect(mine[0]!.body).toBe('Members of this group no longer see each other\'s daily reading.');
    }
    expect((await events(gid)).map((p) => (p.text as string).slice(0, 29)).sort()).toEqual(['Open accountability is off. M', 'Open accountability is on. Me']);
  });

  it('a member who has switched off progress notifications is still told in the app', async () => {
    await db.doc(`users/${member.uid}/private/settings`).set({ notifications: { groupProgress: false, quietStart: 0, quietEnd: 1439 } }, { merge: true });
    await db.doc(`users/${member.uid}/notifications/accountability_${gid}`).delete();
    await turn(owner, gid, true);
    expect((await waitForNotification(member.uid, 'group_accountability')).title).toMatch(/is on$/);
    await turn(owner, gid, false);
  });

  it('a new owner takes the switch over with the group', async () => {
    await owner.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'owner' });
    await expectFail(turn(owner, gid, true), 'permission-denied'); // now a leader
    await turn(leader, gid, true);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: true, ownerUid: leader.uid });
  });
});

describe('member days', () => {
  let owner: TestUser, a: TestUser, b: TestUser;
  let gid: string;
  let aToday: string;

  it('while off, nothing is written about any member, whatever they log or share', async () => {
    owner = await createUser({ name: 'Owen' });
    a = await createUser({ name: 'Abby' });
    b = await createUser({ name: 'Ben' });
    gid = (await makeGroup(owner, [a, b])).id;
    const shared = await createSession(owner.uid, { passages: [ch('JHN', 1)], durationSec: 900, groupIds: [gid] });
    aToday = await createSession(a.uid, { passages: [ch('PSA', 1)], durationSec: 600 }); // private
    const earlier = await createSession(a.uid, { passages: [ch('PSA', 2)], durationSec: 300, localDate: daysAgo(1), groupIds: [gid] }, { onTime: true });
    await posted(shared);
    await posted(earlier);
    await waitFor(async () => expect(await get(`groups/${gid}/days/${today()}`)).toMatchObject({ activeCount: 2, memberCount: 3 }));
    await settle(owner);
    expect(await memberDays(gid)).toEqual([]);
  });

  it('switching on fills in today only, for each member who read today, private sessions included', async () => {
    await turn(owner, gid, true);
    expect(await memberDays(gid)).toEqual([dayId(a), dayId(owner)].sort());
    const day = (await memberDay(gid, a))!;
    expect(day).toMatchObject({ uid: a.uid, date: today(), read: true, minutes: 10, chapters: 1, sessions: 1 });
    // Exactly these fields: nothing about what was read or written.
    expect(Object.keys(day).sort()).toEqual(['chapters', 'date', 'minutes', 'read', 'sessions', 'uid', 'updatedAt']);
    expect(await memberDay(gid, owner)).toMatchObject({ read: true, minutes: 15, chapters: 1, sessions: 1 });
    // Yesterday was before the switch: not shown, though it was shared with the group at the time.
    expect(await exists(`groups/${gid}/memberDays/${dayId(a, daysAgo(1))}`)).toBe(false);
    expect(await exists(`groups/${gid}/memberDays/${dayId(b)}`)).toBe(false);
  });

  it('an unshared session with a title, takeaway and note shows as read, minutes and chapters and nothing else, even with private counting off', async () => {
    await db.doc(`users/${b.uid}/private/settings`).update({ countPrivateForGroups: false });
    await createSession(b.uid, { passages: [ch('ROM', 8), ch('ROM', 9)], durationSec: 1500, title: 'Secret title', takeaway: 'Secret takeaway', share: { duration: false, passages: false, takeaway: false } }, { note: 'Secret note' });
    await waitFor(async () => expect(await memberDay(gid, b)).toMatchObject({ uid: b.uid, date: today(), read: true, minutes: 25, chapters: 2, sessions: 1 }));
    const all = JSON.stringify((await db.collection(`groups/${gid}/memberDays`).get()).docs.map((d) => d.data()));
    expect(all).not.toMatch(/Secret|ROM|PSA|JHN/);
    // The group's own count still honours the setting: this entry was not counted there.
    expect(await get(`groups/${gid}/days/${today()}`)).toMatchObject({ activeCount: 2 });
    // And no post was made for it.
    expect((await db.collection('posts').where('authorUid', '==', b.uid).get()).size).toBe(0);
  });

  it('a short entry that does not count as reading is a day with minutes but not "read"', async () => {
    const c = await createUser({ name: 'Cora' });
    await c.call('joinByInvite', { code: (await get(`groups/${gid}/private/invite`))!.code, toldOpenAccountability: true });
    await createSession(c.uid, { type: 'sermon', passages: [], durationSec: 90, title: 'Sunday' });
    await waitFor(async () => expect(await memberDay(gid, c)).toMatchObject({ read: false, minutes: 2, chapters: 0, sessions: 1 }));
  });

  it('editing a session replaces the day; a second session adds to it; deleting takes it away again', async () => {
    await editSession(a.uid, aToday, { passages: [ch('PSA', 1, 3)], durationSec: 1200 });
    await waitFor(async () => expect(await memberDay(gid, a)).toMatchObject({ read: true, minutes: 20, chapters: 3, sessions: 1 }));
    // The same chapter read twice in a day is one chapter.
    const second = await createSession(a.uid, { passages: [ch('PSA', 3, 4)], durationSec: 300 });
    await waitFor(async () => expect(await memberDay(gid, a)).toMatchObject({ read: true, minutes: 25, chapters: 4, sessions: 2 }));
    await deleteSession(second);
    await waitFor(async () => expect(await memberDay(gid, a)).toMatchObject({ read: true, minutes: 20, chapters: 3, sessions: 1 }));
    await deleteSession(aToday);
    await waitFor(async () => expect(await exists(`groups/${gid}/memberDays/${dayId(a)}`)).toBe(false));
    aToday = await createSession(a.uid, { passages: [ch('PSA', 5)], durationSec: 600, friends: true });
    await waitFor(async () => expect(await memberDay(gid, a)).toMatchObject({ read: true, minutes: 10, chapters: 1, sessions: 1 }));
  });

  it('moving a session to a date before the switch removes it from view rather than showing the earlier day', async () => {
    const id = await createSession(b.uid, { passages: [ch('GEN', 1)], durationSec: 600, friends: true });
    await waitFor(async () => expect(await memberDay(gid, b)).toMatchObject({ minutes: 35, sessions: 2 }));
    await editSession(b.uid, id, { passages: [ch('GEN', 1)], durationSec: 600, friends: true, localDate: daysAgo(1) });
    await waitFor(async () => expect(await memberDay(gid, b)).toMatchObject({ minutes: 25, sessions: 1 }));
    await settle(b);
    expect(await exists(`groups/${gid}/memberDays/${dayId(b, daysAgo(1))}`)).toBe(false);
  });

  it('running the trigger again, or rebuilding from scratch, writes nothing new: same values, same write time', async () => {
    await posted(aToday);
    const path = `groups/${gid}/memberDays/${dayId(a)}`;
    const before = { data: await get(path), at: await updateTime(path), all: await memberDays(gid) };
    const postAt = await updateTime(`posts/s_${aToday}`);
    await db.doc(`sessions/${aToday}`).update({ updatedAt: FieldValue.serverTimestamp() });
    // The post is rewritten at the end of every run of the trigger, so its write time moving means the run is over.
    await waitFor(async () => (await updateTime(`posts/s_${aToday}`)) !== postAt);
    await settle(a);
    expect(await get(path)).toEqual(before.data);
    expect(await updateTime(path)).toBe(before.at);
    expect(await memberDays(gid)).toEqual(before.all);
  });

  it('days from the switch-on date forward are shown, earlier ones never, however they are logged afterwards', async () => {
    // As if it had been switched on three days ago, with Abby already a member then.
    await db.doc(`groups/${gid}`).update({ openAccountabilitySince: daysAgo(3) });
    await db.doc(`groups/${gid}/members/${a.uid}`).update({ joinedAt: Timestamp.fromMillis(Date.now() - 10 * 86400_000) });
    const on = await createSession(a.uid, { passages: [ch('MAT', 1)], durationSec: 480, localDate: daysAgo(3) });
    const after = await createSession(a.uid, { passages: [ch('MAT', 2)], durationSec: 540, localDate: daysAgo(2) }, { onTime: true });
    await createSession(a.uid, { passages: [ch('MAT', 3)], durationSec: 600, localDate: daysAgo(4), friends: true });
    await waitFor(async () => expect(await memberDay(gid, a, daysAgo(3))).toMatchObject({ read: true, minutes: 8, chapters: 1 }));
    await waitFor(async () => expect(await memberDay(gid, a, daysAgo(2))).toMatchObject({ read: true, minutes: 9, chapters: 1 }));
    expect(await exists(`groups/${gid}/memberDays/${dayId(a, daysAgo(4))}`)).toBe(false);
    // A rebuild from scratch agrees: every day in range (yesterday's reading from the first test is in range now), none before it.
    await settle(a);
    expect((await memberDays(gid)).filter((id) => id.startsWith(a.uid))).toEqual([3, 2, 1, 0].map((n) => dayId(a, daysAgo(n))));
    await deleteSession(on);
    await deleteSession(after);
    await waitFor(async () => expect((await memberDays(gid)).filter((id) => id.startsWith(a.uid))).toEqual([dayId(a, daysAgo(1)), dayId(a)]));
  });

  it('someone who joins later is shown from the day they joined: today\'s reading counts at once, earlier days never', async () => {
    const late = await createUser({ name: 'Lena Late' });
    await createSession(late.uid, { passages: [ch('LUK', 1)], durationSec: 720 });
    await createSession(late.uid, { passages: [ch('LUK', 2)], durationSec: 720, localDate: daysAgo(2) }, { onTime: true });
    await waitFor(async () => expect(await get(`users/${late.uid}/private/stats`)).toMatchObject({ totalSessions: 2 }));
    await late.call('joinByInvite', { code: (await get(`groups/${gid}/private/invite`))!.code, toldOpenAccountability: true });
    await waitFor(async () => expect(await memberDay(gid, late)).toMatchObject({ read: true, minutes: 12, chapters: 1 }));
    // Two days ago is after the switch-on date but before she joined.
    await settle(late);
    expect((await memberDays(gid)).filter((id) => id.startsWith(late.uid))).toEqual([dayId(late)]);
  });

  it('a session dated tomorrow is not shown before the day has begun', async () => {
    const id = await createSession(a.uid, { passages: [ch('MAT', 5)], durationSec: 600, localDate: daysAgo(-1), friends: true });
    await posted(id);
    expect(await exists(`groups/${gid}/memberDays/${dayId(a, daysAgo(-1))}`)).toBe(false);
    await deleteSession(id);
  });
});

describe('leaving, removal, account deletion, and switching off', () => {
  let owner: TestUser, leaver: TestUser, removed: TestUser, deleted: TestUser;
  let gid: string;
  const of = async (u: TestUser) => (await memberDays(gid)).filter((id) => id.startsWith(u.uid));

  it('every member has a day to begin with', async () => {
    owner = await createUser({ name: 'Opal' });
    leaver = await createUser({ name: 'Levi' });
    removed = await createUser({ name: 'Remy' });
    deleted = await createUser({ name: 'Dell' });
    gid = (await makeGroup(owner, [leaver, removed, deleted], { openAccountability: true })).id;
    for (const u of [owner, leaver, removed, deleted]) await createSession(u.uid, { passages: [ch('PSA', 23)], durationSec: 600 });
    await waitFor(async () => expect(await memberDays(gid)).toEqual([owner, leaver, removed, deleted].map((u) => dayId(u)).sort()));
  });

  it('leaving removes that member\'s days and nobody else\'s; reading after leaving is not shown', async () => {
    await leaver.call('leaveGroup', { groupId: gid });
    expect(await of(leaver)).toEqual([]);
    expect(await memberDays(gid)).toEqual([owner, removed, deleted].map((u) => dayId(u)).sort());
    await createSession(leaver.uid, { passages: [ch('PSA', 24)], durationSec: 600 });
    await settle(leaver);
    expect(await of(leaver)).toEqual([]);
  });

  it('being removed removes that member\'s days', async () => {
    await owner.call('removeMember', { groupId: gid, uid: removed.uid });
    expect(await of(removed)).toEqual([]);
    await settle(removed);
    expect(await memberDays(gid)).toEqual([owner, deleted].map((u) => dayId(u)).sort());
  });

  it('deleting an account removes that person\'s days', async () => {
    await deleted.call('deleteAccount', { confirm: 'DELETE' });
    await waitFor(async () => expect(await memberDays(gid)).toEqual([dayId(owner)]));
    // Nothing anywhere under the group still names them.
    const left = (await db.collection(`groups/${gid}/memberDays`).get()).docs.map((d) => JSON.stringify(d.data()) + d.id).join(' ');
    expect(left).not.toContain(deleted.uid);
  });

  it('switching off deletes every member day and clears the date; nothing is written while off', async () => {
    const again = await createUser({ name: 'Aggie' });
    await again.call('joinByInvite', { code: (await get(`groups/${gid}/private/invite`))!.code, toldOpenAccountability: true });
    await createSession(again.uid, { passages: [ch('PSA', 27)], durationSec: 600 });
    await waitFor(async () => expect(await memberDays(gid)).toEqual([dayId(owner), dayId(again)].sort()));
    await turn(owner, gid, false);
    expect(await memberDays(gid)).toEqual([]);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: false, openAccountabilitySince: null });
    const id = await createSession(again.uid, { passages: [ch('PSA', 28)], durationSec: 600, friends: true });
    await posted(id);
    await settle(again);
    expect(await memberDays(gid)).toEqual([]);

    // On again: a fresh start from today, with today's reading filled in.
    await turn(owner, gid, true);
    expect(await get(`groups/${gid}`)).toMatchObject({ openAccountability: true, openAccountabilitySince: today() });
    expect(await memberDays(gid)).toEqual([dayId(owner), dayId(again)].sort());
    expect(await memberDay(gid, again)).toMatchObject({ read: true, minutes: 20, chapters: 2, sessions: 2 });
  });

  it('deleting the group takes the member days with it', async () => {
    await owner.call('deleteGroup', { groupId: gid });
    expect(await memberDays(gid)).toEqual([]);
  });
});

describe('joining a group that has it on', () => {
  let owner: TestUser;
  let open: { id: string; inviteCode: string };
  let closed: { id: string; inviteCode: string };

  it('the invite preview says whether the group has it on', async () => {
    owner = await createUser({ name: 'Petra' });
    open = await makeGroup(owner, [], { openAccountability: true });
    closed = await makeGroup(owner);
    const guest = await createUser();
    expect(await guest.call('previewInvite', { code: open.inviteCode })).toMatchObject({ found: true, kind: 'group', id: open.id, openAccountability: true });
    expect(await guest.call('previewInvite', { code: closed.inviteCode })).toMatchObject({ found: true, kind: 'group', id: closed.id, openAccountability: false });
    await turn(owner, closed.id, true);
    expect(await guest.call('previewInvite', { code: closed.inviteCode })).toMatchObject({ openAccountability: true });
    await turn(owner, closed.id, false);
    expect(await guest.call('previewInvite', { code: closed.inviteCode })).toMatchObject({ openAccountability: false });
    const church = await owner.call<{ inviteCode: string }>('createChurch', { name: 'Preview Church', city: 'Springfield', description: '', statementOfFaith: '' });
    expect(await guest.call('previewInvite', { code: church.inviteCode })).toMatchObject({ found: true, kind: 'church', openAccountability: false });
  });

  it('someone whose join screen did not show the notice is sent back to read it; having seen it, they join', async () => {
    const guest = await createUser({ name: 'Gus Guest' });
    const e = await expectFail(guest.call('joinByInvite', { code: open.inviteCode, toldOpenAccountability: false }), 'failed-precondition');
    expect(e.message).toContain('open accountability');
    expect(await exists(`groups/${open.id}/members/${guest.uid}`)).toBe(false);
    // A request that does not say whether the notice was shown is treated as not shown.
    expect((await expectFail(guest.call('joinByInvite', { code: open.inviteCode }), 'failed-precondition')).message).toContain('open accountability');
    expect(await exists(`groups/${open.id}/members/${guest.uid}`)).toBe(false);
    expect(await guest.call('joinByInvite', { code: open.inviteCode, toldOpenAccountability: true })).toMatchObject({ status: 'joined' });
    // A group that is off never asks for it.
    expect(await guest.call('joinByInvite', { code: closed.inviteCode, toldOpenAccountability: false })).toMatchObject({ status: 'joined' });
    // Joining twice is still not an error.
    expect(await guest.call('joinByInvite', { code: open.inviteCode, toldOpenAccountability: false })).toMatchObject({ status: 'joined' });
  });

  it('a request that is approved says so again in the notice of acceptance', async () => {
    await owner.call('updateGroup', { groupId: open.id, approveJoins: true });
    const asker = await createUser({ name: 'Asa Asker' });
    await expectFail(asker.call('joinByInvite', { code: open.inviteCode, toldOpenAccountability: false }), 'failed-precondition');
    expect(await exists(`groups/${open.id}/joinRequests/${asker.uid}`)).toBe(false);
    expect(await asker.call('joinByInvite', { code: open.inviteCode, toldOpenAccountability: true })).toMatchObject({ status: 'requested' });
    await owner.call('respondJoinRequest', { groupId: open.id, uid: asker.uid, accept: true });
    expect((await waitForNotification(asker.uid, 'join_accepted')).body).toBe(`You have been added to the group. ${NOTICE}`);
  });
});

describe('a group that is off is unchanged', () => {
  it('a group from before the setting existed (no field at all) behaves as off everywhere', async () => {
    const owner = await createUser({ name: 'Edna Early' });
    const m = await createUser({ name: 'Mo Member' });
    const g = await makeGroup(owner, [m]);
    await db.doc(`groups/${g.id}`).update({ openAccountability: FieldValue.delete(), openAccountabilitySince: FieldValue.delete() });
    expect(await m.call('previewInvite', { code: g.inviteCode })).toMatchObject({ found: true, openAccountability: false });
    // An invite opened by an older screen (which sends nothing about the notice) joins as it always did.
    const joiner = await createUser();
    expect(await joiner.call('joinByInvite', { code: g.inviteCode })).toEqual({ kind: 'group', id: g.id, status: 'joined' });
    const id = await createSession(m.uid, { passages: [ch('PSA', 100)], durationSec: 600, groupIds: [g.id] });
    await posted(id);
    await waitFor(async () => expect(await get(`groups/${g.id}/days/${today()}`)).toMatchObject({ activeCount: 1, memberCount: 3 }));
    await settle(m);
    expect(await memberDays(g.id)).toEqual([]);
    // The day the group can read holds counts and nothing that names anyone.
    expect(Object.keys((await get(`groups/${g.id}/days/${today()}`))!).sort()).toEqual(['activeCount', 'date', 'memberCount', 'prayerXp', 'xp']);
    // Other settings are changed without the switch appearing.
    await owner.call('updateGroup', { groupId: g.id, description: 'Still counts only.' });
    const doc = (await get(`groups/${g.id}`))!;
    expect(doc).not.toHaveProperty('openAccountability');
    expect(doc).not.toHaveProperty('openAccountabilitySince');
    expect(await memberDays(g.id)).toEqual([]);
    const accepted = await m.call('leaveGroup', { groupId: g.id });
    expect(accepted).toBeTruthy();
  });
});
