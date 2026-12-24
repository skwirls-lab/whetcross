/** Groups: creation, invites, roles, membership, nudges (§8). */
import { z } from 'zod';
import { COLOR_CHOICES, LIMITS, emptyGroupTotals, idSchema, timeZoneSchema, toLocalDate, type Church, type Group, type GroupRole } from '@app/shared';
import { FieldValue, action, commitInChunks, db, ensure, fail, getMemberIndex, getProfile, getSettings, isBlockedEitherWay, now, randomCode, type Ctx } from './core';
import { OPEN_ACCOUNTABILITY_NOTICE, deleteMemberDays, isOpen, setOpenAccountability } from './accountability';
import { welcomedRef } from './groupProgress';
import { removeFromMeetups } from './meetups';
import { notify, notifyMany } from './notify';
import { pruneFeedAfterLosingAccess } from './social';
import { syncUserDay } from './sessions';
import { backfillPrayers, removePrayerAudience } from './prayer';

const groupFields = z.object({
  name: z.string().trim().min(2).max(LIMITS.groupNameMax),
  description: z.string().trim().max(LIMITS.descriptionMax).default(''),
  emoji: z.string().min(1).max(8).default('📖'),
  color: z.enum(COLOR_CHOICES).default('amber'),
  timeZone: timeZoneSchema,
  /** Open accountability from the start, for a pair or group that agreed to it before the group existed. */
  openAccountability: z.boolean().default(false),
});

/**
 * What a group's settings screen may change. No defaults here: `.partial()` keeps a field's default, so building
 * this from the creation schema would reset every field a request leaves out.
 */
const groupUpdate = z.object({
  groupId: idSchema,
  name: z.string().trim().min(2).max(LIMITS.groupNameMax).optional(),
  description: z.string().trim().max(LIMITS.descriptionMax).optional(),
  emoji: z.string().min(1).max(8).optional(),
  color: z.enum(COLOR_CHOICES).optional(),
  timeZone: timeZoneSchema.optional(),
  approveJoins: z.boolean().optional(),
  listedInChurch: z.boolean().optional(),
  /** The owner's alone to change (see `updateGroup`). */
  openAccountability: z.boolean().optional(),
});

async function role(gid: string, uid: string): Promise<GroupRole | null> {
  return ((await db.doc(`groups/${gid}/members/${uid}`).get()).data()?.role as GroupRole | undefined) ?? null;
}

async function requireLeader(ctx: Ctx, gid: string): Promise<GroupRole | 'admin'> {
  const r = await role(gid, ctx.uid);
  if (r === 'owner' || r === 'leader') return r;
  if (ctx.admin) return 'admin';
  fail('permission-denied', 'Only group leaders can do that.');
}

/**
 * The invite code is a secret that lets anyone join, so it is not on the group or church document (which members,
 * and for churches everyone, can read). It lives in `private/invite`, readable by leaders and admins only.
 */
export const inviteRef = (kind: 'group' | 'church', id: string) => db.doc(`${kind === 'group' ? 'groups' : 'churches'}/${id}/private/invite`);

export async function newInvite(kind: 'group' | 'church', id: string): Promise<string> {
  const code = randomCode(10);
  await db.doc(`invites/${code}`).set({ kind, id, createdAt: now() });
  return code;
}

/** Replaces or turns off the invite link of a group or church. Returns the new code, or null. */
export async function setInviteCode(kind: 'group' | 'church', id: string, mode: 'regenerate' | 'disable'): Promise<string | null> {
  const ref = inviteRef(kind, id);
  const parent = ref.parent.parent!;
  const old = ((await ref.get()).data()?.code as string | undefined) ?? ((await parent.get()).data()?.inviteCode as string | undefined);
  if (old) await db.doc(`invites/${old}`).delete();
  const code = mode === 'regenerate' ? await newInvite(kind, id) : null;
  if (code) await ref.set({ code, updatedAt: now() });
  else await ref.delete();
  await parent.update({ inviteEnabled: code !== null, inviteCode: FieldValue.delete() });
  return code;
}

