/** §9A: prayer requests — audiences and their indexes, anonymity, "I prayed", answered, deletion, and lost access. */
import { beforeAll, describe, expect, it } from 'vitest';
import { XP } from '@app/shared';
import { createUser, db, docsOf, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, resetEmulators, today, waitFor, waitForNotification, type TestUser } from './helpers';

let author: TestUser; // owns the group
let mate: TestUser; // group member
let third: TestUser; // group member
let friend: TestUser; // author's friend, outside the group
let stranger: TestUser;
let gid: string;
let code: string;

const aud = (over: { groupIds?: string[]; churchIds?: string[]; friends?: boolean } = {}) => ({ groupIds: [], churchIds: [], friends: false, ...over });
const ask = async (u: TestUser, text: string, audience: ReturnType<typeof aud>, anonymous = false) => (await u.call<{ id: string }>('createPrayer', { text, audience, anonymous })).id;
const list = (u: TestUser) => ids(`users/${u.uid}/prayerFeed`);
const req = (id: string) => get(`prayerRequests/${id}`);

beforeAll(async () => {
  await resetEmulators();
  [author, mate, third, friend, stranger] = await Promise.all([createUser({ name: 'Hannah Author' }), createUser({ name: 'Mate' }), createUser({ name: 'Third' }), createUser({ name: 'Friend' }), createUser()]);
  const g = await makeGroup(author, [mate, third]);
  gid = g.id;
  code = g.inviteCode;
  await makeFriends(author, friend);
});

