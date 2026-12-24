/**
 * Every kind of words one member can put in front of another can be reported, and the report keeps what was said:
 * meetups (with the notice they leave in the feed), the note on an encouragement, and anything changed or deleted
 * after it was reported. Also the ceiling on what one person's entries for a day can cost.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { LIMITS } from '@app/shared';
import { ch, createAdmin, createUser, daysAgo, db, docsOf, exists, expectFail, get, ids, makeGroup, notifications, resetEmulators, sessionInput, Timestamp, today, waitFor, type TestUser } from './helpers';
import { dailyMaintenance } from '../../functions/src/scheduled';

let admin: TestUser, leader: TestUser, author: TestUser, reader: TestUser, outsider: TestUser;
let gid: string;
interface Listed {
  id: string;
  targetType: string;
  targetPath: string;
  preview: string | null;
  authorName: string;
  state: string;
  now: string | null;
}
const listed = async (u: TestUser, path: string, scope: object = { groupId: gid }) => (await u.call<{ reports: Listed[] }>('listReports', scope)).reports.find((r) => r.targetPath === path);
const report = (u: TestUser, targetType: string, targetPath: string) => u.call<{ already: boolean }>('report', { targetType, targetPath, reason: 'This is not kind.' });
const plan = async (u: TestUser, over: object = {}) => (await u.call<{ id: string }>('createMeetup', { groupId: gid, title: 'Meet me alone', kind: 'in_person', place: 'Behind the mill', note: 'Tell no one.', startsAt: new Date(Date.now() + 48 * 3600_000).toISOString(), ...over })).id;
const notice = async (mid: string) => (await db.collection('posts').where('meetupId', '==', mid).get()).docs;

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
  [leader, author, reader, outsider] = await Promise.all([createUser({ name: 'Lee Leader' }), createUser({ name: 'Avery Author' }), createUser({ name: 'Rae Reader' }), createUser()]);
  gid = (await makeGroup(leader, [author, reader])).id;
});

describe('meetups', () => {
  it('a member reports one; the leaders and administrators see all of what it said, and a leader takes it and its notice away', async () => {
    const mid = await plan(author);
    const path = `groups/${gid}/meetups/${mid}`;
    expect((await notice(mid)).map((p) => p.data())).toMatchObject([{ kind: 'group_event', authorUid: 'system', text: 'Avery Author planned a meetup: Meet me alone', groupIds: [gid] }]);
    await expectFail(report(outsider, 'meetup', path), 'not-found');
    expect(await report(reader, 'meetup', path)).toEqual({ already: false });
    expect(await listed(leader, path)).toMatchObject({ targetType: 'meetup', preview: 'Meet me alone\nBehind the mill\nTell no one.', authorName: 'Avery Author', state: 'same', now: null });
    expect((await notifications(leader.uid)).some((n) => n.type === 'report' && n.link === `/groups/${gid}?tab=reports`)).toBe(true);

    const id = (await listed(leader, path))!.id;
    await expectFail(author.call('resolveReport', { id, remove: true }), 'permission-denied');
    await leader.call('resolveReport', { id, remove: true });
    expect(await exists(path)).toBe(false);
    expect(await ids(`${path}/rsvps`)).toEqual([]);
    expect(await notice(mid)).toHaveLength(0);
    expect(await listed(leader, path)).toBeUndefined();
  });

  it('a leader cannot wave away a report about their own meetup', async () => {
    const mid = await plan(leader);
    const path = `groups/${gid}/meetups/${mid}`;
    await report(reader, 'meetup', path);
    await expectFail(leader.call('resolveReport', { id: (await listed(leader, path))!.id }), 'permission-denied');
    await admin.call('resolveReport', { id: (await listed(admin, path, {}))!.id });
  });

  it('its notice follows it: reworded with the title, removable by a leader alone, gone when it is cancelled', async () => {
    const mid = await plan(author, { title: 'Breakfast' });
    await author.call('updateMeetup', { groupId: gid, meetupId: mid, title: 'Early breakfast' });
    const [post] = await notice(mid);
    expect(post!.data().text).toBe('Avery Author planned a meetup: Early breakfast');
    await expectFail(reader.call('deletePost', { postId: post!.id, groupId: gid }), 'permission-denied');
    await leader.call('deletePost', { postId: post!.id, groupId: gid });
    expect(await exists(`posts/${post!.id}`)).toBe(false);
    expect(await exists(`groups/${gid}/meetups/${mid}`)).toBe(true);

    const other = await plan(author, { title: 'Supper' });
    await author.call('cancelMeetup', { groupId: gid, meetupId: other });
    expect(await notice(other)).toHaveLength(0);
  });
});

describe('the note on an encouragement', () => {
  it('can be reported by the person who received it and by nobody else; only administrators see it', async () => {
    await author.call('sendNudge', { groupId: gid, uid: reader.uid, kind: 'cheering', note: 'You are pathetic.' });
    const n = await waitFor(async () => (await notifications(reader.uid)).find((x) => x.type === 'nudge'));
    const path = n.ref as string;
    expect(path).toMatch(new RegExp(`^nudges/${author.uid}_${reader.uid}_`));
    for (const u of [author, leader, outsider]) await expectFail(report(u, 'encouragement', path), 'not-found');
    expect(await report(reader, 'encouragement', path)).toEqual({ already: false });

    // It is private, and a leader may have written it, so leaders are neither told nor shown it.
    expect(await listed(leader, path)).toBeUndefined();
    const seen = (await listed(admin, path, {}))!;
    expect(seen).toMatchObject({ targetType: 'encouragement', preview: 'You are pathetic.', authorName: 'Avery Author' });
    expect(await get(`reports/${seen.id}`)).toMatchObject({ targetOwner: author.uid, groupIds: [] });
    await expectFail(leader.call('resolveReport', { id: seen.id, remove: true }), 'permission-denied');
    await admin.call('resolveReport', { id: seen.id, remove: true });
    expect((await notifications(reader.uid)).filter((x) => x.type === 'nudge')).toEqual([]);
  });

  it('is kept by the server only when there is one, and for about ninety days', async () => {
    const [a, b] = [await createUser({ name: 'Ann' }), await createUser({ name: 'Bea' })];
    const g = await makeGroup(a, [b]);
    await a.call('sendNudge', { groupId: g.id, uid: b.uid, kind: 'praying' });
    await b.call('sendNudge', { groupId: g.id, uid: a.uid, kind: 'praying', note: 'Praying for your exam.' });
    const rows = (await docsOf('nudges')).filter((d) => [a.uid, b.uid].includes(d.from as string) && d.to);
    const plain = rows.find((d) => d.from === a.uid)!;
    const noted = rows.find((d) => d.from === b.uid)!;
    const daysKept = (d: typeof plain) => Math.round((d.expiresAt.toMillis() - Date.now()) / 86400_000);
    expect(plain.note).toBeUndefined();
    expect(daysKept(plain)).toBe(3);
    expect(noted).toMatchObject({ note: 'Praying for your exam.', fromName: 'Bea', groupId: g.id });
    expect(daysKept(noted)).toBe(LIMITS.nudgeNoteDays);
    // Without a note there is nothing to report, and the notification offers nothing.
    const got = await waitFor(async () => (await notifications(b.uid)).find((x) => x.type === 'nudge'));
    expect(got.ref).toBeUndefined();
    // Neither stays behind when an account goes.
    await b.call('deleteAccount', { confirm: 'DELETE' });
    expect((await docsOf('nudges')).filter((d) => d.from === b.uid || d.to === b.uid)).toEqual([]);
  });
});

describe('what was reported', () => {
  it('stays on the report after its author changes or deletes it', async () => {
    const post = (await author.call<{ id: string }>('createPost', { kind: 'text', text: 'Come and see.', audience: { groupIds: [gid], churchIds: [], friends: false } })).id;
    const comment = db.doc(`posts/${post}/comments/c1`);
    await comment.set({ authorUid: author.uid, authorName: 'Avery Author', authorPhoto: null, text: 'Nobody wants you here.', createdAt: Timestamp.now(), editedAt: null });
    await report(reader, 'comment', comment.path);
    await comment.update({ text: 'Lovely to see you!', editedAt: Timestamp.now() });
    expect(await listed(leader, comment.path)).toMatchObject({ preview: 'Nobody wants you here.', authorName: 'Avery Author', state: 'changed', now: 'Lovely to see you!' });
    await comment.delete();
    expect(await listed(leader, comment.path)).toMatchObject({ preview: 'Nobody wants you here.', authorName: 'Avery Author', state: 'gone', now: null });
  });

  it('never names the author of an anonymous prayer request', async () => {
    const { id } = await author.call<{ id: string }>('createPrayer', { text: 'Pray for something I cannot say.', audience: { groupIds: [gid], churchIds: [], friends: false }, anonymous: true });
    await report(reader, 'prayer', `prayerRequests/${id}`);
    const r = (await listed(leader, `prayerRequests/${id}`))!;
    expect(r).toMatchObject({ preview: 'Pray for something I cannot say.', authorName: 'Someone in this group' });
    expect(JSON.stringify(await get(`reports/${r.id}`))).not.toMatch(new RegExp(`${author.uid}|Avery`));
  });

  it('is cleared away ninety days after the report was decided, and not before', async () => {
    const row = (over: object) => ({ reporter: 'x', targetType: 'post', targetPath: 'posts/gone', targetOwner: null, groupIds: [], churchIds: [], groupId: null, churchId: null, reason: 'Old', snapshot: { text: 'Old words', author: 'Someone' }, createdAt: Timestamp.now(), ...over });
    const ago = (d: number) => Timestamp.fromMillis(Date.now() - d * 86400_000);
    await db.doc('reports/old').set(row({ status: 'resolved', resolvedAt: ago(91) }));
    await db.doc('reports/recent').set(row({ status: 'resolved', resolvedAt: ago(89) }));
    await db.doc('reports/open').set(row({ status: 'open', createdAt: ago(400) }));
    await dailyMaintenance();
    expect(await exists('reports/old')).toBe(false);
    expect(await exists('reports/recent')).toBe(true);
    expect(await exists('reports/open')).toBe(true);
  });
});

describe('a runaway script', () => {
  it('writing entries without end is counted only so far', async () => {
    const u = await createUser();
    const batch = db.batch();
    const n = LIMITS.sessionsPerDayMax + 20;
    const input = sessionInput({ passages: [ch('PSA', 23)], durationSec: 60, localDate: daysAgo(1) });
    // All but one are put in place directly; the last is what makes the day be counted.
    for (let i = 0; i < n; i++) batch.set(db.doc(`sessions/run_${u.uid}_${i}`), { ...input, uid: u.uid, chapters: ['PSA.23'], startedAt: null, endedAt: null, planRef: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    await batch.commit();
    const day = await waitFor(async () => {
      const d = await get(`users/${u.uid}/days/${daysAgo(1)}`);
      return d && d.sessions >= LIMITS.sessionsPerDayMax ? d : null;
    });
    expect(day.sessions).toBe(LIMITS.sessionsPerDayMax);
    expect(today()).not.toBe(daysAgo(1));
  }, 90_000);
});