/** Removes the invite link of a group or church that is being deleted. */
export async function clearInvite(kind: 'group' | 'church', id: string, legacy?: unknown) {
  const code = ((await inviteRef(kind, id).get()).data()?.code as string | undefined) ?? (typeof legacy === 'string' ? legacy : undefined);
  if (code) await db.doc(`invites/${code}`).delete();
}

action('createGroup', groupFields, { verified: true, rate: [10, 86400] }, async (ctx, d) => {
  const [profile, idx] = await Promise.all([getProfile(ctx.uid), getMemberIndex(ctx.uid)]);
  ensure(idx.groupIds.length < LIMITS.groupsPerUserMax, 'failed-precondition', `You can belong to up to ${LIMITS.groupsPerUserMax} groups.`);
  const ref = db.collection('groups').doc();
  const code = await newInvite('group', ref.id);
  const group: Omit<Group, 'createdAt'> = { ...d, openAccountabilitySince: d.openAccountability ? toLocalDate(new Date(), d.timeZone) : null, churchId: null, churchPending: null, listedInChurch: false, approveJoins: false, inviteEnabled: true, ownerUid: ctx.uid, memberCount: 1, xp: 0, level: 1, totals: emptyGroupTotals() };
  const batch = db.batch();
  batch.set(ref, { ...group, createdAt: now() });
  batch.set(ref.collection('members').doc(ctx.uid), { role: 'owner', displayName: profile!.displayName, username: profile!.username, photoURL: profile!.photoURL, joinedAt: now() });
  batch.set(inviteRef('group', ref.id), { code, updatedAt: now() });
  // The founder gets no welcome bonus for their own group.
  batch.set(welcomedRef(ref.id), { uids: [ctx.uid] });
  batch.set(db.doc(`users/${ctx.uid}/private/memberIndex`), { groupIds: FieldValue.arrayUnion(ref.id) }, { merge: true });
  batch.set(db.doc('adminData/counters'), { groups: FieldValue.increment(1) }, { merge: true });
  await batch.commit();
  return { id: ref.id, inviteCode: code };
});

action('updateGroup', groupUpdate, { rate: [60, 3600] }, async (ctx, d) => {
  const mine = await requireLeader(ctx, d.groupId);
  const { groupId, openAccountability, ...rest } = d;
  // Who sees whose reading is the owner's decision alone: not a leader's, and not a site admin's. Checked before
  // anything is written, so a refused request changes nothing.
  if (openAccountability !== undefined) ensure(mine === 'owner', 'permission-denied', 'Only the group owner can turn open accountability on or off.');
  // Only what the request actually carried.
  const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (Object.keys(patch).length) await db.doc(`groups/${groupId}`).update(patch);
  if (openAccountability !== undefined) await setOpenAccountability(groupId, openAccountability, ctx.uid);
});

action('setInvite', z.object({ groupId: idSchema, mode: z.enum(['regenerate', 'disable']) }), {}, async (ctx, d) => {
  await requireLeader(ctx, d.groupId);
  return { inviteCode: await setInviteCode('group', d.groupId, d.mode) };
});

/**
 * Adds a member, updates the indexes and counts, and backfills their home feed with recent group posts. A linked church
 * may take in the people who join its groups; that happens only for someone who was told so first (`toldChurch`, the
 * church named on the screen they joined from).
 */
