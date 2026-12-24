/**
 * A comment tells the author and everyone else already in the conversation, wherever the conversation is: posts and
 * discussions, prayer requests, church announcements, and the days of a group plan. It never tells the person who wrote
 * it, someone who has only read along, someone across a block, or someone who can no longer see it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createUser, db, makeGroup, notifications, resetEmulators, sleep, today, waitFor, type TestUser } from './helpers';

beforeAll(resetEmulators);

let n = 0;
const comment = async (path: string, u: TestUser, text: string) => {
  const ref = db.doc(`${path}/comments/c${++n}`);
  await ref.set({ authorUid: u.uid, authorName: u.name, authorPhoto: null, text, createdAt: new Date(), editedAt: null });
  return ref;
};
const notice = async (u: TestUser, tag: string) => (await notifications(u.uid)).find((x) => x.id === tag);
const told = (u: TestUser, tag: string, body: string) => waitFor(async () => ((await notice(u, tag))?.body === body ? notice(u, tag) : null));

describe('replies reach the conversation', () => {
  let asker: TestUser, first: TestUser, second: TestUser, reader: TestUser;
  let gid: string, code: string;
  beforeAll(async () => {
    [asker, first, second, reader] = await Promise.all([createUser({ name: 'Ada Asker' }), createUser({ name: 'Finn First' }), createUser({ name: 'Sue Second' }), createUser({ name: 'Rae Reader' })]);
    ({ id: gid, inviteCode: code } = await makeGroup(asker, [first, second, reader]));
  });
  const ask = async (text: string) => (await asker.call<{ id: string }>('createPost', { kind: 'discussion', text, audience: { groupIds: [gid], churchIds: [], friends: false } })).id;

  it('a discussion: the asker is told of an answer, and those who replied are told of the next one', async () => {
    const id = await ask('What stood out to you?');
    const tag = `c_${id}`;
    await comment(`posts/${id}`, first, 'The word grace.');
    expect(await told(asker, tag, 'The word grace.')).toMatchObject({ type: 'comment', title: 'Finn First answered your question', link: `/post/${id}` });
    await comment(`posts/${id}`, second, 'Verse nine for me.');
    expect(await told(first, tag, 'Verse nine for me.')).toMatchObject({ type: 'comment', title: 'Sue Second also replied', link: `/post/${id}`, read: false });
    await told(asker, tag, 'Verse nine for me.');
    // The asker writing back reaches both, and is no news to the asker.
    await comment(`posts/${id}`, asker, 'Thank you both.');
    for (const u of [first, second]) expect(await told(u, tag, 'Thank you both.')).toMatchObject({ title: 'Ada Asker also replied' });
    expect(await notice(asker, tag)).toMatchObject({ body: 'Verse nine for me.' });
    // One notice for the whole conversation, and none for someone who has only read along.
    expect((await notifications(first.uid)).filter((x) => x.type === 'comment')).toHaveLength(1);
    expect(await notice(reader, tag)).toBeUndefined();
  });

  it('not across a block, and not someone who has left the group', async () => {
    const id = await ask('How can we help each other this week?');
    const tag = `c_${id}`;
    const [blocker, leaver] = await Promise.all([createUser({ name: 'Bo Blocker' }), createUser({ name: 'Lou Leaver' })]);
    for (const u of [blocker, leaver]) await u.call('joinByInvite', { code });
    await comment(`posts/${id}`, blocker, 'A text each morning.');
    await comment(`posts/${id}`, leaver, 'A call on Friday.');
    await comment(`posts/${id}`, first, 'Both sound good.');
    await told(leaver, tag, 'Both sound good.');
    await blocker.call('blockUser', { uid: second.uid, block: true });
    await leaver.call('leaveGroup', { groupId: gid });
    await comment(`posts/${id}`, second, 'Count me in.');
    await told(first, tag, 'Count me in.');
    await sleep(500);
    expect((await notice(blocker, tag))?.body).not.toBe('Count me in.');
    expect((await notice(leaver, tag))?.body).not.toBe('Count me in.');
  });

  it('a prayer request: those who encouraged are told, and an anonymous asker is not named to them', async () => {
    const { id } = await asker.call<{ id: string }>('createPrayer', { text: 'For patience.', anonymous: true, audience: { groupIds: [gid], churchIds: [], friends: false } });
    const tag = `c_${id}`;
    await comment(`prayerRequests/${id}`, first, 'Praying for you.');
    expect(await told(asker, tag, 'Praying for you.')).toMatchObject({ title: 'Finn First commented' });
    await comment(`prayerRequests/${id}`, second, 'So am I.');
    const heard = await told(first, tag, 'So am I.');
    expect(heard).toMatchObject({ title: 'Sue Second also commented', link: `/prayer/${id}` });
    expect(JSON.stringify(heard)).not.toContain('Ada');
  });

  it('a day of a group plan: the others writing on that day are told, and only that day', async () => {
    const { runId } = await asker.call<{ runId: string }>('startGroupRun', { groupId: gid, planId: 'b_gospels-30', startDate: today() });
    const day = (d: number) => `groups/${gid}/planRuns/${runId}/days/${d}`;
    await comment(day(1), first, 'A good beginning.');
    await comment(day(2), reader, 'Already on day two.');
    await comment(day(1), second, 'It was.');
    expect(await told(first, `c_${runId}_1`, 'It was.')).toMatchObject({ type: 'comment', title: 'Sue Second also commented on day 1', link: `/groups/${gid}?tab=plans` });
    await sleep(500);
    expect((await notifications(reader.uid)).filter((x) => x.type === 'comment')).toEqual([]);
  });
});

describe('church announcements', () => {
  it('a comment tells the person who posted it and the others who commented, with a link to the church', async () => {
    const [pastor, one, two] = await Promise.all([createUser({ name: 'Pat Pastor' }), createUser({ name: 'Una One' }), createUser({ name: 'Tom Two' })]);
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Reply Church' });
    for (const u of [one, two]) await u.call('joinByInvite', { code: church.inviteCode });
    const { id } = await pastor.call<{ id: string }>('postAnnouncement', { churchId: church.id, text: 'Picnic on Saturday.' });
    const path = `churches/${church.id}/announcements/${id}`;
    await comment(path, one, 'I will bring bread.');
    expect(await told(pastor, `c_${id}`, 'I will bring bread.')).toMatchObject({ title: 'Una One commented', link: `/churches/${church.id}` });
    await comment(path, two, 'I will bring fruit.');
    expect(await told(one, `c_${id}`, 'I will bring fruit.')).toMatchObject({ title: 'Tom Two also commented', link: `/churches/${church.id}` });
    await waitFor(async () => (await db.doc(path).get()).data()!.commentCount === 2);
  });
});