describe('creating a request', () => {
  let named: string;
  let anon: string;

  it('named: the card, the private author record, and an index entry for everyone in the audience', async () => {
    const unverified = await createUser({ verified: false });
    await expectFail(ask(unverified, 'Please pray', aud({ friends: true })), 'failed-precondition');
    await expectFail(ask(author, '   ', aud({ groupIds: [gid] })), 'invalid-argument');

    named = await ask(author, 'Pray for my interview on Friday.', aud({ groupIds: [gid, 'not-my-group'], friends: true }));
    const card = (await req(named))!;
    expect(card).toMatchObject({ authorUid: author.uid, authorName: 'Hannah Author', authorPhoto: null, anonymous: false, text: 'Pray for my interview on Friday.', status: 'active', answeredNote: '', prayedCount: 0, commentCount: 0, groupIds: [gid], churchIds: [], friends: true });
    expect(card.createdAt.toMillis()).toBe(card.lastActivityAt.toMillis());
    expect(await get(`prayerRequests/${named}/private/author`)).toEqual({ uid: author.uid });

    expect(await get(`users/${author.uid}/prayerFeed/${named}`)).toMatchObject({ requestId: named, status: 'active', mine: true, groupIds: [gid], friends: true });
    for (const u of [mate, third, friend]) expect(await get(`users/${u.uid}/prayerFeed/${named}`)).toMatchObject({ requestId: named, status: 'active', mine: false });
    expect(await get(`groups/${gid}/prayers/${named}`)).toMatchObject({ requestId: named, status: 'active' });
    expect(await list(stranger)).toEqual([]);

    // Group members are told; friends see it in their list without a notification.
    for (const u of [mate, third]) expect(await waitForNotification(u.uid, 'prayer_request')).toMatchObject({ id: `pr_${named}`, title: 'Hannah Author asked for prayer', body: 'Pray for my interview on Friday.', link: `/prayer/${named}` });
    expect((await notifications(friend.uid)).filter((n) => n.type === 'prayer_request')).toEqual([]);
    expect((await notifications(author.uid)).filter((n) => n.type === 'prayer_request')).toEqual([]);
  });

  it('private: only the author has it', async () => {
    const id = await ask(author, 'Just between me and God.', aud());
    expect(await req(id)).toMatchObject({ groupIds: [], friends: false });
    expect(await list(author)).toContain(id);
    for (const u of [mate, third, friend]) expect(await list(u)).not.toContain(id);
    expect(await ids(`groups/${gid}/prayers`)).not.toContain(id);
    await expectFail(mate.call('prayFor', { id }), 'permission-denied');
  });

  it('anonymous: the card names nobody, the author is stored privately, and it goes to groups only', async () => {
    await expectFail(ask(mate, 'Anonymous to friends', aud({ friends: true }), true), 'invalid-argument');
    await expectFail(ask(mate, 'Anonymous to nobody', aud(), true), 'invalid-argument');
    await expectFail(ask(stranger, 'Anonymous to a group I am not in', aud({ groupIds: [gid] }), true), 'invalid-argument');

    await makeFriends(mate, stranger);
    anon = await ask(mate, 'I am struggling and need prayer.', aud({ groupIds: [gid], friends: true }), true);
    const card = (await req(anon))!;
    expect(card).toMatchObject({ authorUid: null, authorName: 'Someone in this group', authorPhoto: null, anonymous: true, groupIds: [gid], friends: false, churchIds: [] });
    expect(JSON.stringify(card)).not.toContain(mate.uid);
    expect(JSON.stringify(card)).not.toContain('Mate');
    expect(await get(`prayerRequests/${anon}/private/author`)).toEqual({ uid: mate.uid });

    // The lists other people read from say nothing about who asked.
    for (const path of [`users/${author.uid}/prayerFeed/${anon}`, `users/${third.uid}/prayerFeed/${anon}`, `groups/${gid}/prayers/${anon}`]) {
      const entry = await get(path);
      expect(entry).toMatchObject({ requestId: anon, status: 'active' });
      expect(JSON.stringify(entry)).not.toContain(mate.uid);
    }
    expect(await get(`users/${mate.uid}/prayerFeed/${anon}`)).toMatchObject({ mine: true });
    // The "friends" part of the audience was dropped, so the author's friend does not get it.
    expect(await list(stranger)).not.toContain(anon);
    for (const u of [third, author]) {
      const n = (await notifications(u.uid)).find((x) => x.id === `pr_${anon}`);
      expect(n).toMatchObject({ type: 'prayer_request', title: 'Someone in your group asked for prayer' });
      expect(JSON.stringify(n)).not.toContain('Mate');
      expect(JSON.stringify(n)).not.toContain(mate.uid);
    }
  });

  it('only leaders and admins can ask who posted an anonymous request', async () => {
    await expectFail(third.call('revealPrayerAuthor', { id: anon, groupId: gid }), 'permission-denied');
    await expectFail(stranger.call('revealPrayerAuthor', { id: anon, groupId: gid }), 'permission-denied');
    expect(await author.call('revealPrayerAuthor', { id: anon, groupId: gid })).toEqual({ uid: mate.uid, displayName: 'Mate', username: mate.username });
  });

  it('"I prayed": once per person per day, counted, optionally anonymous, with group credit', async () => {
    await expectFail(stranger.call('prayFor', { id: named }), 'permission-denied');
    await expectFail(mate.call('prayFor', { id: 'no-such-request' }), 'not-found');

    expect(await mate.call('prayFor', { id: named })).toEqual({ already: false, prayedCount: 1 });
    expect(await req(named)).toMatchObject({ prayedCount: 1 });
    expect(await mate.call('prayFor', { id: named })).toEqual({ already: true });
    expect(await mate.call('prayFor', { id: named, anonymous: true })).toEqual({ already: true });
    expect(await req(named)).toMatchObject({ prayedCount: 1 });
    expect(await get(`users/${mate.uid}/prayedLog/${named}`)).toMatchObject({ date: today() });

    expect(await friend.call('prayFor', { id: named, anonymous: true })).toEqual({ already: false, prayedCount: 2 });
    expect(await third.call('prayFor', { id: named })).toEqual({ already: false, prayedCount: 3 });
    const marks = await docsOf(`prayerRequests/${named}/prayed`);
    expect(marks).toHaveLength(3);
    expect(marks.map((m) => m.uid).sort((x, y) => String(x).localeCompare(String(y)))).toEqual([mate.uid, third.uid, null].sort((x, y) => String(x).localeCompare(String(y))));
    expect(marks.find((m) => m.uid === mate.uid)).toMatchObject({ name: 'Mate', date: today() });
    // The anonymous marker cannot be traced: no uid, no name, and an id that is not the person's uid.
    const hidden = marks.find((m) => m.uid === null)!;
    expect(hidden).toMatchObject({ name: null, photoURL: null });
    expect(JSON.stringify(hidden)).not.toContain(friend.uid);

    // The author hears about it once (a replaced notification), with the running count.
    await waitFor(async () => expect((await notifications(author.uid)).filter((n) => n.type === 'prayed')).toEqual([expect.objectContaining({ id: `prayed_${named}`, body: 'Your request has been prayed for 3 times.' })]));

    // Group credit: a flat 10 XP for the day however many prayed, and a running total of prayers.
    await waitFor(async () => expect(await get(`groups/${gid}`)).toMatchObject({ xp: XP.prayerDay, totals: { prayers: 2 } }));
    expect(await get(`groups/${gid}/days/${today()}`)).toMatchObject({ date: today(), prayerXp: XP.prayerDay });
    expect(await exists(`groups/${gid}/internal/prayer_${today()}`)).toBe(true);

    // Praying for your own request counts the tap but earns the group nothing.
    expect(await author.call('prayFor', { id: named })).toEqual({ already: false, prayedCount: 4 });
    expect(await get(`groups/${gid}`)).toMatchObject({ xp: XP.prayerDay, totals: { prayers: 2 } });

    // For an anonymous request the author is still found and told.
    await third.call('prayFor', { id: anon });
    expect(await waitForNotification(mate.uid, 'prayed')).toMatchObject({ id: `prayed_${anon}`, body: 'Your request was prayed for.' });
    await waitFor(async () => expect(await get(`groups/${gid}`)).toMatchObject({ xp: XP.prayerDay, totals: { prayers: 3 } }));
  });

  it('comments are counted and reach the author, including an anonymous one', async () => {
    await db.doc(`prayerRequests/${anon}/comments/c1`).set({ authorUid: third.uid, authorName: 'Third', authorPhoto: null, text: 'Praying for you right now.', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await req(anon)).toMatchObject({ commentCount: 1 }));
    expect(await waitForNotification(mate.uid, 'comment')).toMatchObject({ id: `c_${anon}`, title: 'Third commented', link: `/prayer/${anon}` });
    await expectFail(third.call('removeComment', { path: `prayerRequests/${anon}/comments/c1` }), 'permission-denied');
    await author.call('removeComment', { path: `prayerRequests/${anon}/comments/c1` });
    await waitFor(async () => expect(await req(anon)).toMatchObject({ commentCount: 0 }));
  });

  it('only the author edits; narrowing the audience removes the entries of those left out', async () => {
    await expectFail(mate.call('updatePrayer', { id: named, text: 'Hijacked' }), 'permission-denied');
    await expectFail(author.call('updatePrayer', { id: anon, text: 'Not mine' }), 'permission-denied');
    await author.call('updatePrayer', { id: named, text: 'Pray for my interview, now on Monday.' });
    expect(await req(named)).toMatchObject({ text: 'Pray for my interview, now on Monday.', groupIds: [gid], friends: true });

    await author.call('updatePrayer', { id: named, audience: aud({ groupIds: [gid] }) });
    expect(await req(named)).toMatchObject({ groupIds: [gid], friends: false });
    expect(await list(friend)).not.toContain(named);
    expect(await list(mate)).toContain(named);
    await expectFail(friend.call('prayFor', { id: named }), 'permission-denied');
    await author.call('updatePrayer', { id: named, audience: aud({ groupIds: [gid], friends: true }) });
    expect(await list(friend)).toContain(named);
    // An anonymous request cannot be widened beyond groups.
    await expectFail(mate.call('updatePrayer', { id: anon, audience: aud({ friends: true }) }), 'invalid-argument');
  });

  it('answered: status, note, a celebration post to the same audience, and word to those who prayed', async () => {
    await expectFail(mate.call('markPrayerAnswered', { id: named, note: 'Not mine to answer' }), 'permission-denied');
    await author.call('markPrayerAnswered', { id: named, note: 'I got the job!' });
    expect(await req(named)).toMatchObject({ status: 'answered', answeredNote: 'I got the job!' });
    for (const path of [`users/${author.uid}/prayerFeed/${named}`, `users/${mate.uid}/prayerFeed/${named}`, `users/${friend.uid}/prayerFeed/${named}`, `groups/${gid}/prayers/${named}`]) expect(await get(path)).toMatchObject({ status: 'answered' });

    expect(await get(`posts/pa_${named}`)).toMatchObject({ authorUid: author.uid, kind: 'prayer_answered', text: 'I got the job!', prayerId: named, groupIds: [gid], friends: true });
    await waitFor(async () => (await ids(`users/${mate.uid}/feed`)).includes(`pa_${named}`) && (await ids(`users/${friend.uid}/feed`)).includes(`pa_${named}`) && (await ids(`groups/${gid}/feed`)).includes(`pa_${named}`));
    expect(await ids(`users/${stranger.uid}/feed`)).not.toContain(`pa_${named}`);

    // Those who prayed by name are told; the one who prayed anonymously left no way to reach them.
    for (const u of [mate, third]) expect(await waitForNotification(u.uid, 'prayer_answered')).toMatchObject({ id: `pa_${named}`, body: 'I got the job!' });
    expect((await notifications(friend.uid)).filter((n) => n.type === 'prayer_answered')).toEqual([]);
    expect((await notifications(author.uid)).filter((n) => n.type === 'prayer_answered')).toEqual([]);

    // Declining the celebration, and anonymous requests, make no post.
    const quiet = await ask(author, 'A quieter one.', aud({ groupIds: [gid] }));
    await author.call('markPrayerAnswered', { id: quiet, celebrate: false });
    expect(await req(quiet)).toMatchObject({ status: 'answered', answeredNote: '' });
    expect(await exists(`posts/pa_${quiet}`)).toBe(false);
    await mate.call('markPrayerAnswered', { id: anon, note: 'Thank you all.' });
    expect(await req(anon)).toMatchObject({ status: 'answered', authorUid: null });
    expect(await exists(`posts/pa_${anon}`)).toBe(false);
    expect((await db.collection('posts').where('authorUid', '==', mate.uid).get()).size).toBe(0);
  });

  it('delete: the author, or a leader for their group; nothing is left in any list', async () => {
    await expectFail(third.call('deletePrayer', { id: named }), 'permission-denied');
    await expectFail(third.call('deletePrayer', { id: named, groupId: gid }), 'permission-denied');
    await expectFail(stranger.call('deletePrayer', { id: named, groupId: gid }), 'permission-denied');
    await author.call('deletePrayer', { id: named });
    expect(await exists(`prayerRequests/${named}`)).toBe(false);
    for (const sub of ['private', 'prayed', 'comments']) expect(await ids(`prayerRequests/${named}/${sub}`)).toEqual([]);
    for (const u of [author, mate, third, friend]) expect(await list(u)).not.toContain(named);
    expect(await ids(`groups/${gid}/prayers`)).not.toContain(named);

    // A leader removes a member's request from the group. It was shared nowhere else, so it is deleted.
    const other = await ask(third, 'Shared with the group only.', aud({ groupIds: [gid] }));
    await author.call('deletePrayer', { id: other, groupId: gid });
    expect(await exists(`prayerRequests/${other}`)).toBe(false);
    for (const u of [author, mate, third]) expect(await list(u)).not.toContain(other);

    // One also shared with friends survives for them, but leaves the group.
    await makeFriends(third, stranger);
    const wide = await ask(third, 'Shared with the group and friends.', aud({ groupIds: [gid], friends: true }));
    expect(await list(stranger)).toContain(wide);
    await author.call('deletePrayer', { id: wide, groupId: gid });
    expect(await req(wide)).toMatchObject({ groupIds: [], friends: true });
    expect(await ids(`groups/${gid}/prayers`)).not.toContain(wide);
    expect(await list(mate)).not.toContain(wide);
    expect(await list(stranger)).toContain(wide);
    expect(await list(third)).toContain(wide);
  });
});