export async function addMember(gid: string, uid: string, opts: { toldChurch?: string | null } = {}): Promise<'joined' | 'already'> {
  const profile = await getProfile(uid);
  ensure(profile, 'failed-precondition', 'Finish setting up your account first.');
  const groupRef = db.doc(`groups/${gid}`);
  const memberRef = groupRef.collection('members').doc(uid);
  const res = await db.runTransaction(async (tx) => {
    const [g, m, idx] = await Promise.all([tx.get(groupRef), tx.get(memberRef), tx.get(db.doc(`users/${uid}/private/memberIndex`))]);
    if (!g.exists) fail('not-found', 'That group no longer exists.');
    if (m.exists) return 'already' as const;
    const group = g.data() as Group;
    if (group.memberCount >= LIMITS.groupMembersMax) fail('failed-precondition', `This group is full (${LIMITS.groupMembersMax} members).`);
    if (((idx.data()?.groupIds as string[] | undefined) ?? []).length >= LIMITS.groupsPerUserMax) fail('failed-precondition', `You can belong to up to ${LIMITS.groupsPerUserMax} groups.`);
    tx.set(memberRef, { role: 'member', displayName: profile.displayName, username: profile.username, photoURL: profile.photoURL, joinedAt: now() });
    tx.update(groupRef, { memberCount: FieldValue.increment(1) });
    tx.set(db.doc(`users/${uid}/private/memberIndex`), { groupIds: FieldValue.arrayUnion(gid), requestedGroupIds: FieldValue.arrayRemove(gid) }, { merge: true });
    tx.delete(groupRef.collection('joinRequests').doc(uid));
    return 'joined' as const;
  });
  if (res === 'already') return res;

  const group = (await groupRef.get()).data() as Group;
  const recent = await groupRef.collection('feed').orderBy('createdAt', 'desc').limit(30).get();
  await commitInChunks(recent.docs.map((e) => (b) => b.set(db.doc(`users/${uid}/feed/${e.id}`), { ...e.data(), pinned: FieldValue.delete() }, { merge: true })));
  await backfillPrayers(gid, uid).catch((e) => console.error('prayer backfill', e));
  if (group.churchId && opts.toldChurch === group.churchId) {
    const { autoJoinChurch } = await import('./churches');
    await autoJoinChurch(group.churchId, uid).catch((e) => console.error('auto-join church', e));
  }
  // Reading already logged today counts for the new group from now on.
  const settings = await getSettings(uid);
  await syncUserDay(uid, toLocalDate(new Date(), settings.timeZone)).catch(() => {});
  const leaders = await groupRef.collection('members').where('role', 'in', ['owner', 'leader']).get();
  await notifyMany(leaders.docs.map((l) => l.id).filter((l) => l !== uid), { type: 'group_join', title: group.name, body: `${profile.displayName} joined the group.`, link: `/groups/${gid}?tab=members`, pref: 'groupProgress' });
  return res;
}

/** A request to join, plus a note of it on the asker's own index so it can be found again (and cleaned up). */
async function recordJoinRequest(gid: string, uid: string, p: { displayName: string; username: string; photoURL: string | null }, toldChurch: string | null = null) {
  const batch = db.batch();
  batch.set(db.doc(`groups/${gid}/joinRequests/${uid}`), { displayName: p.displayName, username: p.username, photoURL: p.photoURL, toldChurch, createdAt: now() });
  batch.set(db.doc(`users/${uid}/private/memberIndex`), { requestedGroupIds: FieldValue.arrayUnion(gid) }, { merge: true });
  await batch.commit();
}

/** Withdraws a request to join and the notices leaders were sent about it. */
export async function clearJoinRequest(gid: string, uid: string) {
  await db.doc(`groups/${gid}/joinRequests/${uid}`).delete();
  await db.doc(`users/${uid}/private/memberIndex`).set({ requestedGroupIds: FieldValue.arrayRemove(gid) }, { merge: true }).catch(() => {});
  const leaders = await db.collection(`groups/${gid}/members`).where('role', 'in', ['owner', 'leader']).get();
  await Promise.all(leaders.docs.map((l) => db.doc(`users/${l.id}/notifications/jr_${gid}_${uid}`).delete()));
}

