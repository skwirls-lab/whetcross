/** Friends, posts, feed fan-out, comments, and reactions (§7). */
import { z } from 'zod';
import { LIMITS, REACTIONS, audienceSchema, formatRange, idSchema, parseRangeId, rangeIdSchema, type FeedEntry, type Post, type PrayerRequest } from '@app/shared';
import { FieldValue, Timestamp, action, areFriends, commitInChunks, db, deleteQuery, ensure, fail, friendUids, friendshipId, getMemberIndex, getProfile, isBlockedEitherWay, now, type Ctx } from './core';
import { notify } from './notify';

// ---------- friends ----------

/** What is remembered about one person asking another, so that asking again and again cannot be used to pester. */
const askRef = (from: string, to: string) => db.doc(`friendAsks/${from}_${to}`);
const DAY_MS = 86400_000;
/** After a no, this long before they can be asked again. (They can always do the asking themselves.) */
const ASK_AGAIN_MS = 30 * DAY_MS;
/** A request that is taken back and sent again reaches the list each time, but makes a phone ring only this often. */
const RING_AGAIN_MS = 7 * DAY_MS;

action('sendFriendRequest', z.object({ uid: idSchema }), { verified: true, rate: [40, 86400] }, async (ctx, d) => {
  ensure(d.uid !== ctx.uid, 'invalid-argument', 'That is you.');
  const [me, them, idx] = await Promise.all([getProfile(ctx.uid), getProfile(d.uid), getMemberIndex(ctx.uid)]);
  ensure(them, 'not-found', 'That person could not be found.');
  ensure(!(await isBlockedEitherWay(ctx.uid, d.uid)), 'not-found', 'That person could not be found.');
  ensure(idx.friendCount < LIMITS.friendsMax, 'failed-precondition', `You can have up to ${LIMITS.friendsMax} friends.`);
  if (await areFriends(ctx.uid, d.uid)) return { status: 'friends' };
  // If they already asked me, accept instead of creating a mirror request.
  if ((await db.doc(`friendRequests/${d.uid}_${ctx.uid}`).get()).exists) {
    await acceptFriend(ctx.uid, d.uid);
    return { status: 'friends' };
  }
  const request = db.doc(`friendRequests/${ctx.uid}_${d.uid}`);
  // Already waiting for an answer: asking twice is not news.
  if ((await request.get()).exists) return { status: 'requested' };
  const past = (await askRef(ctx.uid, d.uid).get()).data() as { rangAt?: Timestamp; declinedAt?: Timestamp } | undefined;
  const since = (t?: Timestamp) => (t ? Date.now() - t.toMillis() : Infinity);
  ensure(since(past?.declinedAt) > ASK_AGAIN_MS, 'failed-precondition', 'You asked them not long ago. Give it a few weeks, or let them add you.');
  const silent = since(past?.rangAt) < RING_AGAIN_MS;
  await request.set({ from: ctx.uid, to: d.uid, fromName: me!.displayName, fromUsername: me!.username, fromPhoto: me!.photoURL, createdAt: now() });
  if (!silent) await askRef(ctx.uid, d.uid).set({ from: ctx.uid, to: d.uid, rangAt: now(), expiresAt: Timestamp.fromMillis(Date.now() + ASK_AGAIN_MS) });
  await notify(d.uid, { type: 'friend_request', title: 'Friend request', body: `${me!.displayName} would like to be friends.`, link: '/friends', pref: 'friends', tag: `fr_${ctx.uid}`, silent });
  return { status: 'requested' };
});

async function backfillFriendFeed(viewer: string, author: string) {
  const posts = await db.collection('posts').where('authorUid', '==', author).where('friends', '==', true).orderBy('createdAt', 'desc').limit(20).get();
  await commitInChunks(posts.docs.map((p) => (b) => b.set(db.doc(`users/${viewer}/feed/${p.id}`), feedEntry(p.id, p.data() as Post), { merge: true })));
}

/** A friend request that has been answered or withdrawn no longer needs its notice in the recipient's inbox. */
export const clearFriendRequestNotice = (from: string, to: string) => db.doc(`users/${to}/notifications/fr_${from}`).delete().catch(() => {});

