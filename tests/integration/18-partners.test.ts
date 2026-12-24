/**
 * News between accountability partners (functions/src/partners.ts): told when a partner reads, and one look in the
 * evening. Never more than the group agreed to see, never twice, and only in groups with open accountability on.
 * Also what an invitation says to someone who is not signed in.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { callFunction, ch, createSession, createUser, daysAgo, db, deleteSession, exists, expectFail, get, makeGroup, notifications, resetEmulators, sleep, today, waitFor, type TestUser } from './helpers';
import { namesOf, sendEveningLook } from '../../functions/src/partners';

beforeAll(resetEmulators);

const PSALM = ch('PSA', 23);
const newsOf = (reader: TestUser, to: TestUser) => get(`users/${to.uid}/notifications/read_${reader.uid}`);
const told = (reader: TestUser, to: TestUser) => waitFor(() => newsOf(reader, to));
const dayIsIn = (gid: string, u: TestUser, date = today()) => waitFor(() => exists(`groups/${gid}/memberDays/${u.uid}_${date}`));
const pref = (u: TestUser, partners: boolean) => db.doc(`users/${u.uid}/private/settings`).set({ notifications: { partners } }, { merge: true });
const people = (...names: string[]) => Promise.all(names.map((name) => createUser({ name })));
const openGroup = async (owner: TestUser, members: TestUser[]) => (await makeGroup(owner, members, { openAccountability: true })).id;
/** Long enough for a trigger that should do nothing to have done it, given that its member day is already written. */
const settle = () => sleep(700);

describe('when a partner reads', () => {
  it('names the passage when that reading was shared with the group; once a day; the reader is not told', async () => {
    const [ruth, sam] = (await people('Ruth Reader', 'Sam Partner')) as [TestUser, TestUser];
    const gid = await openGroup(ruth, [sam]);
    const id = await createSession(ruth.uid, { passages: [PSALM], durationSec: 720, groupIds: [gid] });
    expect(await told(ruth, sam)).toMatchObject({ type: 'partner_read', title: 'Ruth Reader read Ps 23', body: '12 min · 1 chapter', link: `/groups/${gid}?tab=progress`, read: false });
    expect((await notifications(ruth.uid)).filter((n) => n.type === 'partner_read')).toEqual([]);

    // More reading the same day, or an edit, is not news again.
    const first = (await db.doc(`users/${sam.uid}/notifications/read_${ruth.uid}`).get()).updateTime!.toMillis();
    await createSession(ruth.uid, { passages: [ch('PSA', 24)], durationSec: 300, groupIds: [gid] });
    await waitFor(async () => (await get(`groups/${gid}/memberDays/${ruth.uid}_${today()}`))?.sessions === 2);
    await settle();
    expect((await db.doc(`users/${sam.uid}/notifications/read_${ruth.uid}`).get()).updateTime!.toMillis()).toBe(first);
    expect(id).toBeTruthy();
  });

  it('a private reading, or one shared without its passage, is told without saying what was read', async () => {
    const [a, b, c] = (await people('Ann Private', 'Bo Hidden', 'Cy Partner')) as [TestUser, TestUser, TestUser];
    await openGroup(a, [b, c]);
    const other = (await makeGroup(a, [c])).id;
    // Shared with another group, but not with this one.
    await createSession(a.uid, { passages: [PSALM], durationSec: 600, title: 'My secret study', groupIds: [other] });
    await createSession(b.uid, { passages: [PSALM], durationSec: null, share: { duration: true, passages: false, takeaway: true }, groupIds: [] });
    expect(await told(a, c)).toMatchObject({ title: 'Ann Private has been in the Word today', body: '10 min · 1 chapter' });
    expect(await told(b, c)).toMatchObject({ title: 'Bo Hidden has been in the Word today', body: '1 chapter' });
    expect(JSON.stringify([await newsOf(a, c), await newsOf(b, c)])).not.toMatch(/Ps|Psalm|PSA|secret/);
  });

  it('is not sent for an earlier day, in a group that is off, in a larger group, to someone who turned it off, or across a block', async () => {
    const [late, reader, off, blocked] = (await people('Lee Late', 'Rae Reader', 'Olu Off', 'Bea Blocked')) as [TestUser, TestUser, TestUser, TestUser];
    const gid = await openGroup(reader, [late, off, blocked]);
    // Yesterday's reading, logged today, for a group that was open yesterday.
    await db.doc(`groups/${gid}`).update({ openAccountabilitySince: daysAgo(5) });
    for (const u of [late, reader]) await db.doc(`groups/${gid}/members/${u.uid}`).update({ joinedAt: new Date(Date.now() - 6 * 86400_000) });
    await createSession(late.uid, { passages: [PSALM], durationSec: 600, localDate: daysAgo(1) });
    await dayIsIn(gid, late, daysAgo(1));

    await pref(off, false);
    await reader.call('blockUser', { uid: blocked.uid, block: true });
    await createSession(reader.uid, { passages: [PSALM], durationSec: 600 });
    // The one who should hear does; by then the others would have too.
    expect(await told(reader, late)).toMatchObject({ type: 'partner_read' });
    await settle();
    expect(await newsOf(late, reader)).toBeUndefined();
    expect(await newsOf(reader, off)).toBeUndefined();
    expect(await newsOf(reader, blocked)).toBeUndefined();

    const [q, r] = (await people('Quinn Quiet', 'Rex Rest')) as [TestUser, TestUser];
    const closed = (await makeGroup(q, [r])).id;
    await createSession(q.uid, { passages: [PSALM], durationSec: 600, groupIds: [closed] });
    await waitFor(async () => (await get(`groups/${closed}/days/${today()}`))?.activeCount === 1);
    await settle();
    expect(await newsOf(q, r)).toBeUndefined();

    const many = await people('M1 One', 'M2 Two', 'M3 Three', 'M4 Four', 'M5 Five', 'M6 Six', 'M7 Seven');
    const big = await openGroup(many[0]!, many.slice(1));
    await createSession(many[0]!.uid, { passages: [PSALM], durationSec: 600, groupIds: [big] });
    await dayIsIn(big, many[0]!);
    await settle();
    for (const m of many.slice(1)) expect(await newsOf(many[0]!, m)).toBeUndefined();
  });

  it('partners in two groups hear once, with the passage if either group was given it; an undone entry takes the news back', async () => {
    const [a, b] = (await people('Ada Twice', 'Ben Both')) as [TestUser, TestUser];
    const g1 = await openGroup(a, [b]);
    await openGroup(a, [b]);
    const id = await createSession(a.uid, { passages: [PSALM], durationSec: 600, groupIds: [g1] });
    expect(await told(a, b)).toMatchObject({ title: 'Ada Twice read Ps 23', link: `/groups/${g1}?tab=progress` });
    expect((await notifications(b.uid)).filter((n) => n.type === 'partner_read')).toHaveLength(1);
    await deleteSession(id);
    await waitFor(async () => !(await newsOf(a, b)));
  });
});