describe('membership and the prayer list', () => {
  it('a new member receives the group\'s active requests', async () => {
    const active = await ask(author, 'An open request.', aud({ groupIds: [gid] }));
    const done = await ask(author, 'An answered request.', aud({ groupIds: [gid] }));
    await author.call('markPrayerAnswered', { id: done, celebrate: false });
    const late = await createUser();
    await late.call('joinByInvite', { code });
    expect(await get(`users/${late.uid}/prayerFeed/${active}`)).toMatchObject({ requestId: active, status: 'active', mine: false });
    expect(await list(late)).not.toContain(done);
    expect(await late.call('prayFor', { id: active })).toMatchObject({ already: false });
    await late.call('leaveGroup', { groupId: gid });
  });

  it('leaving a group removes access in both directions', async () => {
    const [a, b, c] = await Promise.all([createUser({ name: 'Stays' }), createUser({ name: 'Leaves' }), createUser()]);
    const g = await makeGroup(a, [b, c]);
    const g2 = await makeGroup(b, [c]);
    await makeFriends(a, c);
    const fromA = await ask(a, 'From the one who stays, to the group.', aud({ groupIds: [g.id] }));
    const fromAWide = await ask(a, 'From the one who stays, to the group and friends.', aud({ groupIds: [g.id], friends: true }));
    const fromB = await ask(b, 'From the one who leaves, to the group.', aud({ groupIds: [g.id] }));
    const fromBTwo = await ask(b, 'From the one who leaves, to two groups.', aud({ groupIds: [g.id, g2.id] }));
    const fromBAnon = await ask(b, 'Anonymous, from the one who leaves.', aud({ groupIds: [g.id] }), true);
    expect(await list(b)).toEqual([fromA, fromAWide, fromB, fromBTwo, fromBAnon].sort());
    expect(await b.call('prayFor', { id: fromA })).toMatchObject({ already: false });

    await b.call('leaveGroup', { groupId: g.id });

    // The one who left no longer has the group's requests and cannot pray for them through the callable.
    // (They are not a friend of the author, so the "and friends" request goes too.)
    expect(await list(b)).toEqual([fromB, fromBTwo].sort());
    await expectFail(b.call('prayFor', { id: fromA }), 'permission-denied');
    await expectFail(b.call('prayFor', { id: fromAWide }), 'permission-denied');
    // Their own requests are withdrawn from that group, and an anonymous one (which had no other audience) is gone.
    expect(await req(fromB)).toMatchObject({ groupIds: [], friends: false });
    expect(await req(fromBTwo)).toMatchObject({ groupIds: [g2.id] });
    expect(await exists(`prayerRequests/${fromBAnon}`)).toBe(false);
    expect(await ids(`groups/${g.id}/prayers`)).toEqual([fromA, fromAWide].sort());
    expect(await list(a)).toEqual([fromA, fromAWide].sort());
    // c is still in the second group with them, and a friend of the one who stayed.
    expect(await list(c)).toEqual([fromA, fromAWide, fromBTwo].sort());
    await expectFail(a.call('prayFor', { id: fromB }), 'permission-denied');
    expect(await c.call('prayFor', { id: fromBTwo })).toMatchObject({ already: false });

    // c leaves too, but stays a friend of a: the friends-shared request remains theirs to see.
    await c.call('leaveGroup', { groupId: g.id });
    expect(await list(c)).toEqual([fromAWide, fromBTwo].sort());
    expect(await c.call('prayFor', { id: fromAWide })).toMatchObject({ already: false });
    await expectFail(c.call('prayFor', { id: fromA }), 'permission-denied');
  });

  it('deleting a group withdraws its requests from everyone', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const g = await makeGroup(a, [b]);
    const plain = await ask(b, 'To the group.', aud({ groupIds: [g.id] }));
    const anonymous = await ask(b, 'Anonymously to the group.', aud({ groupIds: [g.id] }), true);
    await a.call('deleteGroup', { groupId: g.id });
    expect(await list(a)).toEqual([]);
    expect(await list(b)).toEqual([plain]);
    expect(await req(plain)).toMatchObject({ groupIds: [] });
    expect(await exists(`prayerRequests/${anonymous}`)).toBe(false);
    expect(await ids(`groups/${g.id}/prayers`)).toEqual([]);
  });

  it('a request shared with a church appears on the church list, and leaves it when the author leaves', async () => {
    const [pastor, m] = await Promise.all([createUser(), createUser()]);
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Hope Church' });
    await m.call('joinByInvite', { code: church.inviteCode });
    const id = await ask(m, 'For our church family.', aud({ churchIds: [church.id, 'not-my-church'] }));
    expect(await req(id)).toMatchObject({ churchIds: [church.id] });
    expect(await get(`churches/${church.id}/prayers/${id}`)).toMatchObject({ requestId: id, status: 'active' });
    expect(await pastor.call('prayFor', { id })).toMatchObject({ already: false, prayedCount: 1 });
    await m.call('leaveChurch', { churchId: church.id });
    expect(await req(id)).toMatchObject({ churchIds: [] });
    expect(await ids(`churches/${church.id}/prayers`)).toEqual([]);
    await expectFail(pastor.call('prayFor', { id }), 'permission-denied');
  });
});