async function acceptFriend(me: string, other: string) {
  const fid = friendshipId(me, other);
  const created = await db.runTransaction(async (tx) => {
    const ref = db.doc(`friendships/${fid}`);
    if ((await tx.get(ref)).exists) return false;
    tx.set(ref, { uids: [me, other].sort(), createdAt: now() });
    tx.delete(db.doc(`friendRequests/${other}_${me}`));
    tx.delete(db.doc(`friendRequests/${me}_${other}`));
    for (const u of [me, other]) tx.set(db.doc(`users/${u}/private/memberIndex`), { friendCount: FieldValue.increment(1) }, { merge: true });
    return true;
  });
  await Promise.all([clearFriendRequestNotice(other, me), clearFriendRequestNotice(me, other), askRef(other, me).delete(), askRef(me, other).delete()]);
  if (!created) return;
  await Promise.all([backfillFriendFeed(me, other), backfillFriendFeed(other, me)]);
  const p = await getProfile(me);
  await notify(other, { type: 'friend_accepted', title: 'You have a new friend', body: `${p?.displayName ?? 'Someone'} accepted your friend request.`, link: `/u/${me}`, pref: 'friends' });
}

action('respondFriendRequest', z.object({ from: idSchema, accept: z.boolean() }), { rate: [120, 3600] }, async (ctx, d) => {
  const ref = db.doc(`friendRequests/${d.from}_${ctx.uid}`);
  ensure((await ref.get()).exists, 'not-found', 'That request is no longer there.');
  if (!d.accept) {
    await ref.delete();
    await askRef(d.from, ctx.uid).set({ from: d.from, to: ctx.uid, declinedAt: now(), expiresAt: Timestamp.fromMillis(Date.now() + ASK_AGAIN_MS) }, { merge: true });
    return void (await clearFriendRequestNotice(d.from, ctx.uid));
  }
  await acceptFriend(ctx.uid, d.from);
});

action('cancelFriendRequest', z.object({ to: idSchema }), {}, async (ctx, d) => {
  await db.doc(`friendRequests/${ctx.uid}_${d.to}`).delete();
  await clearFriendRequestNotice(ctx.uid, d.to);
});

export async function pruneFeedAfterLosingAccess(viewer: string, where: FirebaseFirestore.Query) {
  const idx = await getMemberIndex(viewer);
  const snap = await where.get();
  const ops: ((b: FirebaseFirestore.WriteBatch) => void)[] = [];
  for (const d of snap.docs) {
    const e = d.data() as FeedEntry & { groupIds?: string[]; churchIds?: string[]; friends?: boolean };
    const viaGroup = (e.groupIds ?? []).some((g) => idx.groupIds.includes(g)) || (e.churchIds ?? []).some((c) => (idx.churchIds ?? []).includes(c));
    const viaFriend = e.friends && e.authorUid !== 'system' && (await areFriends(viewer, e.authorUid));
    if (!viaGroup && !viaFriend && e.authorUid !== viewer) ops.push((b) => b.delete(d.ref));
  }
  await commitInChunks(ops);
}

action('removeFriend', z.object({ uid: idSchema }), {}, async (ctx, d) => {
  const ref = db.doc(`friendships/${friendshipId(ctx.uid, d.uid)}`);
  const removed = await db.runTransaction(async (tx) => {
    if (!(await tx.get(ref)).exists) return false;
    tx.delete(ref);
    for (const u of [ctx.uid, d.uid]) tx.set(db.doc(`users/${u}/private/memberIndex`), { friendCount: FieldValue.increment(-1) }, { merge: true });
    return true;
  });
  if (!removed) return;
  await pruneFeedAfterLosingAccess(ctx.uid, db.collection(`users/${ctx.uid}/feed`).where('authorUid', '==', d.uid));
  await pruneFeedAfterLosingAccess(d.uid, db.collection(`users/${d.uid}/feed`).where('authorUid', '==', ctx.uid));
});

// ---------- posts ----------

/** Keeps only the groups the author actually belongs to, and never lets a post target churches directly. */
export async function cleanAudience(uid: string, a: { groupIds: string[]; friends: boolean }) {
  const idx = await getMemberIndex(uid);
  return { groupIds: [...new Set(a.groupIds)].filter((g) => idx.groupIds.includes(g)), churchIds: [] as string[], friends: a.friends };
}

