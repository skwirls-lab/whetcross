/**
 * Open accountability: a group whose owner switched it on lets its members see each other's daily reading
 * (whether they read, minutes, chapters), from the day it was switched on. Everything here is derived from
 * sessions and replaced, never incremented. Notes, titles and passages are never copied.
 */
import { LIMITS, chaptersForPassages, isQualifying, toLocalDate, type Group, type GroupMember, type LocalDate, type Session } from '@app/shared';
import { db, deleteQuery, now } from './core';
import { postGroupEvent } from './groupProgress';
import { notifyMany } from './notify';

/** What members are told, in the same words wherever it is said. */
export const OPEN_ACCOUNTABILITY_NOTICE = 'Members of this group can see each other\'s daily reading: whether you read, how long, and how many chapters.';

export const memberDayRef = (gid: string, uid: string, date: LocalDate) => db.doc(`groups/${gid}/memberDays/${uid}_${date}`);

export const isOpen = (group: Pick<Group, 'openAccountability' | 'openAccountabilitySince'> | undefined): group is Group & { openAccountabilitySince: LocalDate } =>
  group?.openAccountability === true && typeof group.openAccountabilitySince === 'string';

/** What one day's sessions come to. Every session counts, shared or not: that is what the group agreed to. */
function summarize(sessions: Pick<Session, 'type' | 'durationSec' | 'passages' | 'title'>[]) {
  const seconds = sessions.reduce((n, s) => n + Math.max(0, s.durationSec ?? 0), 0);
  return {
    read: sessions.some((s) => isQualifying({ type: s.type, durationSec: s.durationSec, passages: s.passages ?? [], title: s.title ?? '' })),
    minutes: Math.round(seconds / 60),
    chapters: new Set(sessions.flatMap((s) => chaptersForPassages(s.passages ?? []))).size,
    sessions: sessions.length,
  };
}

/** A member's day changing from "nothing yet" to "read", or back: what their partners are told about (`partners.ts`). */
export interface DayNews {
  gid: string;
  memberCount: number;
  change: 'read' | 'unread';
  minutes: number;
  chapters: number;
  /** Only passages the member shared with this very group. */
  passages: string[];
}

/** The passages of the day's readings that were shared with this group, with their passage showing. */
const sharedPassages = (gid: string, sessions: Session[]) => [...new Set(sessions.filter((s) => (s.groupIds ?? []).includes(gid) && s.share?.passages !== false).flatMap((s) => s.passages ?? []))];

/**
 * Brings one member's day in one group up to date from their sessions for that date. The group, the membership and
 * the sessions are read in the same transaction as the write, so a run that started before the group was switched
 * off, or before the member left, cannot leave a day behind. Safe to repeat: an unchanged day is not rewritten.
 */
export async function syncMemberDay(gid: string, uid: string, date: LocalDate, memberToday: LocalDate = date): Promise<DayNews | null> {
  const groupRef = db.doc(`groups/${gid}`);
  const ref = memberDayRef(gid, uid, date);
  return db.runTransaction(async (tx): Promise<DayNews | null> => {
    const [g, m, d] = await Promise.all([tx.get(groupRef), tx.get(groupRef.collection('members').doc(uid)), tx.get(ref)]);
    const group = g.data() as Group | undefined;
    let next: ReturnType<typeof summarize> | null = null;
    let sessions: Session[] = [];
    if (isOpen(group) && m.exists) {
      // Nothing from before the switch, and nothing from before this member joined: neither was agreed to.
      const joined = (m.data() as GroupMember).joinedAt?.toDate?.();
      const joinedOn = joined ? toLocalDate(joined, group.timeZone) : group.openAccountabilitySince;
      const from = joinedOn > group.openAccountabilitySince ? joinedOn : group.openAccountabilitySince;
      // A day that has not started yet, for the member or for the group, is not shown: dates are the client's word.
      const future = date > memberToday && date > toLocalDate(new Date(), group.timeZone);
      if (date >= from && !future) {
        sessions = (await tx.get(db.collection('sessions').where('uid', '==', uid).where('localDate', '==', date).limit(LIMITS.sessionsPerDayMax))).docs.map((s) => s.data() as Session);
        if (sessions.length) next = summarize(sessions);
      }
    }
    const prev = d.data();
    const was = prev?.read === true;
    const news = (change: DayNews['change']): DayNews => ({ gid, memberCount: group?.memberCount ?? 0, change, minutes: next?.minutes ?? 0, chapters: next?.chapters ?? 0, passages: sharedPassages(gid, sessions) });
    if (!next) {
      if (d.exists) tx.delete(ref);
      return was && isOpen(group) ? news('unread') : null;
    }
    if (prev && prev.read === next.read && prev.minutes === next.minutes && prev.chapters === next.chapters && prev.sessions === next.sessions) return null;
    tx.set(ref, { uid, date, ...next, updatedAt: now() });
    return next.read === was ? null : news(next.read ? 'read' : 'unread');
  });
}

