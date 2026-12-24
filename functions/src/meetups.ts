/**
 * Group meetups: a time and place (or a time together in the app) that members can say they are coming to.
 * Everything here is written by Functions; members read it through the security rules.
 */
import { z } from 'zod';
import { Timestamp } from 'firebase-admin/firestore';
import { LIMITS, idSchema, type Group, type GroupRole, type Meetup, type RsvpStatus } from '@app/shared';
import { action, db, ensure, fail, getProfile, now, type Ctx } from './core';
import { postGroupEvent } from './groupProgress';
import { notifyMany } from './notify';

const FORMER_MEMBER = 'A former member';

const when = z.string().datetime({ offset: true });
const fields = {
  title: z.string().trim().min(2).max(LIMITS.meetupTitleMax),
  kind: z.enum(['in_person', 'in_app']),
  place: z.string().trim().max(LIMITS.meetupPlaceMax),
  note: z.string().trim().max(LIMITS.meetupNoteMax),
  startsAt: when,
};

const meetupsOf = (gid: string) => db.collection(`groups/${gid}/meetups`);
const link = (gid: string) => `/groups/${gid}?tab=meetups`;

async function roleIn(gid: string, uid: string): Promise<GroupRole | null> {
  return ((await db.doc(`groups/${gid}/members/${uid}`).get()).data()?.role as GroupRole | undefined) ?? null;
}

async function memberUids(gid: string): Promise<string[]> {
  return (await db.collection(`groups/${gid}/members`).select().get()).docs.map((d) => d.id);
}

/** The start as a date, refused when it is in the past or too far ahead. */
function startDate(iso: string): Date {
  const at = new Date(iso);
  const ms = at.getTime();
  // A few minutes of slack, so "starting now" is not refused for a slow clock.
  ensure(ms > Date.now() - 5 * 60_000, 'invalid-argument', 'Choose a time that has not passed yet.');
  ensure(ms < Date.now() + LIMITS.meetupMaxDaysAhead * 86400_000, 'invalid-argument', 'That is too far ahead. Choose a date within the next year.');
  return at;
}

/** When the reminder is due: a while before the start, or never when the meetup is already that close. */
export function reminderTime(startsAt: Date, from = new Date()): Timestamp | null {
  const at = startsAt.getTime() - LIMITS.meetupReminderMinutes * 60_000;
  return at > from.getTime() + 15 * 60_000 ? Timestamp.fromMillis(at) : null;
}

/** The meetup, for someone allowed to change it: the person who planned it, a group leader, or an administrator. */
async function editable(ctx: Ctx, gid: string, mid: string) {
  const ref = meetupsOf(gid).doc(mid);
  const [snap, role] = await Promise.all([ref.get(), roleIn(gid, ctx.uid)]);
  ensure(role || ctx.admin, 'permission-denied', 'You are not in this group.');
  ensure(snap.exists, 'not-found', 'That meetup is no longer there.');
  const meetup = snap.data() as Meetup;
  ensure(meetup.createdBy === ctx.uid || role === 'owner' || role === 'leader' || ctx.admin, 'permission-denied', 'Only the person who planned this, or a group leader, can change it.');
  return { ref, meetup };
}

const announcement = (planner: string, title: string) => `${planner} planned a meetup: ${title}`;
/** The feed's notice about a meetup. It has no life of its own: it changes and goes with the meetup. */
const announcementsOf = (mid: string) => db.collection('posts').where('meetupId', '==', mid).get();

/** Takes a meetup away for good, with its replies and its notice in the feed. */
export async function removeMeetup(ref: FirebaseFirestore.DocumentReference) {
  for (const post of (await announcementsOf(ref.id)).docs) await db.recursiveDelete(post.ref);
  await db.recursiveDelete(ref);
}

async function rewordAnnouncement(mid: string, planner: string, title: string) {
  for (const post of (await announcementsOf(mid)).docs) await post.ref.update({ text: announcement(planner, title), updatedAt: now() });
}

/** Replaces the two counts with what the replies actually say, so a repeat or a race cannot drift them. */
async function recount(ref: FirebaseFirestore.DocumentReference) {
  const all = await ref.collection('rsvps').get();
  let goingCount = 0;
  let noCount = 0;
  for (const r of all.docs) {
    if (r.data().status === 'going') goingCount++;
    else if (r.data().status === 'no') noCount++;
  }
  await ref.update({ goingCount, noCount }).catch(() => {});
}

