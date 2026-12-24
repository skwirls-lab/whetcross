/**
 * §6.4, §10, §11: everything that follows from a session being created, edited, or deleted. Sessions are written
 * the way the web client writes them; the `sessionWritten` trigger does the rest.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { chapterId, levelForXp } from '@app/shared';
import { ch, coverage, createAdmin, createSession, createUser, daysAgo, db, deleteSession, docsOf, editSession, exists, expectFail, get, ids, makeFriends, makeGroup, progressSnapshot, resetEmulators, sessionInput, sleep, stable, stats, today, waitFor, type TestUser } from './helpers';

let owner: TestUser; // owns the group
let member: TestUser; // in the group
let friend: TestUser; // owner's friend, not in the group
let stranger: TestUser;
let gid: string;

const JHN3 = chapterId('JHN', 3);
const group = () => get(`groups/${gid}`);
const groupDay = (date: string) => get(`groups/${gid}/days/${date}`);

beforeAll(async () => {
  await resetEmulators();
  [owner, member, friend, stranger] = await Promise.all([createUser({ name: 'Olive Owner' }), createUser({ name: 'Mark Member' }), createUser({ name: 'Fay Friend' }), createUser({ name: 'Sam Stranger' })]);
  gid = (await makeGroup(owner, [member])).id;
  await makeFriends(owner, friend);
});

describe('a private session', () => {
  let id: string;

  it('create: updates the day, stats, coverage, milestones, and the group, and makes no post', async () => {
    const started = new Date();
    id = await createSession(owner.uid, { passages: [ch('JHN', 3)], durationSec: 600 }, { startedAt: started, note: 'For my eyes only.' });
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSessions: 1 }));

    expect(stable(await get(`users/${owner.uid}/days/${today()}`))).toEqual({ date: today(), seconds: 600, sessions: 1, qualifying: true, chapters: { [JHN3]: 1 }, byType: { bible: 600 }, byHour: { [String(started.getUTCHours())]: 600 } });
    const s = (await stats(owner.uid))!;
    expect(s).toMatchObject({ totalSessions: 1, totalSeconds: 600, totalChapters: 1, currentStreak: 1, longestStreak: 1, totalActiveDays: 1, graceBanked: 1, graceDays: [], lastActive: today(), activeDays: [today()], secondsByType: { bible: 600 } });
    expect(s.secondsByHour).toHaveLength(24);
    expect((s.secondsByHour as number[]).reduce((a, b) => a + b, 0)).toBe(600);
    expect(await coverage(owner.uid)).toMatchObject({ chapters: { [JHN3]: 1 }, lastRead: { [JHN3]: today() }, booksCompleted: {}, bibleCompletions: [] });

    await waitFor(async () => expect(await ids(`users/${owner.uid}/milestones`)).toEqual(['first-session']));
    expect(await get(`users/${owner.uid}/milestones/first-session`)).toMatchObject({ key: 'first-session', shared: false, seen: false });

    // Private reading still counts for the group, anonymously: one of two members is active.
    await waitFor(async () => expect(await groupDay(today())).toEqual({ date: today(), activeCount: 1, memberCount: 2, xp: 50, prayerXp: 0 }));
    expect(await group()).toMatchObject({ xp: 50, level: 1, totals: { sessions: 1, seconds: 600, chapters: 1, fullHouseDays: 0, streak: 1, bestStreak: 1, lastActiveDate: today() } });
    // Who was active lives only in the internal document; the public day document carries counts.
    const internal = (await get(`groups/${gid}/internal/${today()}`))!;
    expect(Object.keys(internal.members)).toEqual([owner.uid]);
    expect(internal.members[owner.uid]).toMatchObject({ active: true, seconds: 600, chapters: 1, sessions: 1 });
    expect(JSON.stringify(await groupDay(today()))).not.toContain(owner.uid);
    expect(JSON.stringify(await group())).not.toContain(member.uid);

    // Nothing was shared.
    expect(await exists(`posts/s_${id}`)).toBe(false);
    // (The group's own event posts, such as a first badge, may be in the feeds; no session post is.)
    for (const feed of [`users/${owner.uid}/feed`, `groups/${gid}/feed`, `users/${member.uid}/feed`]) expect((await ids(feed)).filter((x) => x.startsWith('s_'))).toEqual([]);
    expect((await db.collection('posts').where('authorUid', '==', owner.uid).get()).size).toBe(0);
  });

  it('edit: recomputes rather than adds', async () => {
    await editSession(owner.uid, id, { passages: [ch('JHN', 3, 4), ch('PHM', 1)], durationSec: 1500, type: 'study' }, { startedAt: new Date() });
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSeconds: 1500 }));
    expect(await stats(owner.uid)).toMatchObject({ totalSessions: 1, totalChapters: 3, secondsByType: { study: 1500 }, currentStreak: 1, activeDays: [today()] });
    expect(((await stats(owner.uid))!.secondsByType as Record<string, number>).bible).toBeUndefined();
    expect(await get(`users/${owner.uid}/days/${today()}`)).toMatchObject({ seconds: 1500, sessions: 1, chapters: { [JHN3]: 1, [chapterId('JHN', 4)]: 1, [chapterId('PHM', 1)]: 1 }, byType: { study: 1500 } });
    expect(await coverage(owner.uid)).toMatchObject({ chapters: { [JHN3]: 1, [chapterId('JHN', 4)]: 1, [chapterId('PHM', 1)]: 1 }, booksCompleted: { PHM: today() } });
    await waitFor(async () => expect(await ids(`users/${owner.uid}/milestones`)).toEqual(['book-PHM', 'first-session']));
    await waitFor(async () => expect(await group()).toMatchObject({ xp: 50, totals: { sessions: 1, seconds: 1500, chapters: 3 } }));
    expect(await groupDay(today())).toMatchObject({ activeCount: 1, memberCount: 2, xp: 50 });
  });

  it('edit to another date: moves the day, the streak, and the group day', async () => {
    const y = daysAgo(1);
    await editSession(owner.uid, id, { passages: [ch('JHN', 3, 4), ch('PHM', 1)], durationSec: 1500, type: 'study', localDate: y }, { startedAt: new Date() });
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ activeDays: [y] }));
    expect(await exists(`users/${owner.uid}/days/${today()}`)).toBe(false);
    expect(await get(`users/${owner.uid}/days/${y}`)).toMatchObject({ date: y, seconds: 1500, sessions: 1 });
    // Yesterday is active and today is not over, so the streak is still alive at 1.
    expect(await stats(owner.uid)).toMatchObject({ totalSessions: 1, totalSeconds: 1500, currentStreak: 1, lastActive: y });
    expect(await coverage(owner.uid)).toMatchObject({ lastRead: { [JHN3]: y }, booksCompleted: { PHM: y } });
    await waitFor(async () => expect(await groupDay(y)).toMatchObject({ activeCount: 1, memberCount: 2, xp: 50 }));
    await waitFor(async () => expect(await groupDay(today())).toMatchObject({ activeCount: 0, xp: 0 }));
    expect(await group()).toMatchObject({ xp: 50, totals: { sessions: 1, seconds: 1500, chapters: 3 } });
    expect((await get(`groups/${gid}/internal/${today()}`))!.members).toEqual({});
  });

  it('delete: removes every trace from the derived data, but milestones are kept', async () => {
    await deleteSession(id);
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSessions: 0 }));
    expect(await stats(owner.uid)).toMatchObject({ totalSeconds: 0, totalChapters: 0, currentStreak: 0, longestStreak: 0, totalActiveDays: 0, lastActive: null, activeDays: [], secondsByType: {} });
    expect(((await stats(owner.uid))!.secondsByHour as number[]).every((n) => n === 0)).toBe(true);
    expect(await ids(`users/${owner.uid}/days`)).toEqual([]);
    expect(await coverage(owner.uid)).toMatchObject({ chapters: {}, lastRead: {}, booksCompleted: {}, bibleCompletions: [] });
    expect(await exists(`sessions/${id}/private/note`)).toBe(false);
    expect(await ids(`users/${owner.uid}/milestones`)).toEqual(['book-PHM', 'first-session']);
    await waitFor(async () => expect(await group()).toMatchObject({ xp: 0, level: 1, totals: { sessions: 0, seconds: 0, chapters: 0 } }));
    expect(await groupDay(daysAgo(1))).toMatchObject({ activeCount: 0, xp: 0 });
  });
});

describe('a shared session', () => {
  let id: string;
  const postPath = () => `posts/s_${id}`;
  const feedHas = async (path: string) => (await ids(path)).includes(`s_${id}`);

  it('create: projects only the allowed fields into a post and fans it out', async () => {
    id = await createSession(owner.uid, { passages: [ch('ROM', 8)], durationSec: 900, takeaway: 'Nothing can separate us.', title: 'Morning', groupIds: [gid, 'not-my-group'], friends: true, share: { duration: false, passages: true, takeaway: true } }, { note: 'private note text' });
    const post = await waitFor(() => get(postPath()));
    expect(post).toMatchObject({ authorUid: owner.uid, authorName: 'Olive Owner', kind: 'session', text: 'Nothing can separate us.', groupIds: [gid], churchIds: [], friends: true, reactionCounts: {}, commentCount: 0 });
    expect(post.session).toEqual({ type: 'bible', source: 'physical', passages: [ch('ROM', 8)], durationSec: null, title: 'Morning', localDate: today() });
    expect(JSON.stringify(post)).not.toContain('private note text');

    await waitFor(async () => (await feedHas(`users/${owner.uid}/feed`)) && (await feedHas(`users/${member.uid}/feed`)) && (await feedHas(`users/${friend.uid}/feed`)) && (await feedHas(`groups/${gid}/feed`)));
    expect(await get(`users/${member.uid}/feed/s_${id}`)).toMatchObject({ postId: `s_${id}`, authorUid: owner.uid, groupIds: [gid], friends: true });
    expect(await ids(`users/${stranger.uid}/feed`)).toEqual([]);
    // One entry per viewer even though the owner is reached as author, group member, and friend.
    expect((await ids(`users/${owner.uid}/feed`)).filter((x) => x === `s_${id}`)).toHaveLength(1);
  });

  const sessionFeeds = async () => Promise.all([`users/${owner.uid}/feed`, `users/${member.uid}/feed`, `users/${friend.uid}/feed`, `groups/${gid}/feed`].map(async (f) => (await ids(f)).filter((x) => x.startsWith('s_'))));

  it('re-writing the identical session does not double count (trigger idempotency)', async () => {
    await waitFor(async () => expect(await group()).toMatchObject({ xp: 50, totals: { sessions: 1 } }));
    const before = { progress: await progressSnapshot(owner.uid), group: stable(await group()), day: await groupDay(today()), internal: await get(`groups/${gid}/internal/${today()}`), milestones: await ids(`users/${owner.uid}/milestones`), feeds: await sessionFeeds() };
    expect(before.progress.stats).toMatchObject({ totalSessions: 1, totalSeconds: 900 });
    for (let i = 0; i < 3; i++) {
      const stamp = (await get(postPath()))!.updatedAt.toMillis();
      // The same content saved again, as the client does on "save" with no changes: the trigger runs on a write
      // that changes nothing it derives from.
      await editSession(owner.uid, id, { passages: [ch('ROM', 8)], durationSec: 900, takeaway: 'Nothing can separate us.', title: 'Morning', groupIds: [gid, 'not-my-group'], friends: true, share: { duration: false, passages: true, takeaway: true } });
      // The post is re-projected last, so a newer stamp there means the whole trigger body has run again.
      await waitFor(async () => (await get(postPath()))!.updatedAt.toMillis() > stamp);
    }
    const after = { progress: await progressSnapshot(owner.uid), group: stable(await group()), day: await groupDay(today()), internal: await get(`groups/${gid}/internal/${today()}`), milestones: await ids(`users/${owner.uid}/milestones`), feeds: await sessionFeeds() };
    expect(after).toEqual(before);
    expect((await db.collection('posts').where('authorUid', '==', owner.uid).get()).size).toBe(1);
  });

  it('edit: the post follows the content and the share toggles', async () => {
    await editSession(owner.uid, id, { passages: [ch('ROM', 8), ch('ROM', 12)], durationSec: 1200, takeaway: 'Changed my mind.', title: 'Morning', groupIds: [gid], friends: true, share: { duration: true, passages: false, takeaway: false } });
    await waitFor(async () => expect((await get(postPath()))!.session).toMatchObject({ durationSec: 1200 }));
    const post = (await get(postPath()))!;
    expect(post.text).toBe('');
    expect(post.session.passages).toEqual([]);
    expect(JSON.stringify(post)).not.toContain('Changed my mind');
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSessions: 1, totalSeconds: 1200, totalChapters: 2 }));
  });

  it('edit audience: friends only, then group only, then private', async () => {
    await editSession(owner.uid, id, { passages: [ch('ROM', 8)], durationSec: 1200, groupIds: [], friends: true });
    await waitFor(async () => !(await feedHas(`groups/${gid}/feed`)) && !(await feedHas(`users/${member.uid}/feed`)));
    expect(await get(postPath())).toMatchObject({ groupIds: [], friends: true });
    expect(await feedHas(`users/${friend.uid}/feed`)).toBe(true);
    expect(await feedHas(`users/${owner.uid}/feed`)).toBe(true);

    await editSession(owner.uid, id, { passages: [ch('ROM', 8)], durationSec: 1200, groupIds: [gid], friends: false });
    await waitFor(async () => (await feedHas(`groups/${gid}/feed`)) && (await feedHas(`users/${member.uid}/feed`)) && !(await feedHas(`users/${friend.uid}/feed`)));
    expect(await get(postPath())).toMatchObject({ groupIds: [gid], friends: false });

    await editSession(owner.uid, id, { passages: [ch('ROM', 8)], durationSec: 1200, groupIds: [], friends: false });
    await waitFor(async () => !(await exists(postPath())));
    await waitFor(async () => !(await feedHas(`groups/${gid}/feed`)) && !(await feedHas(`users/${member.uid}/feed`)) && !(await feedHas(`users/${owner.uid}/feed`)));
    // Going private does not remove the reading itself.
    expect(await stats(owner.uid)).toMatchObject({ totalSessions: 1, totalSeconds: 1200 });
    expect(await group()).toMatchObject({ xp: 50 });
  });

  it('delete: removes the post with its comments and reactions, and every feed entry', async () => {
    await editSession(owner.uid, id, { passages: [ch('ROM', 8)], durationSec: 1200, groupIds: [gid], friends: true });
    await waitFor(async () => (await feedHas(`users/${member.uid}/feed`)) && (await feedHas(`users/${friend.uid}/feed`)) && (await feedHas(`groups/${gid}/feed`)));
    // A comment and a reaction, written the way clients write them; the triggers keep the counts.
    await db.doc(`${postPath()}/comments/c1`).set({ authorUid: member.uid, authorName: 'Mark Member', authorPhoto: null, text: 'Amen to that.', createdAt: new Date(), editedAt: null });
    await db.doc(`${postPath()}/reactions/${friend.uid}`).set({ type: 'amen', createdAt: new Date() });
    await waitFor(async () => expect(await get(postPath())).toMatchObject({ commentCount: 1, reactionCounts: { amen: 1 } }));

    await deleteSession(id);
    await waitFor(async () => !(await exists(postPath())));
    await waitFor(async () => !(await feedHas(`users/${member.uid}/feed`)) && !(await feedHas(`users/${friend.uid}/feed`)) && !(await feedHas(`groups/${gid}/feed`)) && !(await feedHas(`users/${owner.uid}/feed`)));
    expect(await ids(`${postPath()}/comments`)).toEqual([]);
    expect(await ids(`${postPath()}/reactions`)).toEqual([]);
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSessions: 0, totalSeconds: 0, activeDays: [] }));
    await waitFor(async () => expect(await group()).toMatchObject({ xp: 0, totals: { sessions: 0, seconds: 0, chapters: 0 } }));
  });

  it('deleting the post through the callable makes the session private again', async () => {
    const sid = await createSession(owner.uid, { title: 'Evening prayer', type: 'prayer', durationSec: 300, groupIds: [gid], friends: false });
    await waitFor(() => exists(`posts/s_${sid}`));
    await waitFor(async () => (await ids(`groups/${gid}/feed`)).includes(`s_${sid}`));
    await owner.call('deletePost', { postId: `s_${sid}` });
    await waitFor(async () => !(await ids(`groups/${gid}/feed`)).includes(`s_${sid}`));
    expect(await get(`sessions/${sid}`)).toMatchObject({ groupIds: [], friends: false });
    // A later edit of the now-private session must not bring the post back.
    await editSession(owner.uid, sid, { title: 'Evening prayer', type: 'prayer', durationSec: 301 });
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSeconds: 301 }));
    await sleep(800);
    expect(await exists(`posts/s_${sid}`)).toBe(false);
    expect((await ids(`groups/${gid}/feed`)).filter((x) => x.startsWith('s_'))).toEqual([]);
    await deleteSession(sid);
    await waitFor(async () => expect(await stats(owner.uid)).toMatchObject({ totalSessions: 0 }));
  });
});

describe('what counts', () => {
  it('corrects client-supplied chapters', async () => {
    const u = await createUser();
    const ref = db.collection('sessions').doc();
    await ref.set({ ...sessionInput({ passages: [ch('PSA', 23)] }), uid: u.uid, chapters: ['GEN.1', 'GEN.2', 'GEN.3'], startedAt: null, endedAt: null, planRef: null, createdAt: new Date(), updatedAt: new Date() });
    await waitFor(async () => expect((await get(`sessions/${ref.id}`))!.chapters).toEqual([chapterId('PSA', 23)]));
    await waitFor(async () => expect(await coverage(u.uid)).toMatchObject({ chapters: { [chapterId('PSA', 23)]: 1 } }));
    expect(Object.keys((await coverage(u.uid))!.chapters)).toEqual([chapterId('PSA', 23)]);
    expect(await stats(u.uid)).toMatchObject({ totalChapters: 1 });
  });

  it('applies the qualifying rule: 2 minutes, a chapter, or a titled prayer or devotional', async () => {
    const u = await createUser();
    const short = await createSession(u.uid, { type: 'other', title: 'A quick thought', durationSec: 119 });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 1 }));
    expect(await stats(u.uid)).toMatchObject({ totalSeconds: 119, currentStreak: 0, totalActiveDays: 0, activeDays: [], lastActive: null });
    expect(await get(`users/${u.uid}/days/${today()}`)).toMatchObject({ qualifying: false, sessions: 1 });

    await editSession(u.uid, short, { type: 'other', title: 'A quick thought', durationSec: 120 });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 1, activeDays: [today()] }));

    await editSession(u.uid, short, { type: 'prayer', title: 'For my family', durationSec: null });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSeconds: 0, currentStreak: 1, activeDays: [today()] }));

    await editSession(u.uid, short, { type: 'sermon', title: 'Sunday', durationSec: null });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 0, activeDays: [] }));

    await editSession(u.uid, short, { type: 'bible', passages: ['JHN.3.16'], durationSec: null });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 1, totalChapters: 1 }));
  });

  it('computes the streak from active days, and repairs it when a missed day is backfilled', async () => {
    const u = await createUser();
    // Two days missed in between: one more than the grace day a streak begins with.
    const s2 = await createSession(u.uid, { passages: [ch('GEN', 1)], localDate: daysAgo(3) }, { onTime: true });
    await createSession(u.uid, { passages: [ch('GEN', 3)], localDate: today() });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 2, activeDays: [daysAgo(3), today()] }));
    expect(await stats(u.uid)).toMatchObject({ currentStreak: 1, longestStreak: 1, totalActiveDays: 2 });

    const s1 = await createSession(u.uid, { passages: [ch('GEN', 2)], localDate: daysAgo(1) });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 3, longestStreak: 3, totalActiveDays: 3, lastActive: today() }));

    await deleteSession(s1);
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 1, longestStreak: 1, totalActiveDays: 2 }));
    await deleteSession(s2);
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 1, longestStreak: 1, totalActiveDays: 1, activeDays: [today()] }));
  });

  it('earns another grace day after seven days in a row and spends one on a missed day', async () => {
    const u = await createUser();
    // Active on days 9..3 ago (seven in a row), missed 2 days ago, active yesterday.
    // Each was logged on its own day: reading backfilled long afterwards would not hold a streak (see 12-audit).
    for (const n of [9, 8, 7, 6, 5, 4, 3, 1]) await createSession(u.uid, { passages: [ch('PSA', n)], localDate: daysAgo(n) }, { onTime: true });
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: 8 }));
    await waitFor(async () => expect(await stats(u.uid)).toMatchObject({ currentStreak: 8, longestStreak: 8, totalActiveDays: 8, graceBanked: 1, graceDays: [daysAgo(2)], lastActive: daysAgo(1) }));
    await waitFor(async () => expect(await ids(`users/${u.uid}/milestones`)).toEqual(['first-session', 'streak-7']));
  });
});

describe('group collective XP (§11)', () => {
  let a: TestUser, b: TestUser, c: TestUser;
  let g: string;
  const grp = () => get(`groups/${g}`);
  const day = (d: string) => get(`groups/${g}/days/${d}`);

  beforeAll(async () => {
    [a, b, c] = await Promise.all([createUser(), createUser(), createUser()]);
    g = (await makeGroup(a, [b, c])).id;
    expect(await grp()).toMatchObject({ memberCount: 3, xp: 0, level: 1 });
  });

  it('dayXP = round(100 * active / members), +50 when everyone is active', async () => {
    const sa = await createSession(a.uid, { passages: [ch('MRK', 1)], durationSec: 300 });
    await waitFor(async () => expect(await day(today())).toEqual({ date: today(), activeCount: 1, memberCount: 3, xp: 33, prayerXp: 0 }));
    expect(await grp()).toMatchObject({ xp: 33, totals: { fullHouseDays: 0 } });

    // A second session by the same member the same day changes totals, not XP.
    const sa2 = await createSession(a.uid, { type: 'prayer', title: 'Evening', durationSec: 200 });
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 33, totals: { sessions: 2, seconds: 500, chapters: 1 } }));
    expect(await day(today())).toMatchObject({ activeCount: 1, xp: 33 });

    // b is a new member: the first qualifying session earns the one-time 25 XP welcome (the owner gets none).
    const sb = await createSession(b.uid, { passages: [ch('MRK', 2)], durationSec: 300 });
    await waitFor(async () => expect(await day(today())).toMatchObject({ activeCount: 2, memberCount: 3, xp: 67 }));
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 67 + 25 }));
    // Who has had the bonus is kept where no client can read it, not on the member row the whole group sees.
    expect(await get(`groups/${g}/members/${b.uid}`)).not.toHaveProperty('firstSessionAwarded');
    expect((await get(`groups/${g}/internal/welcomed`))!.uids).toContain(b.uid);

    // A session that does not qualify adds to totals but not to the active count.
    const sc = await createSession(c.uid, { type: 'other', title: 'Thinking', durationSec: 30 });
    await waitFor(async () => expect(await grp()).toMatchObject({ totals: { sessions: 4, seconds: 830 } }));
    expect(await day(today())).toMatchObject({ activeCount: 2, xp: 67 });
    expect(await grp()).toMatchObject({ xp: 92 });

    await editSession(c.uid, sc, { type: 'other', title: 'Thinking', durationSec: 130 });
    await waitFor(async () => expect(await day(today())).toEqual({ date: today(), activeCount: 3, memberCount: 3, xp: 150, prayerXp: 0 }));
    // 150 for the day, plus the two welcome bonuses (b earlier, c now).
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 150 + 25 + 25, level: 1, totals: { fullHouseDays: 1, sessions: 4, seconds: 930, streak: 1, bestStreak: 1, lastActiveDate: today() } }));
    await waitFor(async () => expect(await ids(`groups/${g}/badges`)).toEqual(['first-steps', 'full-house']));

    // The hidden active set exists; public documents carry only counts.
    const internal = (await get(`groups/${g}/internal/${today()}`))!;
    expect(Object.keys(internal.members).sort()).toEqual([a.uid, b.uid, c.uid].sort());
    const publicDocs = JSON.stringify([await grp(), await docsOf(`groups/${g}/days`), await docsOf(`groups/${g}/badges`)]);
    for (const u of [b, c]) expect(publicDocs).not.toContain(u.uid);
    expect(Object.keys((await day(today()))!).sort()).toEqual(['activeCount', 'date', 'memberCount', 'prayerXp', 'xp']);

    // The badge was announced once in the group feed as a system post.
    await waitFor(async () => {
      const events = (await db.collection('posts').where('groupIds', 'array-contains', g).where('kind', '==', 'group_event').get()).docs.map((d) => d.data().text as string);
      expect(events.filter((t) => t.includes('Full House'))).toHaveLength(1);
      expect(events.filter((t) => t.includes('First Steps'))).toHaveLength(1);
      return true;
    });

    // Deleting sessions corrects XP downward; the welcome bonus is not re-awarded later.
    await deleteSession(sb);
    await waitFor(async () => expect(await day(today())).toMatchObject({ activeCount: 2, xp: 67 }));
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 67 + 50, totals: { fullHouseDays: 0, sessions: 3 } }));
    await deleteSession(sa2);
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 117, totals: { sessions: 2 } }));
    expect(await day(today())).toMatchObject({ activeCount: 2, xp: 67 });
    await createSession(b.uid, { passages: [ch('MRK', 2)], durationSec: 300 });
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 200, totals: { fullHouseDays: 1 } }));
    void sa;
  });

  it('follows the level curve (300, then 400, ...) and never drops a level', async () => {
    // Two more full-house days (yesterday and the day before) at 150 XP each: 200 + 300 = 500 -> level 2.
    const made: string[] = [];
    for (const n of [1, 2]) for (const u of [a, b, c]) made.push(await createSession(u.uid, { passages: [ch('LUK', n)], localDate: daysAgo(n) }));
    // The two earlier days were logged after today, and still make a three-day group streak.
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 500, level: 2, totals: { fullHouseDays: 3, streak: 3, bestStreak: 3, lastActiveDate: today() } }));
    expect(levelForXp(500)).toEqual({ level: 2, into: 200, needed: 400 });
    expect(levelForXp(299).level).toBe(1);
    expect(levelForXp(300).level).toBe(2);
    expect(levelForXp(700).level).toBe(3);
    await waitFor(async () => expect(await exists(`groups/${g}/internal/level_2`)).toBe(true));
    await waitFor(async () => expect((await db.collection('posts').where('groupIds', 'array-contains', g).where('kind', '==', 'group_event').get()).docs.filter((d) => (d.data().text as string).includes('level 2'))).toHaveLength(1));

    // Removing sessions lowers XP but the level stays.
    for (const id of made) await deleteSession(id);
    await waitFor(async () => expect(await grp()).toMatchObject({ xp: 200, level: 2, totals: { fullHouseDays: 1, streak: 1, bestStreak: 3, lastActiveDate: today() } }));
  });

  it('gives no group XP for sessions backdated more than two days, though they count personally', async () => {
    const before = (await grp())!;
    await createSession(a.uid, { passages: [ch('ACT', 1)], localDate: daysAgo(3) });
    await waitFor(async () => expect(await get(`users/${a.uid}/days/${daysAgo(3)}`)).toMatchObject({ sessions: 1, qualifying: true }));
    await createSession(a.uid, { passages: [ch('ACT', 2)], localDate: daysAgo(2) });
    await waitFor(async () => expect(await day(daysAgo(2))).toMatchObject({ activeCount: 1, xp: 33 }));
    expect(await exists(`groups/${g}/days/${daysAgo(3)}`)).toBe(false);
    expect(await grp()).toMatchObject({ xp: before.xp + 33, totals: { sessions: before.totals.sessions + 1 } });
  });

  it('needs two members to earn XP, and respects "do not count my private reading"', async () => {
    const solo = await createUser();
    const sg = (await makeGroup(solo)).id;
    await createSession(solo.uid, { passages: [ch('JAS', 1)] });
    await waitFor(async () => expect(await get(`groups/${sg}/days/${today()}`)).toMatchObject({ activeCount: 1, memberCount: 1, xp: 0 }));
    expect(await get(`groups/${sg}`)).toMatchObject({ xp: 0, totals: { sessions: 1 } });

    const [p, q] = await Promise.all([createUser(), createUser()]);
    const pg = (await makeGroup(p, [q])).id;
    await db.doc(`users/${q.uid}/private/settings`).update({ countPrivateForGroups: false });
    const priv = await createSession(q.uid, { passages: [ch('JAS', 2)] });
    await waitFor(async () => expect(await stats(q.uid)).toMatchObject({ totalSessions: 1 }));
    const shared = await createSession(q.uid, { passages: [ch('JAS', 3)], groupIds: [pg] });
    await waitFor(async () => expect(await get(`groups/${pg}/days/${today()}`)).toMatchObject({ activeCount: 1, memberCount: 2, xp: 50 }));
    expect(await get(`groups/${pg}`)).toMatchObject({ totals: { sessions: 1, chapters: 1 } });
    await deleteSession(shared);
    await waitFor(async () => expect(await get(`groups/${pg}/days/${today()}`)).toMatchObject({ activeCount: 0, xp: 0 }));
    expect(await get(`groups/${pg}`)).toMatchObject({ totals: { sessions: 0, chapters: 0 } });
    void priv;
  });
});

describe('incremental equals rebuild (§15.3)', () => {
  it('a varied history of creates, edits, and deletes leaves exactly what a rebuild computes', async () => {
    const u = await createUser();
    const other = await createUser();
    const g = (await makeGroup(u, [other])).id;
    const admin = await createAdmin();
    const expectTotals = (sessions: number, seconds: number) => waitFor(async () => expect(await stats(u.uid)).toMatchObject({ totalSessions: sessions, totalSeconds: seconds }));
    const t = today();
    const y = daysAgo(1);

    const s1 = await createSession(u.uid, { passages: [ch('JHN', 1, 2)], durationSec: 900 }, { startedAt: new Date(Date.now() - 3600_000) });
    await expectTotals(1, 900);
    const s2 = await createSession(u.uid, { passages: [ch('PHM', 1)], durationSec: 300, localDate: y });
    await expectTotals(2, 1200);
    const s3 = await createSession(u.uid, { passages: [ch('JHN', 3), ch('2JN', 1)], durationSec: 600, localDate: daysAgo(4), groupIds: [g] });
    await expectTotals(3, 1800);
    const s4 = await createSession(u.uid, { type: 'prayer', title: 'For the church', durationSec: null, localDate: daysAgo(10) });
    await expectTotals(4, 1800);
    // PHM read again today, later removed: "last read" has to fall back to yesterday.
    const s5 = await createSession(u.uid, { passages: [ch('PHM', 1)], durationSec: 120 });
    await expectTotals(5, 1920);
    await waitFor(async () => expect((await coverage(u.uid))!.lastRead[chapterId('PHM', 1)]).toBe(t));
    // Haggai finished out of order: chapter 1 logged today, chapter 2 logged afterwards for two days ago.
    const s6 = await createSession(u.uid, { passages: [ch('HAG', 1)], durationSec: 240, type: 'study' });
    await expectTotals(6, 2160);
    const s7 = await createSession(u.uid, { passages: [ch('HAG', 2)], durationSec: 240, localDate: daysAgo(2) });
    await expectTotals(7, 2400);

    await editSession(u.uid, s1, { passages: [ch('JHN', 2, 3)], durationSec: 1200, localDate: y }, { startedAt: new Date(Date.now() - 7200_000) });
    await expectTotals(7, 2700);
    await editSession(u.uid, s3, { passages: [ch('JHN', 3), ch('2JN', 1)], durationSec: 600, localDate: daysAgo(6), groupIds: [g] });
    await waitFor(async () => expect((await stats(u.uid))!.activeDays).toContain(daysAgo(6)));
    await waitFor(async () => expect((await stats(u.uid))!.activeDays).not.toContain(daysAgo(4)));
    await deleteSession(s5);
    await expectTotals(6, 2580);
    await editSession(u.uid, s4, { type: 'prayer', title: '', durationSec: 60, localDate: daysAgo(10) });
    await expectTotals(6, 2640);
    await waitFor(async () => expect((await stats(u.uid))!.activeDays).not.toContain(daysAgo(10)));
    const s8 = await createSession(u.uid, { passages: [ch('JUD', 1)], durationSec: 180, localDate: daysAgo(5) });
    await expectTotals(7, 2820);
    await deleteSession(s8);
    await expectTotals(6, 2640);
    await waitFor(async () => expect((await coverage(u.uid))!.chapters[chapterId('JUD', 1)]).toBeUndefined());
    void s2;
    void s6;
    void s7;

    // Today: s6. Yesterday: s1 and s2. Two days ago: s7. Everything older is too far back to count for the group.
    await waitFor(async () => expect(await get(`groups/${g}`)).toMatchObject({ totals: { sessions: 4, seconds: 1980, chapters: 5 } }));
    const incremental = await progressSnapshot(u.uid);
    const groupBefore = stable(await get(`groups/${g}`));

    // What the history above should add up to, independent of the order things were logged in.
    expect(incremental.stats).toMatchObject({ totalSessions: 6, totalSeconds: 2640, totalChapters: 7, activeDays: [daysAgo(6), daysAgo(2), y, t], lastActive: t, currentStreak: 3, longestStreak: 3, totalActiveDays: 4, secondsByType: { bible: 2340, study: 240, prayer: 60 } });
    expect(Object.keys(incremental.days).sort()).toEqual([daysAgo(10), daysAgo(6), daysAgo(2), y, t]);
    expect(incremental.coverage!.chapters).toEqual({ [chapterId('JHN', 2)]: 1, [chapterId('JHN', 3)]: 2, [chapterId('PHM', 1)]: 1, [chapterId('2JN', 1)]: 1, [chapterId('HAG', 1)]: 1, [chapterId('HAG', 2)]: 1 });
    expect(incremental.coverage!.lastRead).toEqual({ [chapterId('JHN', 2)]: y, [chapterId('JHN', 3)]: y, [chapterId('PHM', 1)]: y, [chapterId('2JN', 1)]: daysAgo(6), [chapterId('HAG', 1)]: t, [chapterId('HAG', 2)]: daysAgo(2) });
    // A book is complete on the calendar day its last unread chapter was read.
    expect(incremental.coverage!.booksCompleted).toEqual({ PHM: y, '2JN': daysAgo(6), HAG: t });

    expect(await u.call('rebuildMyProgress')).toEqual({ days: 5 });
    expect(await progressSnapshot(u.uid)).toEqual(incremental);
    expect(await admin.call('adminRebuildUser', { uid: u.uid })).toEqual({ days: 5 });
    expect(await progressSnapshot(u.uid)).toEqual(incremental);
    // A rebuild replays every day; the group must not be credited twice.
    expect(stable(await get(`groups/${g}`))).toEqual(groupBefore);
    await expectFail(other.call('adminRebuildUser', { uid: u.uid }), 'permission-denied');
  });
});