describe('the evening look', () => {
  const evening = () => new Date(`${today()}T19:30:00Z`);
  const look = (u: TestUser) => get(`users/${u.uid}/notifications/evening`);
  let read1: TestUser, read2: TestUser, not1: TestUser, not2: TestUser, loner: TestUser, muted: TestUser, closedMate: TestUser;
  let gid: string;

  beforeAll(async () => {
    [read1, read2, not1, not2, loner, muted, closedMate] = (await people('Abe Read', 'Bev Read', 'Cal Not', 'Dee Not', 'Lou Loner', 'Mo Muted', 'Nell Closed')) as [TestUser, TestUser, TestUser, TestUser, TestUser, TestUser, TestUser];
    gid = await openGroup(read1, [read2, not1, not2, muted]);
    await makeGroup(read1, [closedMate]);
    await openGroup(loner, []);
    await pref(muted, false);
    for (const u of [read1, read2]) await createSession(u.uid, { passages: [PSALM], durationSec: 600 });
    for (const u of [read1, read2]) await dayIsIn(gid, u);
    for (const u of [read1, read2, not1, not2, loner, closedMate]) await waitFor(() => exists(`reminders/${u.uid}`));
  });

  it('comes at half past seven by the person’s own clock and not before', async () => {
    await sendEveningLook(new Date(`${today()}T19:14:00Z`));
    for (const u of [read1, not1]) expect(await look(u)).toBeUndefined();
    await db.doc(`users/${not2.uid}/private/settings`).set({ timeZone: 'America/Chicago' }, { merge: true });
    await waitFor(async () => (await get(`reminders/${not2.uid}`))?.timeZone === 'America/Chicago');
    await sendEveningLook(evening());
    expect(await look(not2)).toBeUndefined();
  });

  it('tells someone who has not read who has, and someone who has read who has not', async () => {
    expect(await look(not1)).toMatchObject({ type: 'partner_evening', title: 'Abe Read and Bev Read have been in the Word today', body: 'There is still time to join them.', link: '/read', read: false });
    expect(await look(read1)).toMatchObject({ type: 'partner_evening', title: 'Cal Not, Dee Not and 1 other have not logged anything yet today', body: 'A word from you might help.', link: '/' });
    // Nobody to speak of, switched off, or only in a group that shows counts: nothing.
    for (const u of [loner, muted, closedMate]) expect(await look(u)).toBeUndefined();
  });

  it('is sent once however often the job runs, and says nothing once everyone has read', async () => {
    const at = async (u: TestUser) => (await db.doc(`users/${u.uid}/notifications/evening`).get()).updateTime!.toMillis();
    const before = await at(read1);
    await sendEveningLook(evening());
    expect(await at(read1)).toBe(before);

    const [x, y] = (await people('Xan Done', 'Yas Done')) as [TestUser, TestUser];
    const both = await openGroup(x, [y]);
    for (const u of [x, y]) await createSession(u.uid, { passages: [PSALM], durationSec: 600 });
    for (const u of [x, y]) await dayIsIn(both, u);
    for (const u of [x, y]) await waitFor(() => exists(`reminders/${u.uid}`));
    await sendEveningLook(evening());
    for (const u of [x, y]) expect(await look(u)).toBeUndefined();
  });

  it('keeps long lists of names short', () => {
    expect(namesOf(['Ruth'])).toBe('Ruth');
    expect(namesOf(['Ruth', 'Sam'])).toBe('Ruth and Sam');
    expect(namesOf(['Ruth', 'Sam', 'Lee'])).toBe('Ruth, Sam and 1 other');
    expect(namesOf(['Ruth', 'Sam', 'Lee', 'Mo', 'Jo'])).toBe('Ruth, Sam and 3 others');
  });
});