action(
  'createPost',
  z.object({
    kind: z.enum(['text', 'note', 'milestone', 'discussion']),
    text: z.string().trim().max(LIMITS.postTextMax),
    ref: rangeIdSchema.nullish(),
    milestoneId: idSchema.nullish(),
    audience: audienceSchema,
  }),
  { verified: true, rate: [40, 3600] },
  async (ctx, d) => {
    // A discussion is a conversation inside a group, so it never goes to friends.
    const audience = await cleanAudience(ctx.uid, d.kind === 'discussion' ? { ...d.audience, friends: false } : d.audience);
    if (d.kind === 'discussion') ensure(audience.groupIds.length, 'invalid-argument', 'Choose a group to ask.');
    ensure(audience.groupIds.length || audience.friends, 'invalid-argument', 'Choose at least one group, or friends, to share with.');
    const profile = (await getProfile(ctx.uid))!;
    let text = d.text;
    let emoji: string | null = null;
    if (d.kind === 'milestone') {
      const m = await db.doc(`users/${ctx.uid}/milestones/${d.milestoneId}`).get();
      ensure(m.exists, 'not-found', 'That milestone could not be found.');
      emoji = m.data()!.emoji;
      text = [m.data()!.title, d.text].filter(Boolean).join(' — ');
      await m.ref.update({ shared: true });
    } else if (d.kind === 'note') {
      ensure(d.ref, 'invalid-argument', 'A note needs a verse reference.');
    } else ensure(text, 'invalid-argument', d.kind === 'discussion' ? 'Write your question.' : 'Write something to share.');
    const ref = await db.collection('posts').add({ authorUid: ctx.uid, authorName: profile.displayName, authorPhoto: profile.photoURL, kind: d.kind, text, ref: d.ref ?? null, emoji, ...audience, reactionCounts: {}, commentCount: 0, createdAt: now(), updatedAt: now() });
    return { id: ref.id };
  },
);

export async function canModerateGroup(ctx: Ctx, gid: string): Promise<boolean> {
  if (ctx.admin) return true;
  const m = await db.doc(`groups/${gid}/members/${ctx.uid}`).get();
  return m.exists && ['owner', 'leader'].includes(m.data()!.role);
}

action('deletePost', z.object({ postId: idSchema, groupId: idSchema.optional() }), {}, async (ctx, d) => {
  const ref = db.doc(`posts/${d.postId}`);
  const snap = await ref.get();
  if (!snap.exists) return;
  const post = snap.data() as Post;
  if (post.authorUid === ctx.uid || ctx.admin) {
    // Deleting a session's post means "stop sharing it", so the session becomes private too.
    if (post.kind === 'session') await db.doc(`sessions/${d.postId.replace(/^s_/, '')}`).update({ groupIds: [], friends: false }).catch(() => {});
    return void (await db.recursiveDelete(ref));
  }
  // A group leader removes the post from their group only.
  ensure(d.groupId && post.groupIds.includes(d.groupId) && (await canModerateGroup(ctx, d.groupId)), 'permission-denied', 'You cannot remove this post.');
  const groupIds = post.groupIds.filter((g) => g !== d.groupId);
  if (post.kind === 'session') await db.doc(`sessions/${d.postId.replace(/^s_/, '')}`).update({ groupIds }).catch(() => {});
  if (!groupIds.length && !post.friends) await db.recursiveDelete(ref);
  else await ref.update({ groupIds, updatedAt: now() });
});

action('pinPost', z.object({ postId: idSchema, groupId: idSchema, pinned: z.boolean() }), {}, async (ctx, d) => {
  ensure(await canModerateGroup(ctx, d.groupId), 'permission-denied', 'Only group leaders can pin posts.');
  const entry = db.doc(`groups/${d.groupId}/feed/${d.postId}`);
  ensure((await entry.get()).exists, 'not-found', 'That post is not in this group.');
  if (d.pinned) await deleteQueryUpdate(db.collection(`groups/${d.groupId}/feed`).where('pinned', '==', true));
  await entry.update({ pinned: d.pinned });
});

async function deleteQueryUpdate(q: FirebaseFirestore.Query) {
  const snap = await q.get();
  await commitInChunks(snap.docs.map((doc) => (b) => b.update(doc.ref, { pinned: false })));
}

const feedEntry = (postId: string, p: Post) => ({ postId, kind: p.kind, authorUid: p.authorUid, createdAt: p.createdAt ?? now(), groupIds: p.groupIds ?? [], churchIds: p.churchIds ?? [], friends: Boolean(p.friends) });

