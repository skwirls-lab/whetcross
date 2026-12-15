/** Churches: organizations that contain groups (§9). */
import { z } from 'zod';
import { COLOR_CHOICES, LIMITS, idSchema, type Church, type Group } from '@app/shared';
import { FieldValue, action, db, ensure, fail, getProfile, now, type Ctx } from './core';
import { notify, notifyMany } from './notify';

const churchFields = z.object({
  name: z.string().trim().min(2).max(LIMITS.groupNameMax),
  city: z.string().trim().max(80).default(''),
  description: z.string().trim().max(LIMITS.descriptionMax).default(''),
  emoji: z.string().min(1).max(8).default('⛪'),
  color: z.enum(COLOR_CHOICES).default('stone'),
  statementOfFaith: z.string().trim().max(8000).default(''),
});

/** What a church's settings screen may change. No defaults: a field the request leaves out is left as it is. */
const churchUpdate = z.object({
  churchId: idSchema,
  name: z.string().trim().min(2).max(LIMITS.groupNameMax).optional(),
  city: z.string().trim().max(80).optional(),
  description: z.string().trim().max(LIMITS.descriptionMax).optional(),
  emoji: z.string().min(1).max(8).optional(),
  color: z.enum(COLOR_CHOICES).optional(),
  statementOfFaith: z.string().trim().max(8000).optional(),
  autoJoinFromGroups: z.boolean().optional(),
});

export async function isChurchAdmin(ctx: Ctx, cid: string): Promise<boolean> {
  if (ctx.admin) return true;
  return (await db.doc(`churches/${cid}/members/${ctx.uid}`).get()).data()?.role === 'admin';
}
async function requireChurchAdmin(ctx: Ctx, cid: string) {
  if (!(await isChurchAdmin(ctx, cid))) fail('permission-denied', 'Only church admins can do that.');
}

export async function joinChurch(cid: string, uid: string, roleName: 'admin' | 'member' = 'member'): Promise<boolean> {
  const p = await getProfile(uid);
  ensure(p, 'failed-precondition', 'Finish setting up your account first.');
  const ref = db.doc(`churches/${cid}`);
  return db.runTransaction(async (tx) => {
    const [c, m] = await Promise.all([tx.get(ref), tx.get(ref.collection('members').doc(uid))]);
    if (!c.exists) fail('not-found', 'That church no longer exists.');
    if (m.exists) return false;
    tx.set(ref.collection('members').doc(uid), { role: roleName, displayName: p.displayName, username: p.username, photoURL: p.photoURL, joinedAt: now() });
    tx.update(ref, { memberCount: FieldValue.increment(1) });
    tx.set(db.doc(`users/${uid}/private/memberIndex`), { churchIds: FieldValue.arrayUnion(cid) }, { merge: true });
    return true;
  });
}

export async function autoJoinChurch(cid: string, uid: string) {
  const c = (await db.doc(`churches/${cid}`).get()).data() as Church | undefined;
  if (c?.autoJoinFromGroups) await joinChurch(cid, uid);
}

export async function leaveChurchInternal(cid: string, uid: string) {
  const ref = db.doc(`churches/${cid}`);
  await db.runTransaction(async (tx) => {
    const m = await tx.get(ref.collection('members').doc(uid));
    if (!m.exists) return;
    tx.delete(m.ref);
    tx.update(ref, { memberCount: FieldValue.increment(-1) });
    tx.set(db.doc(`users/${uid}/private/memberIndex`), { churchIds: FieldValue.arrayRemove(cid) }, { merge: true });
  });
  const { removePrayerAudience } = await import('./prayer');
  await removePrayerAudience(uid, { churchId: cid });
  // Answered-prayer posts are the only posts that reach a church: theirs stop, and the church's leave their feed.
  const { pruneFeedAfterLosingAccess } = await import('./social');
  const posts = await db.collection('posts').where('authorUid', '==', uid).where('churchIds', 'array-contains', cid).get();
  await Promise.all(posts.docs.map((p) => p.ref.update({ churchIds: FieldValue.arrayRemove(cid) })));
  await pruneFeedAfterLosingAccess(uid, db.collection(`users/${uid}/feed`).where('churchIds', 'array-contains', cid));
}

