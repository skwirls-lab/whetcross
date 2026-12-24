/** §7: friends, blocking, posts, feed fan-out by audience, comments, and reactions. */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAdmin, createUser, db, exists, expectFail, friendshipId, get, ids, makeFriends, makeGroup, notifications, resetEmulators, waitFor, waitForNotification, type TestUser } from './helpers';

beforeAll(resetEmulators);

const feed = (u: TestUser) => ids(`users/${u.uid}/feed`);
const friendCount = async (u: TestUser) => (await get(`users/${u.uid}/private/memberIndex`))!.friendCount as number;
const inFeed = (u: TestUser, postId: string) => waitFor(async () => (await feed(u)).includes(postId));
const notInFeed = (u: TestUser, postId: string) => waitFor(async () => !(await feed(u)).includes(postId));
const post = async (u: TestUser, text: string, audience: { groupIds?: string[]; friends?: boolean }) => (await u.call<{ id: string }>('createPost', { kind: 'text', text, audience: { groupIds: [], churchIds: [], friends: false, ...audience } })).id;

describe('friend requests', () => {
  it('request, cancel, decline, accept', async () => {
    const [a, b] = await Promise.all([createUser({ name: 'Anna' }), createUser({ name: 'Ben' })]);
    await expectFail(a.call('sendFriendRequest', { uid: a.uid }), 'invalid-argument');
    await expectFail(a.call('sendFriendRequest', { uid: 'no-such-user' }), 'not-found');

    expect(await a.call('sendFriendRequest', { uid: b.uid })).toEqual({ status: 'requested' });
    expect(await get(`friendRequests/${a.uid}_${b.uid}`)).toMatchObject({ from: a.uid, to: b.uid, fromName: 'Anna', fromUsername: a.username, fromPhoto: null });
    expect(await waitForNotification(b.uid, 'friend_request')).toMatchObject({ id: `fr_${a.uid}`, read: false, link: '/friends' });
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(false);

    await a.call('cancelFriendRequest', { to: b.uid });
    expect(await exists(`friendRequests/${a.uid}_${b.uid}`)).toBe(false);
    await expectFail(b.call('respondFriendRequest', { from: a.uid, accept: true }), 'not-found');

    await a.call('sendFriendRequest', { uid: b.uid });
    await b.call('respondFriendRequest', { from: a.uid, accept: false });
    expect(await exists(`friendRequests/${a.uid}_${b.uid}`)).toBe(false);
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(false);
    expect(await friendCount(a)).toBe(0);

    // After a no, asking again has to wait (see 21-sturdy). Time passes.
    await expectFail(a.call('sendFriendRequest', { uid: b.uid }), 'failed-precondition');
    await db.doc(`friendAsks/${a.uid}_${b.uid}`).delete();
    await a.call('sendFriendRequest', { uid: b.uid });
    // Only the recipient can accept.
    await expectFail(a.call('respondFriendRequest', { from: a.uid, accept: true }), 'not-found');
    await b.call('respondFriendRequest', { from: a.uid, accept: true });
    const f = await get(`friendships/${friendshipId(a.uid, b.uid)}`);
    expect(f!.uids).toEqual([a.uid, b.uid].sort());
    expect(await exists(`friendRequests/${a.uid}_${b.uid}`)).toBe(false);
    expect(await friendCount(a)).toBe(1);
    expect(await friendCount(b)).toBe(1);
    expect(await waitForNotification(a.uid, 'friend_accepted')).toMatchObject({ link: `/u/${b.uid}` });
    // Asking again changes nothing.
    expect(await b.call('sendFriendRequest', { uid: a.uid })).toEqual({ status: 'friends' });
    expect(await friendCount(a)).toBe(1);
    expect(await ids('friendRequests')).toEqual([]);
  });

  it('two people asking each other become friends without a second step', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    expect(await a.call('sendFriendRequest', { uid: b.uid })).toEqual({ status: 'requested' });
    expect(await b.call('sendFriendRequest', { uid: a.uid })).toEqual({ status: 'friends' });
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(true);
    expect(await exists(`friendRequests/${a.uid}_${b.uid}`)).toBe(false);
    expect(await exists(`friendRequests/${b.uid}_${a.uid}`)).toBe(false);
    expect([await friendCount(a), await friendCount(b)]).toEqual([1, 1]);
  });

  it('needs a verified email to send a request', async () => {
    const [a, b] = await Promise.all([createUser({ verified: false }), createUser()]);
    await expectFail(a.call('sendFriendRequest', { uid: b.uid }), 'failed-precondition');
    expect(await ids('friendRequests')).toEqual([]);
  });
});