action('createMeetup', z.object({ groupId: idSchema, ...fields }), { verified: true, rate: [20, 86400] }, async (ctx, d) => {
  const [role, groupSnap] = await Promise.all([roleIn(d.groupId, ctx.uid), db.doc(`groups/${d.groupId}`).get()]);
  ensure(role && groupSnap.exists, 'permission-denied', 'You are not in this group.');
  const startsAt = startDate(d.startsAt);
  const upcoming = (await meetupsOf(d.groupId).where('startsAt', '>=', Timestamp.now()).count().get()).data().count;
  ensure(upcoming < LIMITS.meetupsUpcomingMax, 'failed-precondition', `A group can have up to ${LIMITS.meetupsUpcomingMax} meetups planned at a time.`);
  const me = (await getProfile(ctx.uid))!;
  const ref = meetupsOf(d.groupId).doc();
  const batch = db.batch();
  batch.set(ref, {
    title: d.title,
    kind: d.kind,
    place: d.kind === 'in_app' ? '' : d.place,
    note: d.note,
    startsAt: Timestamp.fromDate(startsAt),
    createdBy: ctx.uid,
    createdByName: me.displayName,
    goingCount: 1,
    noCount: 0,
    remindAt: reminderTime(startsAt),
    createdAt: now(),
    updatedAt: now(),
  });
  // Whoever plans it is coming.
  batch.set(ref.collection('rsvps').doc(ctx.uid), { status: 'going', displayName: me.displayName, photoURL: me.photoURL ?? null, updatedAt: now() });
  await batch.commit();
  const group = groupSnap.data() as Group;
  await postGroupEvent(d.groupId, group, announcement(me.displayName, d.title), '📅', { meetupId: ref.id });
  const others = (await memberUids(d.groupId)).filter((u) => u !== ctx.uid);
  await notifyMany(others, { type: 'meetup', title: group.name, body: `${me.displayName} planned a meetup: ${d.title}. Can you make it?`, link: link(d.groupId), pref: 'groupTalk', tag: `meetup_${ref.id}` });
  return { id: ref.id };
});

action(
  'updateMeetup',
  z.object({ groupId: idSchema, meetupId: idSchema, title: fields.title.optional(), kind: fields.kind.optional(), place: fields.place.optional(), note: fields.note.optional(), startsAt: when.optional() }),
  { verified: true, rate: [60, 86400] },
  async (ctx, d) => {
    const { ref, meetup } = await editable(ctx, d.groupId, d.meetupId);
    const patch: Record<string, unknown> = { updatedAt: now() };
    if (d.title !== undefined) patch.title = d.title;
    if (d.note !== undefined) patch.note = d.note;
    const kind = d.kind ?? meetup.kind;
    if (d.kind !== undefined) patch.kind = d.kind;
    if (kind === 'in_app') patch.place = '';
    else if (d.place !== undefined) patch.place = d.place;
    let moved = false;
    if (d.startsAt !== undefined) {
      const startsAt = startDate(d.startsAt);
      moved = startsAt.getTime() !== meetup.startsAt.toMillis();
      if (moved) {
        patch.startsAt = Timestamp.fromDate(startsAt);
        patch.remindAt = reminderTime(startsAt);
      }
    }
    await ref.update(patch);
    if (d.title !== undefined && d.title !== meetup.title) await rewordAnnouncement(ref.id, meetup.createdByName, d.title);
    const placed = patch.place !== undefined && patch.place !== meetup.place;
    if (moved || placed) {
      // Everyone who has not said no needs to know the time or place is different.
      const [members, replies] = await Promise.all([memberUids(d.groupId), ref.collection('rsvps').get()]);
      const out = new Set(replies.docs.filter((r) => r.data().status === 'no').map((r) => r.id));
      const title = (patch.title as string | undefined) ?? meetup.title;
      await notifyMany(members.filter((u) => u !== ctx.uid && !out.has(u)), { type: 'meetup_changed', title, body: moved && placed ? 'The time and place have changed.' : moved ? 'The time has changed.' : 'The place has changed.', link: link(d.groupId), pref: 'groupTalk', tag: `meetup_${ref.id}` });
    }
  },
);