async function audienceUsers(p: Post): Promise<Set<string>> {
  const users = new Set<string>();
  if (p.authorUid !== 'system') users.add(p.authorUid);
  if (p.friends && p.authorUid !== 'system') for (const f of await friendUids(p.authorUid)) users.add(f);
  for (const g of p.groupIds ?? []) for (const m of (await db.collection(`groups/${g}/members`).select().get()).docs) users.add(m.id);
  // Only answered-prayer posts reach a church, and only the church the request was shared with.
  for (const c of p.churchIds ?? []) for (const m of (await db.collection(`churches/${c}/members`).select().limit(2000).get()).docs) users.add(m.id);
  if (p.authorUid !== 'system') {
    const [a, b] = await Promise.all([db.collection('blocks').where('blocker', '==', p.authorUid).get(), db.collection('blocks').where('blocked', '==', p.authorUid).get()]);
    for (const d of a.docs) users.delete(d.data().blocked);
    for (const d of b.docs) users.delete(d.data().blocker);
  }
  return users;
}

/** Firestore trigger body for posts/{id}: keeps the group and home feeds in step with the post's audience. */
export async function onPostWritten(postId: string, before: Post | undefined, after: Post | undefined) {
  const same = before && after && JSON.stringify([before.groupIds, before.churchIds ?? [], before.friends]) === JSON.stringify([after.groupIds, after.churchIds ?? [], after.friends]);
  if (same) return;
  const [was, is] = await Promise.all([before ? audienceUsers(before) : new Set<string>(), after ? audienceUsers(after) : new Set<string>()]);
  const ops: ((b: FirebaseFirestore.WriteBatch) => void)[] = [];
  const groupsBefore = new Set(before?.groupIds ?? []);
  const groupsAfter = new Set(after?.groupIds ?? []);
  for (const g of groupsBefore) if (!groupsAfter.has(g)) ops.push((b) => b.delete(db.doc(`groups/${g}/feed/${postId}`)));
  for (const u of was) if (!is.has(u)) ops.push((b) => b.delete(db.doc(`users/${u}/feed/${postId}`)));
  if (after) {
    const entry = feedEntry(postId, after);
    for (const g of groupsAfter) ops.push((b) => b.set(db.doc(`groups/${g}/feed/${postId}`), entry, { merge: true }));
    for (const u of is) ops.push((b) => b.set(db.doc(`users/${u}/feed/${postId}`), entry, { merge: true }));
  }
  await commitInChunks(ops);

  if (!before && after && after.authorUid !== 'system') {
    const others = [...is].filter((u) => u !== after.authorUid).slice(0, 200);
    if (after.kind === 'discussion') {
      // A question is asked of the group, so the group hears about it unless a member has turned these off.
      const r = after.ref ? parseRangeId(after.ref) : null;
      const title = r ? `${after.authorName} asked about ${formatRange(r, { short: true })}` : `${after.authorName} asked the group`;
      await Promise.all(others.map((u) => notify(u, { type: 'group_discussion', title, body: after.text.slice(0, 140), link: `/post/${postId}`, pref: 'groupTalk', tag: `post_${postId}` })));
      return;
    }
    // Opt-in "new post in my group" pushes. Off by default to keep things quiet.
    const what = after.kind === 'session' && after.session?.passages?.length ? `read ${after.session.passages.map((p) => parseRangeId(p)).filter((r) => r !== null).map((r) => formatRange(r, { short: true })).join('; ')}` : 'shared something';
    await Promise.all(others.map((u) => notify(u, { type: 'group_post', title: after.authorName, body: `${after.authorName} ${what}.`, link: `/post/${postId}`, pref: 'groupPosts', optIn: true, tag: `post_${postId}` })));
  }
}

// ---------- comments and reactions ----------

export type Commentable = 'posts' | 'prayerRequests';

/** How many of the latest comments are looked through for people to tell. */
const CONVERSATION_LOOKBACK = 100;

/**
 * Tells everyone who has already written in a conversation about a new comment in it, so that a reply to a reply is
 * heard. Not the person who wrote it, not anyone told already, not across a block, and not someone who can no longer
 * see the conversation. One notice for each conversation, replaced as it goes on.
 */