describe('feed fan-out respects the audience', () => {
  let author: TestUser, friend: TestUser, mate: TestUser, both: TestUser, stranger: TestUser;
  let gid: string;

  beforeAll(async () => {
    [author, friend, mate, both, stranger] = await Promise.all([createUser({ name: 'Author' }), createUser(), createUser(), createUser(), createUser()]);
    gid = (await makeGroup(author, [mate, both])).id;
  });

  it('validates the audience and the kind', async () => {
    await expectFail(post(author, 'To nobody', {}), 'invalid-argument');
    // A group the author is not in is dropped, which leaves no audience.
    await expectFail(post(author, 'To a group I am not in', { groupIds: ['someone-elses-group'] }), 'invalid-argument');
    await expectFail(author.call('createPost', { kind: 'text', text: '   ', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'invalid-argument');
    await expectFail(author.call('createPost', { kind: 'note', text: 'A thought', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'invalid-argument');
    await expectFail(author.call('createPost', { kind: 'milestone', text: '', milestoneId: 'nope', audience: { groupIds: [gid], churchIds: [], friends: false } }), 'not-found');
    const unverified = await createUser({ verified: false });
    await expectFail(post(unverified, 'Hello', { friends: true }), 'failed-precondition');
    expect((await db.collection('posts').where('authorUid', '==', author.uid).get()).size).toBe(0);
  });

  it('backfills recent friends-posts when a friendship starts', async () => {
    const early = await post(author, 'Posted before we were friends', { friends: true });
    const groupOnly = await post(author, 'For the group only', { groupIds: [gid] });
    await inFeed(author, early);
    expect(await feed(friend)).toEqual([]);
    await makeFriends(author, friend);
    await makeFriends(author, both);
    await inFeed(friend, early);
    await inFeed(both, early);
    expect(await feed(friend)).not.toContain(groupOnly);
  });

  it('friends-only, group-only, and both', async () => {
    const toFriends = await post(author, 'Friends only', { friends: true });
    const toGroup = await post(author, 'Group only', { groupIds: [gid, 'not-a-real-group'] });
    const toBoth = await post(author, 'Group and friends', { groupIds: [gid], friends: true });
    expect(await get(`posts/${toGroup}`)).toMatchObject({ authorUid: author.uid, authorName: 'Author', kind: 'text', text: 'Group only', groupIds: [gid], churchIds: [], friends: false, reactionCounts: {}, commentCount: 0 });

    await Promise.all([inFeed(friend, toFriends), inFeed(both, toFriends), inFeed(author, toFriends)]);
    await Promise.all([inFeed(mate, toGroup), inFeed(both, toGroup), inFeed(author, toGroup)]);
    await Promise.all([inFeed(friend, toBoth), inFeed(mate, toBoth), inFeed(both, toBoth)]);
    await waitFor(async () => expect((await ids(`groups/${gid}/feed`)).filter((x) => [toFriends, toGroup, toBoth].includes(x)).sort()).toEqual([toGroup, toBoth].sort()));

    expect(await feed(mate)).not.toContain(toFriends);
    expect(await feed(friend)).not.toContain(toGroup);
    expect(await feed(stranger)).toEqual([]);
    // Someone reached both as a friend and as a group member gets one entry.
    expect((await feed(both)).filter((x) => x === toBoth)).toHaveLength(1);
    expect(await get(`users/${both.uid}/feed/${toBoth}`)).toMatchObject({ postId: toBoth, authorUid: author.uid, groupIds: [gid], friends: true });
  });

  it('a session shared to a group the author is not in reaches nobody there', async () => {
    const other = (await makeGroup(stranger)).id;
    const id = await post(author, 'Trying another group', { groupIds: [other], friends: true });
    await inFeed(friend, id);
    expect(await get(`posts/${id}`)).toMatchObject({ groupIds: [] });
    expect(await ids(`groups/${other}/feed`)).not.toContain(id);
    expect(await feed(stranger)).not.toContain(id);
  });

  it('removing a friend prunes what was visible only through the friendship', async () => {
    const toFriends = await post(author, 'Friends only, before the unfriending', { friends: true });
    const toBoth = await post(author, 'Group and friends, before the unfriending', { groupIds: [gid], friends: true });
    const theirs = await post(both, 'From the other side', { friends: true });
    await Promise.all([inFeed(both, toFriends), inFeed(both, toBoth), inFeed(author, theirs)]);

    await both.call('removeFriend', { uid: author.uid });
    expect(await exists(`friendships/${friendshipId(author.uid, both.uid)}`)).toBe(false);
    expect(await friendCount(both)).toBe(0);
    expect(await friendCount(author)).toBe(1); // still friends with `friend`
    await notInFeed(both, toFriends);
    await notInFeed(author, theirs);
    // Still a group-mate, so the group-shared post stays.
    expect(await feed(both)).toContain(toBoth);
    // Removing twice is harmless.
    await both.call('removeFriend', { uid: author.uid });
    expect(await friendCount(author)).toBe(1);
    // New friends-only posts no longer reach them.
    const later = await post(author, 'After the unfriending', { friends: true });
    await inFeed(friend, later);
    expect(await feed(both)).not.toContain(later);
  });

  it('deleting a post removes it from every feed', async () => {
    const id = await post(author, 'Short-lived', { groupIds: [gid], friends: true });
    await Promise.all([inFeed(friend, id), inFeed(mate, id)]);
    await expectFail(stranger.call('deletePost', { postId: id }), 'permission-denied');
    await expectFail(mate.call('deletePost', { postId: id, groupId: gid }), 'permission-denied');
    await author.call('deletePost', { postId: id });
    expect(await exists(`posts/${id}`)).toBe(false);
    await Promise.all([notInFeed(friend, id), notInFeed(mate, id), notInFeed(author, id)]);
    await waitFor(async () => !(await ids(`groups/${gid}/feed`)).includes(id));
  });

  it('a group leader removes a post from their group only, and can pin one post', async () => {
    const leader = await createUser();
    await leader.call('joinByInvite', { code: (await get(`groups/${gid}/private/invite`))!.code });
    await author.call('setMemberRole', { groupId: gid, uid: leader.uid, role: 'leader' });
    const groupOnly = await post(mate, 'Group only, to be removed', { groupIds: [gid] });
    await makeFriends(mate, stranger);
    const shared = await post(mate, 'Group and friends, to be removed from the group', { groupIds: [gid], friends: true });
    const keep = await post(mate, 'Stays', { groupIds: [gid] });
    await Promise.all([inFeed(leader, groupOnly), inFeed(leader, shared), inFeed(stranger, shared), inFeed(leader, keep)]);

    await expectFail(mate.call('pinPost', { postId: keep, groupId: gid, pinned: true }), 'permission-denied');
    await leader.call('pinPost', { postId: groupOnly, groupId: gid, pinned: true });
    await leader.call('pinPost', { postId: keep, groupId: gid, pinned: true });
    expect(await get(`groups/${gid}/feed/${keep}`)).toMatchObject({ pinned: true });
    expect(await get(`groups/${gid}/feed/${groupOnly}`)).toMatchObject({ pinned: false });

    await leader.call('deletePost', { postId: groupOnly, groupId: gid });
    await leader.call('deletePost', { postId: shared, groupId: gid });
    expect(await exists(`posts/${groupOnly}`)).toBe(false);
    expect(await get(`posts/${shared}`)).toMatchObject({ groupIds: [], friends: true });
    await Promise.all([notInFeed(leader, groupOnly), notInFeed(leader, shared)]);
    await waitFor(async () => expect((await ids(`groups/${gid}/feed`)).filter((x) => [groupOnly, shared, keep].includes(x))).toEqual([keep]));
    expect(await feed(stranger)).toContain(shared);
    expect(await feed(mate)).toContain(shared);
  });
});

describe('blocking', () => {
  it('ends the friendship, hides each from the other, and prevents new contact', async () => {
    const [a, b, c] = await Promise.all([createUser({ name: 'Blocker' }), createUser({ name: 'Blocked' }), createUser()]);
    await b.call('updateProfile', { discoverable: true });
    await a.call('updateProfile', { discoverable: true });
    const gid = (await makeGroup(a, [b, c])).id;
    await makeFriends(a, b);
    await makeFriends(a, c);
    const fromA = await post(a, 'From the blocker', { friends: true });
    const fromB = await post(b, 'From the blocked', { friends: true });
    const groupFromA = await post(a, 'Blocker to the group', { groupIds: [gid] });
    await Promise.all([inFeed(b, fromA), inFeed(a, fromB), inFeed(b, groupFromA)]);
    // A pending request in the other direction from a third party is untouched.
    await expectFail(a.call('blockUser', { uid: a.uid, block: true }), 'invalid-argument');

    await a.call('blockUser', { uid: b.uid, block: true });
    expect(await get(`blocks/${a.uid}_${b.uid}`)).toMatchObject({ blocker: a.uid, blocked: b.uid });
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(false);
    expect(await friendCount(a)).toBe(1);
    expect(await friendCount(b)).toBe(0);
    // Each other's posts are gone from both home feeds, including the one shared through the common group.
    await Promise.all([notInFeed(b, fromA), notInFeed(a, fromB), notInFeed(b, groupFromA)]);

    // Hidden in search and unreachable by request, in both directions, without saying why.
    expect(await a.call('findUser', { username: b.username })).toEqual({ user: null });
    expect(await b.call('findUser', { username: a.username })).toEqual({ user: null });
    expect(await c.call('findUser', { username: b.username })).toMatchObject({ user: { uid: b.uid } });
    await expectFail(b.call('sendFriendRequest', { uid: a.uid }), 'not-found');
    await expectFail(a.call('sendFriendRequest', { uid: b.uid }), 'not-found');
    expect(await ids('friendRequests')).toEqual([]);

    // New posts do not reach the other person's home feed, by friendship or by shared group.
    const later = await post(a, 'After the block, to the group', { groupIds: [gid], friends: true });
    const laterB = await post(b, 'Blocked person to the group', { groupIds: [gid] });
    await Promise.all([inFeed(c, later), inFeed(c, laterB)]);
    expect(await feed(b)).not.toContain(later);
    expect(await feed(a)).not.toContain(laterB);

    // Unblocking allows contact again but does not restore the friendship.
    await a.call('blockUser', { uid: b.uid, block: false });
    expect(await exists(`blocks/${a.uid}_${b.uid}`)).toBe(false);
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(false);
    expect(await b.call('sendFriendRequest', { uid: a.uid })).toEqual({ status: 'requested' });
  });

  it('clears pending requests in both directions', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await b.call('sendFriendRequest', { uid: a.uid });
    await a.call('blockUser', { uid: b.uid, block: true });
    expect(await exists(`friendRequests/${b.uid}_${a.uid}`)).toBe(false);
    await expectFail(a.call('respondFriendRequest', { from: b.uid, accept: true }), 'not-found');
    expect(await exists(`friendships/${friendshipId(a.uid, b.uid)}`)).toBe(false);
  });
});

describe('comments, reactions, and shared milestones', () => {
  let author: TestUser, mate: TestUser, leader: TestUser, outsider: TestUser;
  let gid: string;
  let postId: string;

  beforeAll(async () => {
    [author, mate, leader, outsider] = await Promise.all([createUser({ name: 'Poster' }), createUser({ name: 'Commenter' }), createUser(), createUser()]);
    gid = (await makeGroup(leader, [author, mate])).id;
    postId = await post(author, 'Something to talk about', { groupIds: [gid] });
  });

  it('counts comments and tells the author', async () => {
    const comments = db.collection(`posts/${postId}/comments`);
    await comments.doc('c1').set({ authorUid: mate.uid, authorName: 'Commenter', authorPhoto: null, text: 'Thank you for sharing this.', createdAt: new Date(), editedAt: null });
    await comments.doc('c2').set({ authorUid: author.uid, authorName: 'Poster', authorPhoto: null, text: 'Glad it helped.', createdAt: new Date(), editedAt: null });
    await waitFor(async () => expect(await get(`posts/${postId}`)).toMatchObject({ commentCount: 2 }));
    const n = await waitForNotification(author.uid, 'comment');
    expect(n).toMatchObject({ id: `c_${postId}`, title: 'Commenter commented', body: 'Thank you for sharing this.', link: `/post/${postId}`, read: false });
    // Commenting on your own post is no news to you, but it is to the person you are answering (see 20-replies).
    await waitFor(async () => expect((await notifications(mate.uid)).filter((x) => x.type === 'comment')).toEqual([expect.objectContaining({ title: 'Poster also commented', body: 'Glad it helped.' })]));
    expect((await notifications(author.uid)).filter((x) => x.type === 'comment')).toHaveLength(1);

    await expectFail(outsider.call('removeComment', { path: `posts/${postId}/comments/c1` }), 'permission-denied');
    await expectFail(mate.call('removeComment', { path: `posts/${postId}/comments/c2` }), 'permission-denied');
    await expectFail(leader.call('removeComment', { path: `users/${mate.uid}` }), 'invalid-argument');
    await leader.call('removeComment', { path: `posts/${postId}/comments/c1` });
    expect(await exists(`posts/${postId}/comments/c1`)).toBe(false);
    await waitFor(async () => expect(await get(`posts/${postId}`)).toMatchObject({ commentCount: 1 }));
  });

  it('counts reactions by type, once per person', async () => {
    const reactions = db.collection(`posts/${postId}/reactions`);
    await reactions.doc(mate.uid).set({ type: 'pray', createdAt: new Date() });
    await reactions.doc(leader.uid).set({ type: 'pray', createdAt: new Date() });
    await reactions.doc(author.uid).set({ type: 'heart', createdAt: new Date() });
    await waitFor(async () => expect((await get(`posts/${postId}`))!.reactionCounts).toEqual({ pray: 2, heart: 1 }));
    expect(await waitForNotification(author.uid, 'reaction')).toMatchObject({ id: `r_${postId}`, link: `/post/${postId}` });
    // Two people reacted; the author has one (replaced) notification, not two.
    expect((await notifications(author.uid)).filter((x) => x.type === 'reaction')).toHaveLength(1);

    await reactions.doc(mate.uid).set({ type: 'fire', createdAt: new Date() });
    await waitFor(async () => expect((await get(`posts/${postId}`))!.reactionCounts).toEqual({ pray: 1, heart: 1, fire: 1 }));
    await reactions.doc(leader.uid).delete();
    await reactions.doc(author.uid).delete();
    await waitFor(async () => expect((await get(`posts/${postId}`))!.reactionCounts).toEqual({ fire: 1 }));
  });

  it('shares a milestone only when asked', async () => {
    await db.doc(`users/${author.uid}/milestones/streak-7`).set({ key: 'streak-7', title: '7-day streak', detail: '7 days in a row.', emoji: '🔥', earnedAt: new Date(), shared: false, seen: false });
    expect((await db.collection('posts').where('authorUid', '==', author.uid).where('kind', '==', 'milestone').get()).size).toBe(0);
    const { id } = await author.call<{ id: string }>('createPost', { kind: 'milestone', text: 'Thankful.', milestoneId: 'streak-7', audience: { groupIds: [gid], churchIds: [], friends: false } });
    expect(await get(`posts/${id}`)).toMatchObject({ kind: 'milestone', text: '7-day streak — Thankful.', emoji: '🔥', groupIds: [gid] });
    expect(await get(`users/${author.uid}/milestones/streak-7`)).toMatchObject({ shared: true });
    await inFeed(mate, id);
  });

  it('an admin can remove any post or comment', async () => {
    const admin = await createAdmin();
    const id = await post(author, 'Admin will remove this', { groupIds: [gid] });
    await db.doc(`posts/${id}/comments/x`).set({ authorUid: mate.uid, authorName: 'Commenter', authorPhoto: null, text: 'A comment', createdAt: new Date(), editedAt: null });
    await admin.call('removeComment', { path: `posts/${id}/comments/x` });
    expect(await exists(`posts/${id}/comments/x`)).toBe(false);
    await admin.call('deletePost', { postId: id });
    expect(await exists(`posts/${id}`)).toBe(false);
    await notInFeed(mate, id);
  });
});