action('cancelMeetup', z.object({ groupId: idSchema, meetupId: idSchema }), { rate: [60, 86400] }, async (ctx, d) => {
  const { ref, meetup } = await editable(ctx, d.groupId, d.meetupId);
  const [members, replies] = await Promise.all([memberUids(d.groupId), ref.collection('rsvps').get()]);
  const out = new Set(replies.docs.filter((r) => r.data().status === 'no').map((r) => r.id));
  await removeMeetup(ref);
  // Only worth telling people about something that had not happened yet.
  if (meetup.startsAt.toMillis() > Date.now()) {
    // Everyone who has not said no, the same people a change is told to: someone who never answered may still turn up.
    await notifyMany(members.filter((u) => u !== ctx.uid && !out.has(u)), { type: 'meetup_cancelled', title: meetup.title, body: 'This meetup was cancelled.', link: link(d.groupId), pref: 'groupTalk', tag: `meetup_${ref.id}` });
  }
});

action('rsvpMeetup', z.object({ groupId: idSchema, meetupId: idSchema, status: z.enum(['going', 'no']).nullable() }), { rate: [200, 3600] }, async (ctx, d) => {
  const ref = meetupsOf(d.groupId).doc(d.meetupId);
  const [role, snap] = await Promise.all([roleIn(d.groupId, ctx.uid), ref.get()]);
  ensure(role, 'permission-denied', 'You are not in this group.');
  if (!snap.exists) fail('not-found', 'That meetup is no longer there.');
  const mine = ref.collection('rsvps').doc(ctx.uid);
  if (d.status === null) await mine.delete();
  else {
    const me = (await getProfile(ctx.uid))!;
    await mine.set({ status: d.status satisfies RsvpStatus, displayName: me.displayName, photoURL: me.photoURL ?? null, updatedAt: now() });
  }
  await recount(ref);
});

/**
 * When someone leaves a group their replies go with them. If their account is being deleted, meetups they planned
 * stay for the group but no longer carry their name.
 */
export async function removeFromMeetups(gid: string, uid: string, forgetName: boolean) {
  const all = await meetupsOf(gid).get();
  for (const m of all.docs) {
    const reply = m.ref.collection('rsvps').doc(uid);
    if ((await reply.get()).exists) {
      await reply.delete();
      await recount(m.ref);
    }
    if (forgetName && m.data().createdBy === uid) {
      await m.ref.update({ createdBy: '', createdByName: FORMER_MEMBER });
      await rewordAnnouncement(m.id, FORMER_MEMBER, m.data().title as string);
    }
  }
}

/**
 * Every 15 minutes: one reminder for each meetup that is about to start, to every member who has not said they
 * cannot come. Claiming the meetup in a transaction first means an overlapping run cannot send it twice.
 */
export async function sendMeetupReminders(at = new Date()) {
  const due = await db.collectionGroup('meetups').where('remindAt', '<=', Timestamp.fromDate(at)).limit(200).get();
  for (const m of due.docs) {
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(m.ref);
      if (!fresh.exists || !fresh.data()!.remindAt) return null;
      tx.update(m.ref, { remindAt: null });
      return fresh.data() as Meetup;
    });
    if (!claimed) continue;
    const gid = m.ref.parent.parent!.id;
    const mins = Math.round((claimed.startsAt.toMillis() - at.getTime()) / 60_000);
    // Nothing to say about one that has already started (the schedule was down for a while, say).
    if (mins < 0) continue;
    const [members, replies] = await Promise.all([memberUids(gid), m.ref.collection('rsvps').get()]);
    const out = new Set(replies.docs.filter((r) => r.data().status === 'no').map((r) => r.id));
    const soon = mins >= 90 ? `in about ${Math.round(mins / 60)} hours` : mins >= 50 ? 'in about an hour' : `in about ${Math.max(5, Math.round(mins / 5) * 5)} minutes`;
    const where = claimed.kind === 'in_app' ? 'Together in the app.' : claimed.place ? `At ${claimed.place}.` : '';
    await notifyMany(members.filter((u) => !out.has(u)), { type: 'meetup_reminder', title: claimed.title, body: `Starts ${soon}. ${where}`.trim(), link: link(gid), pref: 'groupTalk', tag: `meetup_${m.id}` });
  }
}

/** Daily: meetups that finished more than a month ago are removed. */
export async function removeOldMeetups() {
  const old = await db.collectionGroup('meetups').where('startsAt', '<', Timestamp.fromMillis(Date.now() - 30 * 86400_000)).limit(300).get();
  for (const m of old.docs) await removeMeetup(m.ref);
}
