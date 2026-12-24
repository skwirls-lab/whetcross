/** §14.1: in-app notification records for the key events, tags, preferences, and device tokens. */
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultSettings, withSettingsDefaults } from '@app/shared';
import { Timestamp, createUser, db, exists, get, ids, makeFriends, makeGroup, notifications, resetEmulators, sleep, waitFor, waitForNotification, type TestUser } from './helpers';

let owner: TestUser, member: TestUser, third: TestUser;
let gid: string;

const aud = (over: { groupIds?: string[]; friends?: boolean } = {}) => ({ groupIds: [], churchIds: [], friends: false, ...over });
const post = async (u: TestUser, text: string, audience = aud({ groupIds: [gid] })) => (await u.call<{ id: string }>('createPost', { kind: 'text', text, audience })).id;
const comment = (path: string, u: TestUser, text: string, id: string) => db.doc(`${path}/comments/${id}`).set({ authorUid: u.uid, authorName: u.name, authorPhoto: null, text, createdAt: new Date(), editedAt: null });
const setPrefs = (u: TestUser, prefs: Record<string, unknown>) => db.doc(`users/${u.uid}/private/settings`).update(Object.fromEntries(Object.entries(prefs).map(([k, v]) => [`notifications.${k}`, v])));
const byId = async (u: TestUser, id: string) => (await notifications(u.uid)).find((n) => n.id === id);

beforeAll(async () => {
  await resetEmulators();
  [owner, member, third] = await Promise.all([createUser({ name: 'Olive Owner' }), createUser({ name: 'Mark Member' }), createUser({ name: 'Theo Third' })]);
  gid = (await makeGroup(owner, [member, third])).id;
});