action('createChurch', churchFields, { verified: true, rate: [3, 86400] }, async (ctx, d) => {
  const ref = db.collection('churches').doc();
  const { inviteRef, newInvite } = await import('./groups');
  const code = await newInvite('church', ref.id);
  const church: Omit<Church, 'createdAt'> = { ...d, verified: false, autoJoinFromGroups: true, inviteEnabled: true, memberCount: 0, groupCount: 0, totalXp: 0, activeThisWeek: 0, createdBy: ctx.uid };
  await ref.set({ ...church, createdAt: now() });
  await inviteRef('church', ref.id).set({ code, updatedAt: now() });
  await joinChurch(ref.id, ctx.uid, 'admin');
  return { id: ref.id, inviteCode: code };
});

action('updateChurch', churchUpdate, { rate: [60, 3600] }, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  const { churchId, ...rest } = d;
  const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (Object.keys(patch).length) await db.doc(`churches/${churchId}`).update(patch);
});

action('setChurchInvite', z.object({ churchId: idSchema, mode: z.enum(['regenerate', 'disable']) }), {}, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  const { setInviteCode } = await import('./groups');
  return { inviteCode: await setInviteCode('church', d.churchId, d.mode) };
});

action('leaveChurch', z.object({ churchId: idSchema }), {}, async (ctx, d) => {
  const members = db.collection(`churches/${d.churchId}/members`);
  const me = (await members.doc(ctx.uid).get()).data();
  if (me?.role === 'admin') {
    const admins = await members.where('role', '==', 'admin').limit(2).get();
    ensure(admins.size > 1, 'failed-precondition', 'Make someone else an admin before leaving.');
  }
  await leaveChurchInternal(d.churchId, ctx.uid);
});

action('setChurchRole', z.object({ churchId: idSchema, uid: idSchema, role: z.enum(['admin', 'member']) }), {}, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  const members = db.collection(`churches/${d.churchId}/members`);
  ensure((await members.doc(d.uid).get()).exists, 'not-found', 'That person is not a member.');
  if (d.role === 'member') {
    const admins = await members.where('role', '==', 'admin').limit(2).get();
    ensure(admins.size > 1 || admins.docs[0]?.id !== d.uid, 'failed-precondition', 'A church needs at least one admin.');
  }
  await members.doc(d.uid).update({ role: d.role });
});

action('removeChurchMember', z.object({ churchId: idSchema, uid: idSchema }), {}, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  ensure((await db.doc(`churches/${d.churchId}/members/${d.uid}`).get()).data()?.role !== 'admin', 'failed-precondition', 'Remove their admin role first.');
  await leaveChurchInternal(d.churchId, d.uid);
});

/** A group leader asks to link the group to a church; a church admin approves. */
action('requestChurchLink', z.object({ groupId: idSchema, churchId: idSchema.nullable() }), { rate: [20, 3600] }, async (ctx, d) => {
  const g = db.doc(`groups/${d.groupId}`);
  const group = (await g.get()).data() as Group | undefined;
  ensure(group, 'not-found', 'Group not found.');
  const r = (await g.collection('members').doc(ctx.uid).get()).data()?.role;
  ensure(r === 'owner' || r === 'leader' || ctx.admin, 'permission-denied', 'Only group leaders can do that.');
  if (d.churchId === null) {
    // Neither linked nor asking: nothing to undo.
    if (!group.churchId && !group.churchPending) return { changed: false };
    await unlinkGroup(d.groupId);
    return;
  }
  const church = (await db.doc(`churches/${d.churchId}`).get()).data() as Church | undefined;
  ensure(church, 'not-found', 'Church not found.');
  ensure((await db.doc(`churches/${d.churchId}/members/${ctx.uid}`).get()).exists, 'permission-denied', 'Join the church first.');
  // Already linked to it, or already waiting for its answer: asking again changes nothing and tells nobody twice.
  if (group.churchId === d.churchId) return { changed: false };
  if (await isChurchAdmin(ctx, d.churchId)) return void (await linkGroup(d.groupId, d.churchId));
  if (group.churchPending === d.churchId) return { changed: false };
  await g.update({ churchPending: d.churchId });
  const admins = await db.collection(`churches/${d.churchId}/members`).where('role', '==', 'admin').get();
  await notifyMany(admins.docs.map((a) => a.id), { type: 'church_link', title: church.name, body: `The group “${group.name}” asked to be linked to the church.`, link: `/churches/${d.churchId}?tab=groups`, tag: `link_${d.groupId}` });
});