async function tellConversation(comments: FirebaseFirestore.CollectionReference, created: { authorUid: string; authorName: string; text: string }, n: { title: string; link: string; tag: string; about?: string; told: (string | null | undefined)[]; canSee: (uid: string) => Promise<boolean> }) {
  const recent = await comments.orderBy('createdAt', 'desc').limit(CONVERSATION_LOOKBACK).select('authorUid').get();
  const others = new Set(recent.docs.map((d) => d.data().authorUid as string | null).filter((u): u is string => Boolean(u)));
  for (const u of [created.authorUid, ...n.told]) if (u) others.delete(u);
  await Promise.all(
    [...others].map(async (u) => {
      if ((await isBlockedEitherWay(u, created.authorUid)) || !(await n.canSee(u))) return;
      await notify(u, { type: 'comment', title: n.title, body: created.text.slice(0, 140), link: n.link, pref: 'reactions', tag: n.tag, about: n.about });
    }),
  );
}

/** A comment that was removed is not left standing in the notices it made. A later comment has already replaced it there. */
async function forgetNotices(comments: FirebaseFirestore.CollectionReference, tag: string, path: string, others: (string | null | undefined)[]) {
  const recent = await comments.orderBy('createdAt', 'desc').limit(CONVERSATION_LOOKBACK).select('authorUid').get();
  const people = new Set([...others, ...recent.docs.map((d) => d.data().authorUid as string | null)].filter((u): u is string => Boolean(u)));
  await Promise.all(
    [...people].map(async (u) => {
      const ref = db.doc(`users/${u}/notifications/${tag}`);
      if ((await ref.get()).data()?.about === path) await ref.delete();
    }),
  );
}

const isMember = async (path: string) => (await db.doc(path).get()).exists;

/** Recounts comments under a parent and tells its author and the rest of the conversation about a new one. Counting keeps replays harmless. */
export async function onCommentWritten(parentPath: string, created: { authorUid: string; authorName: string; text: string } | null, comment?: { path: string; data: { authorUid?: string; authorName?: string; authorPhoto?: string | null } | undefined; removed?: boolean }) {
  // The name and photo on a comment come from the client. Replace them with the author's real ones if they differ
  // (the corrected write runs this again, finds them equal, and stops).
  if (comment?.data?.authorUid) {
    const p = await getProfile(comment.data.authorUid);
    if (p && (comment.data.authorName !== p.displayName || (comment.data.authorPhoto ?? null) !== (p.photoURL ?? null))) {
      await db.doc(comment.path).update({ authorName: p.displayName, authorPhoto: p.photoURL ?? null }).catch(() => {});
      if (created) created = { ...created, authorName: p.displayName };
    }
  }
  const parent = db.doc(parentPath);
  // A plan day's discussion has no document of its own to count on; everyone in it is there through the group.
  const planDay = /^groups\/([\w-]+)\/planRuns\/([\w-]+)\/days\/(\d+)$/.exec(parentPath);
  if (planDay) {
    const [, gid, rid, day] = planDay as unknown as [string, string, string, string];
    if (comment?.removed) await forgetNotices(parent.collection('comments'), `c_${rid}_${day}`, comment.path, []);
    if (created) await tellConversation(parent.collection('comments'), created, { title: `${created.authorName} also commented on day ${day}`, link: `/groups/${gid}?tab=plans`, tag: `c_${rid}_${day}`, about: comment?.path, told: [], canSee: (u) => isMember(`groups/${gid}/members/${u}`) });
    return;
  }
  const snap = await parent.get();
  if (!snap.exists) return;
  const count = (await parent.collection('comments').count().get()).data().count;
  const patch: Record<string, unknown> = { commentCount: count };
  if (parentPath.startsWith('prayerRequests/') && created) patch.lastActivityAt = now();
  // Deleted while this was running: there is nothing left to count on, and nobody to tell.
  const there = await parent.update(patch).then(() => true, (e: { code?: number | string }) => {
    if (e.code === 5 || e.code === 'not-found') return false;
    throw e;
  });
  if (!there || (!created && !comment?.removed)) return;

  const data = snap.data()!;
  const church = /^churches\/([\w-]+)\//.exec(parentPath)?.[1];
  let owner = data.authorUid as string | null | undefined;
  if (!owner && parentPath.startsWith('prayerRequests/')) owner = (await parent.collection('private').doc('author').get()).data()?.uid as string | undefined;
  const link = parentPath.startsWith('posts/') ? `/post/${parent.id}` : church ? `/churches/${church}` : `/prayer/${parent.id}`;
  const tag = `c_${parent.id}`;
  if (!created) return forgetNotices(parent.collection('comments'), tag, comment!.path, [owner]);
  const discussion = data.kind === 'discussion';
  if (owner && owner !== 'system' && owner !== created.authorUid) {
    await notify(owner, { type: 'comment', title: discussion ? `${created.authorName} answered your question` : `${created.authorName} commented`, body: created.text.slice(0, 140), link, pref: 'reactions', tag, about: comment?.path });
  }
  const canSee = async (u: string): Promise<boolean> => {
    if (church) return isMember(`churches/${church}/members/${u}`);
    if (parentPath.startsWith('prayerRequests/')) return (await import('./prayer')).canSeePrayer(u, data as PrayerRequest, owner ?? null);
    const idx = await getMemberIndex(u);
    if (((data.groupIds as string[] | undefined) ?? []).some((g) => idx.groupIds.includes(g)) || ((data.churchIds as string[] | undefined) ?? []).some((c) => (idx.churchIds ?? []).includes(c))) return true;
    return Boolean(data.friends && owner && (await areFriends(u, owner)));
  };
  await tellConversation(parent.collection('comments'), created, { title: discussion ? `${created.authorName} also replied` : `${created.authorName} also commented`, link, tag, about: comment?.path, told: [owner], canSee });
}

