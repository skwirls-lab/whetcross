/**
 * Talking within a group: discussions (a question, with an optional passage), meetups (a time and place, replies,
 * a reminder), and a few words of one's own on an encouragement. The reminder job cannot be fired by the emulator,
 * so its body is imported and run here against the emulators, as in 13-scheduled.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '@app/shared';
import { Timestamp, createUser, db, docsOf, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, resetEmulators, waitFor, waitForNotification, type TestUser } from './helpers';
import { removeOldMeetups, sendMeetupReminders } from '../../functions/src/meetups';

beforeAll(resetEmulators);

const HOUR = 3600_000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const noticesOf = async (u: TestUser, type: string) => (await notifications(u.uid)).filter((n) => n.type === type);

describe('discussions', () => {
  let owner: TestUser, member: TestUser, friend: TestUser, outsider: TestUser;
  let gid: string;
  beforeAll(async () => {
    owner = await createUser({ name: 'Olive Owner' });
    member = await createUser({ name: 'Mary Member' });
    friend = await createUser({ name: 'Fred Friend' });
    outsider = await createUser({ name: 'Oscar Outsider' });
    gid = (await makeGroup(owner, [member])).id;
    await makeFriends(member, friend);
  });

  it('a member asks the group a question about a passage; it lands in the group feed marked as a discussion and the group is told', async () => {
    const { id } = await member.call<{ id: string }>('createPost', { kind: 'discussion', text: 'What does it mean to be born again?', ref: 'JHN.3.3', audience: { groupIds: [gid], churchIds: [], friends: true } });
    const post = await get(`posts/${id}`);
    // Asked of the group only, even though the request also named friends.
    expect(post).toMatchObject({ kind: 'discussion', text: 'What does it mean to be born again?', ref: 'JHN.3.3', groupIds: [gid], friends: false, authorUid: member.uid });
    const entry = await waitFor(() => get(`groups/${gid}/feed/${id}`));
    expect(entry).toMatchObject({ kind: 'discussion', postId: id });
    expect((await db.collection(`groups/${gid}/feed`).where('kind', '==', 'discussion').get()).docs.map((d) => d.id)).toEqual([id]);
    const n = await waitForNotification(owner.uid, 'group_discussion');
    expect(n).toMatchObject({ title: 'Mary Member asked about John 3:3', body: 'What does it mean to be born again?', link: `/post/${id}` });
    // The friend outside the group neither sees it nor hears about it; the asker is not told about their own question.
    expect(await exists(`users/${friend.uid}/feed/${id}`)).toBe(false);
    expect(await noticesOf(friend, 'group_discussion')).toEqual([]);
    expect(await noticesOf(member, 'group_discussion')).toEqual([]);
  });

  it('a question needs words and a group; a passage is optional', async () => {
    await expectFail(member.call('createPost', { kind: 'discussion', text: '  ', ref: 'JHN.3.3', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'invalid-argument');
    await expectFail(member.call('createPost', { kind: 'discussion', text: 'Anyone?', audience: { groupIds: [], churchIds: [], friends: true } }), 'invalid-argument');
    // A group the asker is not in is dropped, which leaves no group at all.
    await expectFail(outsider.call('createPost', { kind: 'discussion', text: 'Let me in?', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'invalid-argument');
    await expectFail(member.call('createPost', { kind: 'discussion', text: 'Bad ref', ref: 'NOPE.1.1', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'invalid-argument');
    const { id } = await owner.call<{ id: string }>('createPost', { kind: 'discussion', text: 'How is everyone finding Romans?', audience: { groupIds: [gid], churchIds: [], friends: false } });
    expect(await get(`posts/${id}`)).toMatchObject({ kind: 'discussion', ref: null });
    const n = await waitFor(async () => (await noticesOf(member, 'group_discussion')).find((x) => x.link === `/post/${id}`));
    expect(n.title).toBe('Olive Owner asked the group');
  });

  it('turning these off is respected for pushes while the in-app record is still written; an ordinary post still tells nobody by default', async () => {
    await db.doc(`users/${owner.uid}/private/settings`).set({ notifications: { groupTalk: false } }, { merge: true });
    const q = await member.call<{ id: string }>('createPost', { kind: 'discussion', text: 'One more question.', audience: { groupIds: [gid], churchIds: [], friends: false } });
    await waitFor(async () => (await noticesOf(owner, 'group_discussion')).find((x) => x.link === `/post/${q.id}`));
    const { id } = await member.call<{ id: string }>('createPost', { kind: 'text', text: 'Keep going, everyone.', audience: { groupIds: [gid], churchIds: [], friends: false } });
    const entry = await waitFor(() => get(`groups/${gid}/feed/${id}`));
    expect(entry.kind).toBe('text');
    expect((await notifications(owner.uid)).filter((n) => n.link === `/post/${id}`)).toEqual([]);
    expect((await db.collection(`groups/${gid}/feed`).where('kind', '==', 'discussion').get()).size).toBe(3);
  });
});

describe('meetups', () => {
  let owner: TestUser, leader: TestUser, member: TestUser, other: TestUser, outsider: TestUser;
  let gid: string;
  let mid: string;
  const meetup = () => get(`groups/${gid}/meetups/${mid}`);
  const rsvp = (u: TestUser) => get(`groups/${gid}/meetups/${mid}/rsvps/${u.uid}`);

  beforeAll(async () => {
    owner = await createUser({ name: 'Olive Owner' });
    leader = await createUser({ name: 'Leo Leader' });
    member = await createUser({ name: 'Mary Member' });
    other = await createUser({ name: 'Otto Other' });
    outsider = await createUser({ name: 'Oscar Outsider' });
    gid = (await makeGroup(owner, [leader, member, other])).id;
    await owner.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'leader' });
  });

  it('any member plans one: it is stored, the planner is going, the group feed says so and the others are told', async () => {
    const startsAt = inHours(30);
    mid = (await member.call<{ id: string }>('createMeetup', { groupId: gid, title: 'Thursday Bible study', kind: 'in_person', place: 'Mary’s place', note: 'Read John 3 first.', startsAt })).id;
    const m = await meetup();
    expect(m).toMatchObject({ title: 'Thursday Bible study', kind: 'in_person', place: 'Mary’s place', note: 'Read John 3 first.', createdBy: member.uid, createdByName: 'Mary Member', goingCount: 1, noCount: 0 });
    expect(m!.startsAt.toMillis()).toBe(new Date(startsAt).getTime());
    expect(m!.remindAt.toMillis()).toBe(new Date(startsAt).getTime() - LIMITS.meetupReminderMinutes * 60_000);
    expect(await rsvp(member)).toMatchObject({ status: 'going', displayName: 'Mary Member' });
    const events = (await db.collection('posts').where('groupIds', 'array-contains', gid).get()).docs.map((d) => d.data()).filter((p) => p.kind === 'group_event');
    expect(events.map((e) => e.text)).toContain('Mary Member planned a meetup: Thursday Bible study');
    for (const u of [owner, leader, other]) expect(await waitForNotification(u.uid, 'meetup')).toMatchObject({ body: 'Mary Member planned a meetup: Thursday Bible study. Can you make it?', link: `/groups/${gid}?tab=meetups` });
    expect(await noticesOf(member, 'meetup')).toEqual([]);
  });

  it('refuses outsiders, a time that has passed, one too far ahead, and bad input', async () => {
    const good = { groupId: gid, title: 'Prayer walk', kind: 'in_person', place: '', note: '', startsAt: inHours(5) };
    await expectFail(outsider.call('createMeetup', good), 'permission-denied');
    await expectFail(member.call('createMeetup', { ...good, startsAt: inHours(-2) }), 'invalid-argument');
    await expectFail(member.call('createMeetup', { ...good, startsAt: inHours(24 * 400) }), 'invalid-argument');
    await expectFail(member.call('createMeetup', { ...good, startsAt: 'next Thursday' }), 'invalid-argument');
    await expectFail(member.call('createMeetup', { ...good, title: 'x' }), 'invalid-argument');
    await expectFail(member.call('createMeetup', { ...good, kind: 'on_the_moon' }), 'invalid-argument');
    expect(await ids(`groups/${gid}/meetups`)).toEqual([mid]);
  });

  it('members reply and change their mind; counts are what the replies say; outsiders cannot reply', async () => {
    await owner.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' });
    await leader.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'no' });
    expect(await meetup()).toMatchObject({ goingCount: 2, noCount: 1 });
    // The same answer again changes nothing.
    await owner.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' });
    expect(await meetup()).toMatchObject({ goingCount: 2, noCount: 1 });
    await owner.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'no' });
    expect(await meetup()).toMatchObject({ goingCount: 1, noCount: 2 });
    await owner.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: null });
    expect(await meetup()).toMatchObject({ goingCount: 1, noCount: 1 });
    expect(await rsvp(owner)).toBeUndefined();
    await owner.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' });
    await expectFail(outsider.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' }), 'permission-denied');
    await expectFail(member.call('rsvpMeetup', { groupId: gid, meetupId: 'nope', status: 'going' }), 'not-found');
    await expectFail(member.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'maybe' }), 'invalid-argument');
    expect(await meetup()).toMatchObject({ goingCount: 2, noCount: 1 });
  });

  it('the planner or a leader changes it, another member cannot; moving the time tells everyone who has not said no', async () => {
    await expectFail(other.call('updateMeetup', { groupId: gid, meetupId: mid, title: 'Hijacked' }), 'permission-denied');
    await expectFail(outsider.call('updateMeetup', { groupId: gid, meetupId: mid, title: 'Hijacked' }), 'permission-denied');
    // A change of wording tells nobody.
    await member.call('updateMeetup', { groupId: gid, meetupId: mid, note: 'Read John 3 first. Bring a friend.' });
    expect(await meetup()).toMatchObject({ title: 'Thursday Bible study', note: 'Read John 3 first. Bring a friend.', place: 'Mary’s place' });
    expect(await noticesOf(owner, 'meetup_changed')).toEqual([]);
    const startsAt = inHours(50);
    await leader.call('updateMeetup', { groupId: gid, meetupId: mid, startsAt });
    const m = await meetup();
    expect(m!.startsAt.toMillis()).toBe(new Date(startsAt).getTime());
    expect(m!.remindAt.toMillis()).toBe(new Date(startsAt).getTime() - LIMITS.meetupReminderMinutes * 60_000);
    expect(m).toMatchObject({ goingCount: 2, noCount: 1 });
    for (const u of [owner, member, other]) expect(await waitForNotification(u.uid, 'meetup_changed')).toMatchObject({ title: 'Thursday Bible study', body: 'The time has changed.' });
    // The leader made the change and had said no: not told on either count.
    expect(await noticesOf(leader, 'meetup_changed')).toEqual([]);
    await expectFail(member.call('updateMeetup', { groupId: gid, meetupId: mid, startsAt: inHours(-1) }), 'invalid-argument');
    // Switching to "in the app" drops the place.
    await member.call('updateMeetup', { groupId: gid, meetupId: mid, kind: 'in_app' });
    expect(await meetup()).toMatchObject({ kind: 'in_app', place: '' });
  });

  it('the reminder goes once, shortly before the start, to everyone except those who cannot come', async () => {
    const start = (await meetup())!.startsAt.toMillis();
    // Too early: nothing.
    await sendMeetupReminders(new Date(start - 5 * HOUR));
    expect(await noticesOf(owner, 'meetup_reminder')).toEqual([]);
    expect((await meetup())!.remindAt).not.toBeNull();
    await sendMeetupReminders(new Date(start - 115 * 60_000));
    for (const u of [owner, member, other]) expect(await waitForNotification(u.uid, 'meetup_reminder')).toMatchObject({ title: 'Thursday Bible study', body: 'Starts in about 2 hours. Together in the app.', link: `/groups/${gid}?tab=meetups` });
    expect(await noticesOf(leader, 'meetup_reminder')).toEqual([]);
    expect((await meetup())!.remindAt).toBeNull();
    // A second run sends nothing more: the record is written once (same tag) and the meetup is no longer due.
    const before = (await db.doc(`users/${owner.uid}/notifications/meetup_${mid}`).get()).updateTime!.toMillis();
    await sendMeetupReminders(new Date(start - 100 * 60_000));
    expect((await db.doc(`users/${owner.uid}/notifications/meetup_${mid}`).get()).updateTime!.toMillis()).toBe(before);
  });

  it('one planned at short notice has no reminder', async () => {
    const soon = await owner.call<{ id: string }>('createMeetup', { groupId: gid, title: 'Coffee now', kind: 'in_person', place: 'Corner cafe', note: '', startsAt: inHours(1) });
    expect((await get(`groups/${gid}/meetups/${soon.id}`))!.remindAt).toBeNull();
    await owner.call('cancelMeetup', { groupId: gid, meetupId: soon.id });
  });

  it('someone who leaves the group takes their reply with them', async () => {
    await other.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' });
    expect(await meetup()).toMatchObject({ goingCount: 3, noCount: 1 });
    await other.call('leaveGroup', { groupId: gid });
    expect(await rsvp(other)).toBeUndefined();
    expect(await meetup()).toMatchObject({ goingCount: 2, noCount: 1 });
    await expectFail(other.call('rsvpMeetup', { groupId: gid, meetupId: mid, status: 'going' }), 'permission-denied');
  });

  it('cancelling is for the planner or a leader; it removes the meetup and its replies and tells those who were going', async () => {
    const extra = await createUser({ name: 'Extra Member' });
    await db.doc(`groups/${gid}/members/${extra.uid}`).set({ role: 'member', displayName: 'Extra Member', username: 'extra', photoURL: null, joinedAt: Timestamp.now() });
    await expectFail(outsider.call('cancelMeetup', { groupId: gid, meetupId: mid }), 'permission-denied');
    await expectFail(extra.call('cancelMeetup', { groupId: gid, meetupId: mid }), 'permission-denied');
    await leader.call('cancelMeetup', { groupId: gid, meetupId: mid });
    expect(await exists(`groups/${gid}/meetups/${mid}`)).toBe(false);
    expect(await ids(`groups/${gid}/meetups/${mid}/rsvps`)).toEqual([]);
    // The member who never answered hears too: they might have turned up.
    for (const u of [owner, member, extra]) expect(await waitFor(async () => (await noticesOf(u, 'meetup_cancelled')).find((n) => n.title === 'Thursday Bible study'))).toMatchObject({ body: 'This meetup was cancelled.' });
    // Its notice in the feed goes with it.
    expect((await db.collection('posts').where('meetupId', '==', mid).get()).size).toBe(0);
    expect((await noticesOf(leader, 'meetup_cancelled')).filter((n) => n.title === 'Thursday Bible study')).toEqual([]);
    await expectFail(member.call('cancelMeetup', { groupId: gid, meetupId: mid }), 'not-found');
  });

  it('a group can only have so many planned at once, and long-finished ones are cleared away', async () => {
    const g2 = (await makeGroup(owner, [member])).id;
    const col = db.collection(`groups/${g2}/meetups`);
    const row = (ms: number) => ({ title: 'Seeded', kind: 'in_person', place: '', note: '', startsAt: Timestamp.fromMillis(ms), createdBy: owner.uid, createdByName: 'Olive Owner', goingCount: 0, noCount: 0, remindAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    for (let i = 0; i < LIMITS.meetupsUpcomingMax; i++) await col.doc(`up${i}`).set(row(Date.now() + (i + 2) * HOUR));
    await expectFail(owner.call('createMeetup', { groupId: g2, title: 'One too many', kind: 'in_app', place: '', note: '', startsAt: inHours(3) }), 'failed-precondition');
    await col.doc('old').set(row(Date.now() - 40 * 86400_000));
    await col.doc('old').collection('rsvps').doc(owner.uid).set({ status: 'going', displayName: 'Olive Owner', photoURL: null, updatedAt: Timestamp.now() });
    await col.doc('recent').set(row(Date.now() - 2 * 86400_000));
    await removeOldMeetups();
    expect(await exists(`groups/${g2}/meetups/old`)).toBe(false);
    expect(await ids(`groups/${g2}/meetups/old/rsvps`)).toEqual([]);
    expect(await exists(`groups/${g2}/meetups/recent`)).toBe(true);
    expect(await exists(`groups/${g2}/meetups/up0`)).toBe(true);
    // Deleting the group takes its meetups with it.
    await owner.call('deleteGroup', { groupId: g2 });
    expect(await ids(`groups/${g2}/meetups`)).toEqual([]);
  });

  it('deleting an account keeps the meetups that person planned for the group, without their name, and drops their replies', async () => {
    const planner = await createUser({ name: 'Paula Planner' });
    const g3 = (await makeGroup(owner, [planner])).id;
    const { id } = await planner.call<{ id: string }>('createMeetup', { groupId: g3, title: 'Picnic', kind: 'in_person', place: 'The park', note: '', startsAt: inHours(72) });
    await owner.call('rsvpMeetup', { groupId: g3, meetupId: id, status: 'going' });
    const mine = await planner.call<{ meetups: { id: string; title: string }[] }>('exportMyData');
    expect(mine.meetups.map((m) => m.title)).toEqual(['Picnic']);
    await planner.call('deleteAccount', { confirm: 'DELETE' });
    await waitFor(async () => (await get(`groups/${g3}/meetups/${id}`))?.createdBy === '');
    expect(await get(`groups/${g3}/meetups/${id}`)).toMatchObject({ title: 'Picnic', createdBy: '', createdByName: 'A former member', goingCount: 1 });
    expect(await ids(`groups/${g3}/meetups/${id}/rsvps`)).toEqual([owner.uid]);
    expect(JSON.stringify(await docsOf(`groups/${g3}/meetups`))).not.toContain('Paula');
    expect((await db.collection('posts').where('meetupId', '==', id).get()).docs.map((d) => d.data().text)).toEqual(['A former member planned a meetup: Picnic']);
  });
});

describe('a note on an encouragement', () => {
  it('carries the sender\'s own words to the one person; without a note the usual line is sent', async () => {
    const a = await createUser({ name: 'Ann Sender' });
    const b = await createUser({ name: 'Bea Reader' });
    const c = await createUser({ name: 'Cy Third' });
    const g = await makeGroup(a, [b, c]);
    expect(await a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'cheering', note: '  Proud of you for sticking with Leviticus!  ' })).toEqual({ delivered: true });
    expect(await waitForNotification(b.uid, 'nudge')).toMatchObject({ title: 'Ann Sender is cheering you on', body: 'Proud of you for sticking with Leviticus!', link: `/groups/${g.id}` });
    expect(await noticesOf(c, 'nudge')).toEqual([]);
    await a.call('sendNudge', { groupId: g.id, uid: c.uid, kind: 'praying' });
    expect(await waitForNotification(c.uid, 'nudge')).toMatchObject({ title: 'Ann Sender is praying for you today', body: 'You are not walking alone.' });
    // Still one a day to each person, note or not.
    await expectFail(a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'praying', note: 'Again' }), 'resource-exhausted');
    await expectFail(b.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying', note: 'x'.repeat(LIMITS.nudgeNoteMax + 1) }), 'invalid-argument');
  });

  it('needs a verified email to add words; goes nowhere between people who have blocked each other', async () => {
    const a = await createUser({ name: 'Ann Sender' });
    const u = await createUser({ name: 'Una Unverified', verified: false });
    const b = await createUser({ name: 'Bea Reader' });
    const g = await makeGroup(a, [b]);
    await db.doc(`groups/${g.id}/members/${u.uid}`).set({ role: 'member', displayName: 'Una Unverified', username: 'una', photoURL: null, joinedAt: Timestamp.now() });
    await expectFail(u.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'cheering', note: 'Hello' }), 'failed-precondition');
    expect(await noticesOf(a, 'nudge')).toEqual([]);
    await b.call('blockUser', { uid: a.uid, block: true });
    expect(await a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'cheering', note: 'You cannot see this' })).toEqual({ delivered: false });
    expect(await noticesOf(b, 'nudge')).toEqual([]);
  });
});