/**
 * Called whenever a member's day is recomputed. A group that is off costs one read and nothing else: it holds no
 * member days (switching off removes them all). Returns the groups in which the day has just become read, or unread.
 */
export async function syncMemberDays(uid: string, date: LocalDate, groupIds: string[], memberToday: LocalDate): Promise<DayNews[]> {
  const news = await Promise.all(
    groupIds.map(async (gid) => {
      const group = (await db.doc(`groups/${gid}`).get()).data() as Group | undefined;
      return isOpen(group) ? syncMemberDay(gid, uid, date, memberToday) : null;
    }),
  );
  return news.filter((n) => n !== null);
}

/** A member who left, was removed, or deleted their account leaves nothing of their days behind. */
export async function deleteMemberDays(gid: string, uid: string): Promise<void> {
  await deleteQuery(db.collection(`groups/${gid}/memberDays`).where('uid', '==', uid));
}

/**
 * Switches open accountability on or off. On: from today (the group's date), with today's reading filled in for
 * each member. Off: every member day is removed, so switching on again starts afresh. Either way every other
 * member is told, and the group feed says so. Returns whether anything changed.
 */
export async function setOpenAccountability(gid: string, on: boolean, actorUid: string): Promise<boolean> {
  const groupRef = db.doc(`groups/${gid}`);
  const changed = await db.runTransaction(async (tx) => {
    const g = await tx.get(groupRef);
    if (!g.exists) return null;
    const group = g.data() as Group;
    if (isOpen(group) === on) return null;
    const since = on ? toLocalDate(new Date(), group.timeZone) : null;
    tx.update(groupRef, { openAccountability: on, openAccountabilitySince: since });
    return { group, since };
  });
  if (!changed) return false;

  const members = (await groupRef.collection('members').select().get()).docs.map((m) => m.id);
  if (on) await Promise.all(members.map((uid) => syncMemberDay(gid, uid, changed.since!).catch((e) => console.error('member day', gid, uid, e))));
  else await deleteQuery(groupRef.collection('memberDays'));

  const { group } = changed;
  await postGroupEvent(gid, group, on ? `Open accountability is on. ${OPEN_ACCOUNTABILITY_NOTICE} Notes and anything you have not shared stay private.` : 'Open accountability is off. Members no longer see each other\'s daily reading, and what was shown has been removed.', on ? '🤝' : '🔒');
  await notifyMany(members.filter((uid) => uid !== actorUid), {
    type: 'group_accountability',
    title: `${group.name}: open accountability is ${on ? 'on' : 'off'}`,
    body: on ? 'From today, members of this group can see each other\'s daily reading: whether you read, how long, and how many chapters.' : 'Members of this group no longer see each other\'s daily reading.',
    link: `/groups/${gid}?tab=progress`,
    tag: `accountability_${gid}`,
  });
  return true;
}