describe('an invitation opened by someone who is not signed in', () => {
  const ask = (code: string) => callFunction('api', { action: 'previewInvite', data: { code } });

  it('says whose group it is and whether it uses open accountability, and nothing about who is in it', async () => {
    const [owner, member] = (await people('Olive Owner', 'Mary Member')) as [TestUser, TestUser];
    const g = await makeGroup(owner, [member], { name: 'Tuesday Group', description: 'Reading John.', openAccountability: true });
    const seen = await ask(g.inviteCode);
    expect(seen).toEqual({ found: true, leader: 'Olive Owner', kind: 'group', id: g.id, name: 'Tuesday Group', description: 'Reading John.', emoji: '📖', color: 'amber', memberCount: 2, openAccountability: true, church: null });
    expect(await ask('zzzzzzzzzz')).toEqual({ found: false });
    const church = await owner.call<{ inviteCode: string }>('createChurch', { name: 'Grace Church', city: 'Springfield', description: '', statementOfFaith: '' });
    expect(await ask(church.inviteCode)).toMatchObject({ found: true, kind: 'church', name: 'Grace Church', leader: null });
  });

  it('is the only thing that can be asked without signing in', async () => {
    const owner = await createUser();
    const g = await makeGroup(owner);
    await expectFail(callFunction('api', { action: 'joinByInvite', data: { code: g.inviteCode, toldOpenAccountability: true } }), 'unauthenticated');
    for (const action of ['findUser', 'exportMyData', 'testPush', 'createPost']) await expectFail(callFunction('api', { action, data: {} }), 'unauthenticated');
    await expectFail(callFunction('api', { action: 'previewInvite', data: {} }), 'invalid-argument');
    // Counted by a fingerprint of the address, never the address.
    const counters = (await db.collection('rateLimits').get()).docs.map((d) => d.id).filter((i) => i.includes('previewInvite'));
    expect(counters.length).toBeGreaterThan(0);
    for (const c of counters.filter((i) => i.startsWith('ip_'))) expect(c).toMatch(/^ip_[0-9a-f]{16}_previewInvite_\d+$/);
  });
});