/**
 * `toldOpenAccountability` is what the join screen showed the person: whether it said that members of this group
 * see each other's daily reading. A screen that said "no" about a group that has since switched it on is sent back
 * to look again, so nobody joins without having been told. `toldChurch` is the church that screen said they would join
 * along with the group. If it said nothing (an older screen, or the church was linked since), they join the group only.
 */
action('joinByInvite', z.object({ code: z.string().min(4).max(40), toldOpenAccountability: z.boolean().optional(), toldChurch: idSchema.nullish() }), { rate: [30, 3600] }, async (ctx, d) => {
  const inv = (await db.doc(`invites/${d.code.toLowerCase()}`).get()).data() as { kind: 'group' | 'church'; id: string } | undefined;
  ensure(inv, 'not-found', 'That invite link is no longer valid. Ask for a new one.');
  if (inv.kind === 'church') {
    const { joinChurch } = await import('./churches');
    await joinChurch(inv.id, ctx.uid);
    return { kind: 'church', id: inv.id, status: 'joined' };
  }
  const group = (await db.doc(`groups/${inv.id}`).get()).data() as Group | undefined;
  ensure(group, 'not-found', 'That group no longer exists.');
  // Nobody joins such a group without having been shown what its members see. Saying nothing counts as not shown.
  if (isOpen(group) && d.toldOpenAccountability !== true && !(await role(inv.id, ctx.uid))) fail('failed-precondition', 'This group uses open accountability: members see each other\'s daily reading. Please open the invitation and read it before you join.');
  if (group.approveJoins && !(await role(inv.id, ctx.uid))) {
    const p = (await getProfile(ctx.uid))!;
    await recordJoinRequest(inv.id, ctx.uid, p, d.toldChurch ?? null);
    const leaders = await db.collection(`groups/${inv.id}/members`).where('role', 'in', ['owner', 'leader']).get();
    await notifyMany(leaders.docs.map((l) => l.id), { type: 'join_request', title: group.name, body: `${p.displayName} asked to join.`, link: `/groups/${inv.id}?tab=members`, tag: `jr_${inv.id}_${ctx.uid}` });
    return { kind: 'group', id: inv.id, status: 'requested' };
  }
  await addMember(inv.id, ctx.uid, { toldChurch: d.toldChurch });
  return { kind: 'group', id: inv.id, status: 'joined' };
});

/**
 * What an invite leads to, so the join screen can say it. Anyone holding the link may ask, signed in or not: the code
 * is the secret, and a person who was sent it should see whose group it is before making an account.
 */
action('previewInvite', z.object({ code: z.string().min(4).max(40) }), { onboarded: false, public: true, rate: [60, 3600] }, async (_ctx, d) => {
  const inv = (await db.doc(`invites/${d.code.toLowerCase()}`).get()).data() as { kind: 'group' | 'church'; id: string } | undefined;
  if (!inv) return { found: false };
  const doc = (await db.doc(`${inv.kind === 'group' ? 'groups' : 'churches'}/${inv.id}`).get()).data();
  if (!doc) return { found: false };
  const leader = inv.kind === 'group' ? (((await db.doc(`users/${(doc as Group).ownerUid}`).get()).data()?.displayName as string | undefined) ?? null) : null;
  // A church that takes in everyone who joins this group is named before anyone joins, and so is whether members here
  // see each other's daily reading.
  const linked = inv.kind === 'group' ? (doc as Group).churchId : null;
  const church = linked ? ((await db.doc(`churches/${linked}`).get()).data() as Church | undefined) : undefined;
  return { found: true, leader, kind: inv.kind, id: inv.id, name: doc.name, description: doc.description, emoji: doc.emoji, color: doc.color, memberCount: doc.memberCount, openAccountability: inv.kind === 'group' && isOpen(doc as Group), church: linked && church?.autoJoinFromGroups ? { id: linked, name: church.name } : null };
});