/** Both changes in one transaction, decided by what the group says now, so a repeated call cannot count a group twice. */
async function unlinkGroup(gid: string) {
  const g = db.doc(`groups/${gid}`);
  await db.runTransaction(async (tx) => {
    const group = (await tx.get(g)).data() as Group | undefined;
    if (!group) return;
    const church = group.churchId ? await tx.get(db.doc(`churches/${group.churchId}`)) : null;
    tx.update(g, { churchId: null, churchPending: null, listedInChurch: false });
    if (church?.exists) tx.update(church.ref, { groupCount: FieldValue.increment(-1), totalXp: FieldValue.increment(-group.xp) });
  });
}

async function linkGroup(gid: string, cid: string) {
  const g = db.doc(`groups/${gid}`);
  await db.runTransaction(async (tx) => {
    const group = (await tx.get(g)).data() as Group | undefined;
    if (!group || group.churchId === cid) return;
    const old = group.churchId ? await tx.get(db.doc(`churches/${group.churchId}`)) : null;
    tx.update(g, { churchId: cid, churchPending: null });
    if (old?.exists) tx.update(old.ref, { groupCount: FieldValue.increment(-1), totalXp: FieldValue.increment(-group.xp) });
    tx.update(db.doc(`churches/${cid}`), { groupCount: FieldValue.increment(1), totalXp: FieldValue.increment(group.xp) });
  });
}

action('respondChurchLink', z.object({ churchId: idSchema, groupId: idSchema, accept: z.boolean() }), { rate: [60, 3600] }, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  const g = db.doc(`groups/${d.groupId}`);
  const group = (await g.get()).data() as Group | undefined;
  // Answered already (or never asked): nothing changes and the owner is not told again.
  ensure(group?.churchPending === d.churchId, 'not-found', 'That request is no longer there.');
  if (d.accept) await linkGroup(d.groupId, d.churchId);
  else await g.update({ churchPending: null });
  await notify(group.ownerUid, { type: 'church_link', title: group.name, body: d.accept ? 'Your group is now linked to the church.' : 'The church did not link your group.', link: `/groups/${d.groupId}` });
});

action('postAnnouncement', z.object({ churchId: idSchema, text: z.string().trim().min(1).max(LIMITS.postTextMax) }), { verified: true, rate: [20, 86400] }, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  const p = (await getProfile(ctx.uid))!;
  const church = (await db.doc(`churches/${d.churchId}`).get()).data() as Church;
  const ref = await db.collection(`churches/${d.churchId}/announcements`).add({ authorUid: ctx.uid, authorName: p.displayName, authorPhoto: p.photoURL, text: d.text, reactionCounts: {}, commentCount: 0, createdAt: now() });
  const members = await db.collection(`churches/${d.churchId}/members`).select().limit(2000).get();
  await notifyMany(members.docs.map((m) => m.id).filter((u) => u !== ctx.uid), { type: 'announcement', title: church.name, body: d.text.slice(0, 140), link: `/churches/${d.churchId}`, pref: 'groupProgress', tag: `ann_${ref.id}` });
  return { id: ref.id };
});

action('deleteAnnouncement', z.object({ churchId: idSchema, id: idSchema }), {}, async (ctx, d) => {
  await requireChurchAdmin(ctx, d.churchId);
  await db.recursiveDelete(db.doc(`churches/${d.churchId}/announcements/${d.id}`));
});

/** Refreshes a church's collective numbers from its groups. Run by the daily job. */
export async function refreshChurchStats(cid: string, weekStartDate: string) {
  const groups = await db.collection('groups').where('churchId', '==', cid).get();
  let totalXp = 0;
  const active = new Set<string>();
  for (const g of groups.docs) {
    totalXp += (g.data() as Group).xp;
    const days = await g.ref.collection('internal').where('__name__', '>=', g.ref.collection('internal').doc(weekStartDate)).where('__name__', '<=', g.ref.collection('internal').doc('9999-12-31')).get();
    for (const d of days.docs) if (/^\d{4}-\d{2}-\d{2}$/.test(d.id)) for (const [uid, c] of Object.entries((d.data().members ?? {}) as Record<string, { active: boolean }>)) if (c.active) active.add(uid);
  }
  await db.doc(`churches/${cid}`).update({ groupCount: groups.size, totalXp, activeThisWeek: active.size });
}