describe('notification records', () => {
  it('have the same shape everywhere: type, title, body, link, unread, and a time', async () => {
    const [a, b] = await Promise.all([createUser({ name: 'Anna Asker' }), createUser()]);
    await a.call('sendFriendRequest', { uid: b.uid });
    const n = await waitForNotification(b.uid, 'friend_request');
    expect(Object.keys(n).sort()).toEqual(['body', 'createdAt', 'id', 'link', 'read', 'title', 'type']);
    expect(n).toMatchObject({ id: `fr_${a.uid}`, type: 'friend_request', title: 'Friend request', body: 'Anna Asker would like to be friends.', link: '/friends', read: false });
    expect(n.createdAt).toBeInstanceOf(Timestamp);
    expect(Math.abs(n.createdAt.toMillis() - Date.now())).toBeLessThan(60_000);
  });

  it('a friend request notice goes away once the request is answered; acceptance tells the asker', async () => {
    const [a, b, c] = await Promise.all([createUser(), createUser({ name: 'Beth Accepts' }), createUser()]);
    await a.call('sendFriendRequest', { uid: b.uid });
    await a.call('sendFriendRequest', { uid: c.uid });
    expect(await exists(`users/${b.uid}/notifications/fr_${a.uid}`)).toBe(true);
    await b.call('respondFriendRequest', { from: a.uid, accept: true });
    expect(await exists(`users/${b.uid}/notifications/fr_${a.uid}`)).toBe(false);
    expect(await waitForNotification(a.uid, 'friend_accepted')).toMatchObject({ title: 'You have a new friend', body: 'Beth Accepts accepted your friend request.', link: `/u/${b.uid}`, read: false });
    await c.call('respondFriendRequest', { from: a.uid, accept: false });
    expect(await exists(`users/${c.uid}/notifications/fr_${a.uid}`)).toBe(false);
    // A declined request tells the asker nothing.
    expect((await notifications(a.uid)).filter((n) => n.type === 'friend_accepted')).toHaveLength(1);
    // A withdrawn request takes its notice with it too.
    const d = await createUser();
    await a.call('sendFriendRequest', { uid: d.uid });
    await a.call('cancelFriendRequest', { to: d.uid });
    expect(await ids(`users/${d.uid}/notifications`)).toEqual([]);
  });

  it('group events: someone joining tells the leaders; a request to join is one notice however often it is made', async () => {
    const joiner = await createUser({ name: 'Jo Joiner' });
    const g = await makeGroup(owner, [joiner]);
    expect((await notifications(owner.uid)).find((n) => n.type === 'group_join' && n.link === `/groups/${g.id}?tab=members`)).toMatchObject({ body: 'Jo Joiner joined the group.', read: false });
    expect((await notifications(joiner.uid)).filter((n) => n.type === 'group_join')).toEqual([]);

    await owner.call('updateGroup', { groupId: g.id, approveJoins: true });
    const asker = await createUser({ name: 'Ash Asker' });
    await asker.call('joinByInvite', { code: g.inviteCode });
    await asker.call('joinByInvite', { code: g.inviteCode });
    const asks = (await notifications(owner.uid)).filter((n) => n.type === 'join_request');
    expect(asks).toEqual([expect.objectContaining({ id: `jr_${g.id}_${asker.uid}`, body: 'Ash Asker asked to join.' })]);
    await owner.call('respondJoinRequest', { groupId: g.id, uid: asker.uid, accept: true });
    expect(await waitForNotification(asker.uid, 'join_accepted')).toMatchObject({ body: 'You have been added to the group.', link: `/groups/${g.id}` });
  });

  it('comments and reactions tell the author, once per post, and never about their own', async () => {
    const id = await post(owner, 'A post to respond to');
    await comment(`posts/${id}`, member, 'First comment', 'c1');
    await waitFor(async () => expect(await byId(owner, `c_${id}`)).toMatchObject({ type: 'comment', title: 'Mark Member commented', body: 'First comment', link: `/post/${id}`, read: false }));
    await db.doc(`users/${owner.uid}/notifications/c_${id}`).update({ read: true });
    await comment(`posts/${id}`, third, 'Second comment', 'c2');
    // The same tag: the earlier record is replaced (and is unread again), not added to.
    await waitFor(async () => expect(await byId(owner, `c_${id}`)).toMatchObject({ title: 'Theo Third commented', body: 'Second comment', read: false }));
    expect((await notifications(owner.uid)).filter((n) => n.type === 'comment')).toHaveLength(1);

    await db.doc(`posts/${id}/reactions/${member.uid}`).set({ type: 'heart', createdAt: new Date() });
    await waitFor(async () => expect(await byId(owner, `r_${id}`)).toMatchObject({ type: 'reaction', title: 'Someone encouraged you', body: 'Mark Member reacted to your post.', link: `/post/${id}` }));

    await comment(`posts/${id}`, owner, 'Replying on my own post', 'c3');
    await db.doc(`posts/${id}/reactions/${owner.uid}`).set({ type: 'amen', createdAt: new Date() });
    await waitFor(async () => expect(await get(`posts/${id}`)).toMatchObject({ commentCount: 3, reactionCounts: { heart: 1, amen: 1 } }));
    expect(await byId(owner, `c_${id}`)).toMatchObject({ body: 'Second comment' });
    // Someone who commented hears what others add (see 20-replies), once for the post, and never their own words back.
    await waitFor(async () => expect((await notifications(member.uid)).filter((n) => ['comment', 'reaction'].includes(n.type))).toEqual([expect.objectContaining({ id: `c_${id}`, title: 'Olive Owner also commented', body: 'Replying on my own post' })]));
  });

  it('prayer: a new request tells the group, "I prayed" tells the asker, an answer tells those who prayed', async () => {
    const { id } = await owner.call<{ id: string }>('createPrayer', { text: 'For wisdom this week.', audience: aud({ groupIds: [gid] }) });
    for (const u of [member, third]) expect(await byId(u, `pr_${id}`)).toMatchObject({ type: 'prayer_request', title: 'Olive Owner asked for prayer', body: 'For wisdom this week.', link: `/prayer/${id}` });
    expect(await byId(owner, `pr_${id}`)).toBeUndefined();
    await member.call('prayFor', { id });
    expect(await byId(owner, `prayed_${id}`)).toMatchObject({ type: 'prayed', title: 'Someone prayed for you', body: 'Your request was prayed for.' });
    await third.call('prayFor', { id });
    expect(await byId(owner, `prayed_${id}`)).toMatchObject({ body: 'Your request has been prayed for 2 times.' });
    await owner.call('markPrayerAnswered', { id, note: 'Thank you all.' });
    for (const u of [member, third]) expect(await byId(u, `pa_${id}`)).toMatchObject({ type: 'prayer_answered', title: 'A prayer you prayed was answered', body: 'Thank you all.' });
  });
});