action('requestJoinGroup', z.object({ groupId: idSchema }), { verified: true, rate: [20, 3600] }, async (ctx, d) => {
  const group = (await db.doc(`groups/${d.groupId}`).get()).data() as Group | undefined;
  ensure(group?.churchId && group.listedInChurch, 'not-found', 'That group is not open to requests.');
  ensure((await db.doc(`churches/${group.churchId}/members/${ctx.uid}`).get()).exists, 'permission-denied', 'Join the church first.');
  const p = (await getProfile(ctx.uid))!;
  await recordJoinRequest(d.groupId, ctx.uid, p);
  const leaders = await db.collection(`groups/${d.groupId}/members`).where('role', 'in', ['owner', 'leader']).get();
  await notifyMany(leaders.docs.map((l) => l.id), { type: 'join_request', title: group.name, body: `${p.displayName} asked to join.`, link: `/groups/${d.groupId}?tab=members`, tag: `jr_${d.groupId}_${ctx.uid}` });
});

action('respondJoinRequest', z.object({ groupId: idSchema, uid: idSchema, accept: z.boolean() }), {}, async (ctx, d) => {
  await requireLeader(ctx, d.groupId);
  const ref = db.doc(`groups/${d.groupId}/joinRequests/${d.uid}`);
  const request = await ref.get();
  ensure(request.exists, 'not-found', 'That request is no longer there.');
  if (d.accept) {
    await addMember(d.groupId, d.uid, { toldChurch: request.data()!.toldChurch as string | null | undefined });
    const g = (await db.doc(`groups/${d.groupId}`).get()).data() as Group;
    await notify(d.uid, { type: 'join_accepted', title: g.name, body: isOpen(g) ? `You have been added to the group. ${OPEN_ACCOUNTABILITY_NOTICE}` : 'You have been added to the group.', link: `/groups/${d.groupId}` });
  }
  await ref.delete();
  await db.doc(`users/${d.uid}/private/memberIndex`).set({ requestedGroupIds: FieldValue.arrayRemove(d.groupId) }, { merge: true }).catch(() => {});
});

/** Removes a member and everything of theirs that was visible only through this group. */
export async function leaveGroupInternal(gid: string, uid: string, opts: { deleting?: boolean } = {}) {
  const groupRef = db.doc(`groups/${gid}`);
  const memberRef = groupRef.collection('members').doc(uid);
  const outcome = await db.runTransaction(async (tx) => {
    const [g, m] = await Promise.all([tx.get(groupRef), tx.get(memberRef)]);
    if (!g.exists) return 'none' as const;
    const group = g.data() as Group;
    // A deletion that was cut off after this point left the rest undone, so it goes through the rest again.
    if (!m.exists) return !opts.deleting ? ('none' as const) : group.ownerUid === uid ? ('owner' as const) : ('member' as const);
    if (m.data()!.role === 'owner' && group.memberCount > 1 && !opts.deleting) fail('failed-precondition', 'Transfer ownership to another member before leaving.');
    tx.delete(memberRef);
    tx.update(groupRef, { memberCount: FieldValue.increment(-1) });
    tx.set(db.doc(`users/${uid}/private/memberIndex`), { groupIds: FieldValue.arrayRemove(gid) }, { merge: true });
    return m.data()!.role === 'owner' ? ('owner' as const) : ('member' as const);
  });
  if (outcome === 'none') return;

  // What an open-accountability group could see of their days goes with them.
  await deleteMemberDays(gid, uid);
  await removeFromMeetups(gid, uid, Boolean(opts.deleting));

  // Their posts and sessions stop being shared with this group; the post trigger cleans up the feeds.
  const [posts, sessions] = await Promise.all([
    db.collection('posts').where('authorUid', '==', uid).where('groupIds', 'array-contains', gid).get(),
    db.collection('sessions').where('uid', '==', uid).where('groupIds', 'array-contains', gid).get(),
  ]);
  await removePrayerAudience(uid, { groupId: gid });
  await commitInChunks([...posts.docs, ...sessions.docs].map((doc) => (b) => b.update(doc.ref, { groupIds: FieldValue.arrayRemove(gid) })));
  if (!opts.deleting) await pruneFeedAfterLosingAccess(uid, db.collection(`users/${uid}/feed`).where('groupIds', 'array-contains', gid));

  if (outcome === 'owner') {
    // The owner left (account deletion, or they were alone). Hand the group on, or remove it if empty.
    const next = await groupRef.collection('members').orderBy('joinedAt').limit(20).get();
    const heir = next.docs.find((x) => x.data().role === 'owner') ?? next.docs.find((x) => x.data().role === 'leader') ?? next.docs[0];
    if (heir) {
      await heir.ref.update({ role: 'owner' });
      await groupRef.update({ ownerUid: heir.id });
      await notify(heir.id, { type: 'group_owner', title: 'You are now the group owner', body: 'The previous owner left the group.', link: `/groups/${gid}` });
    } else await deleteGroupInternal(gid);
  }
}