/** Where a user's own record of one reaction lives. Reaction documents carry no uid field to search by. */
export const reactedRef = (uid: string, parentPath: string) => db.doc(`users/${uid}/reacted/${parentPath.replace(/\//g, '__')}`);

export async function onReactionWritten(parentPath: string, created: { uid: string; type: string } | null, who?: { uid: string; exists: boolean }) {
  const ref = db.doc(parentPath);
  // Keep the reactor's own list of what they reacted to, so the reactions can be removed with their account.
  if (who) {
    if (!who.exists) await reactedRef(who.uid, parentPath).delete();
    else if ((await db.doc(`users/${who.uid}`).get()).exists) await reactedRef(who.uid, parentPath).set({ path: `${parentPath}/reactions/${who.uid}`, at: now() });
  }
  const snap = await ref.get();
  if (!snap.exists) return;
  const all = await ref.collection('reactions').get();
  const counts: Record<string, number> = {};
  for (const d of all.docs) {
    const t = d.data().type as string;
    if ((REACTIONS as readonly string[]).includes(t)) counts[t] = (counts[t] ?? 0) + 1;
  }
  await ref.update({ reactionCounts: counts });
  if (!parentPath.startsWith('posts/')) return;
  const postId = ref.id;
  const owner = (snap.data() as Post).authorUid;
  if (created && owner !== 'system' && owner !== created.uid) {
    const p = await getProfile(created.uid);
    await notify(owner, { type: 'reaction', title: 'Someone encouraged you', body: `${p?.displayName ?? 'A friend'} reacted to your post.`, link: `/post/${postId}`, pref: 'reactions', tag: `r_${postId}` });
  }
}

/** Someone else's comment is removed by the person whose post or request it is under, a leader or church admin, or an administrator. Authors delete their own directly. */
action('removeComment', z.object({ path: z.string().max(400) }), {}, async (ctx, d) => {
  const m = /^(posts|prayerRequests)\/([\w-]+)\/comments\/([\w-]+)$/.exec(d.path) ?? /^(churches)\/([\w-]+)\/announcements\/[\w-]+\/comments\/[\w-]+$/.exec(d.path) ?? /^(groups)\/([\w-]+)\/planRuns\/[\w-]+\/days\/\d+\/comments\/[\w-]+$/.exec(d.path);
  ensure(m, 'invalid-argument', 'Unknown comment.');
  let allowed = ctx.admin;
  if (!allowed && m[1] === 'groups') allowed = await canModerateGroup(ctx, m[2]!);
  if (!allowed && m[1] === 'churches') allowed = (await db.doc(`churches/${m[2]}/members/${ctx.uid}`).get()).data()?.role === 'admin';
  if (!allowed && (m[1] === 'posts' || m[1] === 'prayerRequests')) {
    const parent = (await db.doc(`${m[1]}/${m[2]}`).get()).data();
    const author = m[1] === 'posts' ? parent?.authorUid : (await db.doc(`prayerRequests/${m[2]}/private/author`).get()).data()?.uid;
    allowed = Boolean(author) && author === ctx.uid;
    for (const g of (parent?.groupIds ?? []) as string[]) if (await canModerateGroup(ctx, g)) allowed = true;
  }
  if (!allowed) fail('permission-denied', 'You cannot remove this comment.');
  await db.doc(d.path).delete();
});

export { deleteQuery };