describe('preferences', () => {
  it('defaults: the daily reminder is on, new-post notices are off (§14.1)', () => {
    expect(defaultSettings().notifications).toMatchObject({ dailyReminder: true, planReminder: true, reactions: true, prayer: true, nudges: true, friends: true, groupProgress: true, groupTalk: true, partners: true, groupPosts: false, groupDigest: false, verseOfDay: false, quietStart: null, quietEnd: null });
    // Settings saved before a preference existed pick the default up.
    expect(withSettingsDefaults({ notifications: { nudges: false } as never }).notifications).toMatchObject({ dailyReminder: true, nudges: false });
  });

  it('new posts in a group notify only the members who asked for that, and never the author', async () => {
    await setPrefs(member, { groupPosts: true });
    const id = await post(owner, 'Something new for the group');
    await waitFor(async () => expect(await byId(member, `post_${id}`)).toMatchObject({ type: 'group_post', title: 'Olive Owner', body: 'Olive Owner shared something.', link: `/post/${id}`, read: false }));
    // By then the fan-out has run for everyone: the others have the post in their feed but no notice.
    await waitFor(async () => (await ids(`users/${third.uid}/feed`)).includes(id));
    await sleep(500);
    expect(await byId(third, `post_${id}`)).toBeUndefined();
    expect(await byId(owner, `post_${id}`)).toBeUndefined();

    await setPrefs(member, { groupPosts: false });
    const next = await post(owner, 'And another');
    await waitFor(async () => (await ids(`users/${member.uid}/feed`)).includes(next));
    await sleep(500);
    expect(await byId(member, `post_${next}`)).toBeUndefined();
  });

  it('turning a push preference off keeps the in-app record: the list is still complete', async () => {
    await setPrefs(owner, { reactions: false, prayer: false });
    const id = await post(owner, 'Quietly posted');
    await comment(`posts/${id}`, member, 'Still recorded', 'c1');
    await waitFor(async () => expect(await byId(owner, `c_${id}`)).toMatchObject({ type: 'comment', body: 'Still recorded', read: false }));
    await setPrefs(owner, { reactions: true, prayer: true });
  });

  it('quiet hours hold back the push, not the record', async () => {
    await setPrefs(owner, { quietStart: 0, quietEnd: 1439 });
    const id = await post(owner, 'Posted before bed');
    await comment(`posts/${id}`, member, 'Sleep well', 'c1');
    await waitFor(async () => expect(await byId(owner, `c_${id}`)).toMatchObject({ body: 'Sleep well' }));
    await setPrefs(owner, { quietStart: null, quietEnd: null });
  });

  it('nudges: recorded for the recipient, unless they turned nudges off, in which case nothing is', async () => {
    expect(await owner.call('sendNudge', { groupId: gid, uid: member.uid, kind: 'praying' })).toEqual({ delivered: true });
    expect(await waitForNotification(member.uid, 'nudge')).toMatchObject({ title: 'Olive Owner is praying for you today', body: 'You are not walking alone.', link: `/groups/${gid}` });
    await setPrefs(third, { nudges: false });
    expect(await owner.call('sendNudge', { groupId: gid, uid: third.uid, kind: 'cheering' })).toEqual({ delivered: false });
    await sleep(300);
    expect((await notifications(third.uid)).filter((n) => n.type === 'nudge')).toEqual([]);
  });
});

describe('device tokens', () => {
  it('are the client\'s to write; notifying (no push is sent from the emulator) leaves them alone', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const device = { token: 'fcm-registration-token', platform: 'web', updatedAt: Timestamp.now() };
    await db.doc(`users/${b.uid}/devices/d1`).set(device);
    await makeFriends(b, a);
    await a.call('sendFriendRequest', { uid: b.uid }); // already friends: nothing new
    await waitForNotification(b.uid, 'friend_accepted');
    expect(await get(`users/${b.uid}/devices/d1`)).toEqual(device);
    // Stale tokens are pruned by the daily job and dead ones after a failed send; neither runs in the emulator.
  });
});