export async function deleteGroupInternal(gid: string) {
  const groupRef = db.doc(`groups/${gid}`);
  const group = (await groupRef.get()).data() as Group | undefined;
  if (!group) return;
  const members = await groupRef.collection('members').select().get();
  for (const m of members.docs) {
    await db.doc(`users/${m.id}/private/memberIndex`).set({ groupIds: FieldValue.arrayRemove(gid) }, { merge: true });
    await pruneFeedAfterLosingAccess(m.id, db.collection(`users/${m.id}/feed`).where('groupIds', 'array-contains', gid));
  }
  for (const m of members.docs) await removePrayerAudience(m.id, { groupId: gid }).catch((e) => console.error('prayer audience', m.id, e));
  await db.recursiveDelete(groupRef.collection('prayers'));
  // The group's own event posts (level-ups, badges, plans) belong to nobody else, so they go with it.
  const events = await db.collection('posts').where('groupIds', 'array-contains', gid).where('authorUid', '==', 'system').get();
  for (const e of events.docs) await db.recursiveDelete(e.ref);
  for (const col of ['posts', 'sessions']) {
    const snap = await db.collection(col).where('groupIds', 'array-contains', gid).get();
    await commitInChunks(snap.docs.map((doc) => (b) => b.update(doc.ref, { groupIds: FieldValue.arrayRemove(gid) })));
  }
  await clearInvite('group', gid, (group as { inviteCode?: unknown }).inviteCode);
  const asked = await groupRef.collection('joinRequests').select().get();
  await Promise.all(asked.docs.map((a) => db.doc(`users/${a.id}/private/memberIndex`).set({ requestedGroupIds: FieldValue.arrayRemove(gid) }, { merge: true }).catch(() => {})));
  if (group.churchId) await db.doc(`churches/${group.churchId}`).update({ groupCount: FieldValue.increment(-1), totalXp: FieldValue.increment(-group.xp) }).catch(() => {});
  await db.recursiveDelete(groupRef);
  await db.doc('adminData/counters').set({ groups: FieldValue.increment(-1) }, { merge: true });
}

action('leaveGroup', z.object({ groupId: idSchema }), {}, async (ctx, d) => {
  await leaveGroupInternal(d.groupId, ctx.uid);
});

action('removeMember', z.object({ groupId: idSchema, uid: idSchema }), {}, async (ctx, d) => {
  const mine = await requireLeader(ctx, d.groupId);
  const theirs = await role(d.groupId, d.uid);
  ensure(theirs, 'not-found', 'That person is not in the group.');
  ensure(theirs !== 'owner', 'permission-denied', 'The owner cannot be removed.');
  ensure(theirs !== 'leader' || mine !== 'leader', 'permission-denied', 'Only the owner can remove a leader.');
  await leaveGroupInternal(d.groupId, d.uid);
});

action('setMemberRole', z.object({ groupId: idSchema, uid: idSchema, role: z.enum(['leader', 'member', 'owner']) }), { rate: [60, 3600] }, async (ctx, d) => {
  const mine = await role(d.groupId, ctx.uid);
  ensure(mine === 'owner' || ctx.admin, 'permission-denied', 'Only the owner can change roles.');
  const groupRef = db.doc(`groups/${d.groupId}`);
  const target = groupRef.collection('members').doc(d.uid);
  const current = (await target.get()).data()?.role as GroupRole | undefined;
  ensure(current, 'not-found', 'That person is not in the group.');
  if (d.role === 'owner') {
    const owner = (await groupRef.get()).data()!.ownerUid as string;
    ensure(owner !== d.uid, 'invalid-argument', 'They already own the group.');
    const batch = db.batch();
    batch.update(groupRef.collection('members').doc(owner), { role: 'leader' });
    batch.update(target, { role: 'owner' });
    batch.update(groupRef, { ownerUid: d.uid });
    await batch.commit();
    await notify(d.uid, { type: 'group_owner', title: 'You are now the group owner', body: 'Ownership of the group was transferred to you.', link: `/groups/${d.groupId}` });
  } else {
    ensure(current !== 'owner', 'failed-precondition', 'Transfer ownership instead.');
    // Already so: nothing to write.
    if (current === d.role) return { changed: false };
    await target.update({ role: d.role });
  }
});

action('deleteGroup', z.object({ groupId: idSchema }), {}, async (ctx, d) => {
  ensure((await role(d.groupId, ctx.uid)) === 'owner' || ctx.admin, 'permission-denied', 'Only the owner can delete the group.');
  await deleteGroupInternal(d.groupId);
});

/** A gentle, member-to-member encouragement. One per pair per day; recipients can turn these off. */
action('sendNudge', z.object({ groupId: idSchema, uid: idSchema, kind: z.enum(['praying', 'cheering']), note: z.string().trim().max(LIMITS.nudgeNoteMax).optional() }), { rate: [30, 86400] }, async (ctx, d) => {
  ensure(d.uid !== ctx.uid, 'invalid-argument', 'You cannot send one to yourself.');
  // Words of your own need a verified email, like every other place a person can write to someone.
  ensure(!d.note || ctx.emailVerified, 'failed-precondition', 'Verify your email address before adding a note.');
  const [mine, theirs] = await Promise.all([role(d.groupId, ctx.uid), role(d.groupId, d.uid)]);
  ensure(mine && theirs, 'permission-denied', 'You are not both in this group.');
  // Between people who have blocked each other nothing is sent, and nothing says so.
  if (await isBlockedEitherWay(ctx.uid, d.uid)) return { delivered: false };
  const settings = await getSettings(d.uid);
  const today = toLocalDate(new Date(), 'UTC');
  const marker = db.doc(`nudges/${ctx.uid}_${d.uid}_${today}`);
  const first = await marker.create({ from: ctx.uid, to: d.uid, at: now(), expiresAt: new Date(Date.now() + 3 * 86400_000) }).then(() => true, () => false);
  ensure(first, 'resource-exhausted', 'You have already encouraged them today.');
  if (!settings.notifications.nudges) return { delivered: false };
  const me = (await getProfile(ctx.uid))!;
  // Words sent to one person are seen by nobody else, so the server keeps them for a while: if they were unkind, the
  // person who received them can report them and an administrator can see what was said.
  if (d.note) await marker.update({ note: d.note, fromName: me.displayName, groupId: d.groupId, expiresAt: new Date(Date.now() + LIMITS.nudgeNoteDays * 86400_000) });
  await notify(d.uid, { ...(d.note ? { ref: marker.path } : {}), type: 'nudge', title: d.kind === 'praying' ? `${me.displayName} is praying for you today` : `${me.displayName} is cheering you on`, body: d.note || (d.kind === 'praying' ? 'You are not walking alone.' : 'Keep going. It is worth it.'), link: `/groups/${d.groupId}`, pref: 'nudges' });
  return { delivered: true };
});
