/** Collective group progress: daily XP from breadth of participation, levels, totals, and badges (§11). */
import { XP, addDays, dayXp, diffDays, emptyGroupTotals, groupBadgesFor, levelForXp, weekStart, weekXp, toLocalDate, type Group, type GroupDay, type LocalDate } from '@app/shared';
import { FieldValue, db, now } from './core';
import { notifyMany } from './notify';

/** One member's counted contribution to one group on one day. Stored where clients cannot read it. */
export interface Contribution {
  active: boolean;
  seconds: number;
  chapters: number;
  sessions: number;
  /** New Testament chapter ids, for the "New Testament Together" badge. */
  nt: string[];
}

/** How many recent day documents the group streak is counted from. */
const STREAK_WINDOW = 500;

/** The run of consecutive days ending at the latest date, and the longest run, in a set of active dates. */
export function streakOf(dates: LocalDate[]): { current: number; longest: number; last: LocalDate | null } {
  const sorted = [...new Set(dates)].sort();
  let run = 0;
  let longest = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && diffDays(sorted[i - 1]!, sorted[i]!) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  return { current: run, longest, last: sorted.at(-1) ?? null };
}

/**
 * Who has already had (or is not due) the one-time welcome bonus. Kept under `internal`, which no client can read:
 * on the member row it would tell the whole group who has logged.
 */
export const welcomedRef = (gid: string) => db.doc(`groups/${gid}/internal/welcomed`);

const zero: Contribution = { active: false, seconds: 0, chapters: 0, sessions: 0, nt: [] };

export async function postGroupEvent(gid: string, group: Pick<Group, 'name'>, text: string, emoji: string, extra: { meetupId?: string; milestone?: true } = {}) {
  await db.collection('posts').add({
    ...extra,
    authorUid: 'system',
    authorName: group.name,
    authorPhoto: null,
    kind: 'group_event',
    text,
    emoji,
    groupIds: [gid],
    churchIds: [],
    friends: false,
    reactionCounts: {},
    commentCount: 0,
    createdAt: now(),
    updatedAt: now(),
  });
}

async function memberUids(gid: string): Promise<string[]> {
  return (await db.collection(`groups/${gid}/members`).select().get()).docs.map((d) => d.id);
}

/**
 * Sets one member's contribution for one day and applies the difference to the group. Safe to repeat:
 * the stored contribution is compared with the new one, so replays change nothing.
 */
export async function setContribution(gid: string, date: LocalDate, uid: string, next: Contribution, memberToday: LocalDate = date): Promise<void> {
  const groupRef = db.doc(`groups/${gid}`);
  const internalRef = db.doc(`groups/${gid}/internal/${date}`);
  const dayRef = db.doc(`groups/${gid}/days/${date}`);
  const memberRef = db.doc(`groups/${gid}/members/${uid}`);
  const ntRef = db.doc(`groups/${gid}/internal/nt`);
  const welcomeRef = welcomedRef(gid);

  const result = await db.runTransaction(async (tx) => {
    const [g, i, d, m, nt, w] = await Promise.all([tx.get(groupRef), tx.get(internalRef), tx.get(dayRef), tx.get(memberRef), tx.get(ntRef), tx.get(welcomeRef)]);
    if (!g.exists) return null;
    const group = g.data() as Group;
    const contrib = (i.data()?.members ?? {}) as Record<string, Contribution>;
    const prev = contrib[uid] ?? zero;
    // A day that has not started yet, for the member or for the group, earns nothing: dates are the client's word.
    const future = date > memberToday && date > toLocalDate(new Date(), group.timeZone);
    // A member who has left no longer contributes.
    const cur = m.exists && !future ? next : zero;
    if (prev.active === cur.active && prev.seconds === cur.seconds && prev.chapters === cur.chapters && prev.sessions === cur.sessions) return null;

    const activeBefore = Object.values(contrib).filter((c) => c.active).length;
    if (cur.active || cur.sessions) contrib[uid] = { ...cur, nt: [] };
    else delete contrib[uid];
    const activeCount = Object.values(contrib).filter((c) => c.active).length;
    // The group streak depends on which days had anyone active, so it is recounted from the day documents whenever
    // this day starts or stops being one of them. That keeps it right when reading is logged late or removed.
    const recentDays = (activeBefore > 0) !== (activeCount > 0) ? await tx.get(groupRef.collection('days').orderBy('date', 'desc').limit(STREAK_WINDOW)) : null;
    const day = d.data() as GroupDay | undefined;
    const memberCount = day?.memberCount ?? Math.max(group.memberCount, 1);
    const wasFull = day ? day.activeCount >= day.memberCount && day.memberCount >= XP.minMembers : false;
    const isFull = activeCount >= memberCount && memberCount >= XP.minMembers;
    const xpDay = dayXp(activeCount, memberCount);
    let xpDelta = xpDay - (day?.xp ?? 0);

    const totals = { ...emptyGroupTotals(), ...group.totals };
    totals.seconds = Math.max(0, totals.seconds + cur.seconds - prev.seconds);
    totals.chapters = Math.max(0, totals.chapters + cur.chapters - prev.chapters);
    totals.sessions = Math.max(0, totals.sessions + cur.sessions - prev.sessions);
    totals.fullHouseDays = Math.max(0, totals.fullHouseDays + (isFull ? 1 : 0) - (wasFull ? 1 : 0));
    if (recentDays) {
      const dates = recentDays.docs.filter((x) => x.id !== date && ((x.data().activeCount as number | undefined) ?? 0) > 0).map((x) => x.id);
      if (activeCount > 0) dates.push(date);
      const s = streakOf(dates);
      // A run that fills the whole window may be longer than what was read; then carry the stored count forward.
      const clipped = recentDays.size >= STREAK_WINDOW && s.current >= dates.length;
      const extends1 = activeCount > 0 && totals.lastActiveDate !== null && diffDays(totals.lastActiveDate, date) === 1;
      totals.streak = clipped ? Math.max(s.current, totals.streak + (extends1 ? 1 : 0)) : s.current;
      totals.lastActiveDate = s.last;
      totals.bestStreak = Math.max(totals.bestStreak, totals.streak, s.longest);
    }

    // First qualifying session after joining: a one-time welcome bonus.
    let welcomed = false;
    const alreadyWelcomed = ((w.data()?.uids as string[] | undefined) ?? []).includes(uid) || m.data()?.firstSessionAwarded === true;
    if (cur.active && m.exists && !alreadyWelcomed && group.memberCount >= XP.minMembers) {
      xpDelta += XP.newMemberFirstSession;
      welcomed = true;
    }

    const ntSet = new Set<string>((nt.data()?.chapters as string[] | undefined) ?? []);
    const ntBefore = ntSet.size;
    for (const c of cur === zero ? [] : next.nt) ntSet.add(c);

    const xp = Math.max(0, group.xp + xpDelta);
    const level = Math.max(group.level, levelForXp(xp).level); // levels never drop
    tx.set(internalRef, { members: contrib }, { merge: false });
    tx.set(dayRef, { date, activeCount, memberCount, xp: xpDay, prayerXp: day?.prayerXp ?? 0 });
    tx.update(groupRef, { xp, level, totals });
    if (welcomed) tx.set(welcomeRef, { uids: FieldValue.arrayUnion(uid) }, { merge: true });
    if (ntSet.size !== ntBefore) tx.set(ntRef, { chapters: [...ntSet] });
    return { group, level, levelBefore: group.level, totals, ntCount: ntSet.size, becameFull: isFull && !wasFull };
  });

  if (result) await afterProgress(gid, result.group, result.levelBefore, result.level, result.totals, result.ntCount);
}

/** Awards any new badges and announces level-ups. Runs outside the transaction; each step is idempotent. */
export async function afterProgress(gid: string, group: Group, levelBefore: number, level: number, totals: Group['totals'], ntCount: number) {
  const earned = groupBadgesFor(totals, level, ntCount);
  const members = level > levelBefore || earned.length ? await memberUids(gid) : [];
  for (const b of earned) {
    const ref = db.doc(`groups/${gid}/badges/${b.key}`);
    const created = await ref.create({ ...b, earnedAt: now() }).then(() => true, () => false);
    if (created) {
      await postGroupEvent(gid, group, `New badge: ${b.title}. ${b.detail}`, b.emoji, { milestone: true });
      await notifyMany(members, { type: 'group_badge', title: `${group.name} earned a badge`, body: `${b.emoji} ${b.title}`, link: `/groups/${gid}?tab=progress`, pref: 'groupProgress', tag: `badge_${gid}_${b.key}` });
    }
  }
  if (level > levelBefore) {
    const marker = db.doc(`groups/${gid}/internal/level_${level}`);
    const first = await marker.create({ at: now() }).then(() => true, () => false);
    if (first) {
      await postGroupEvent(gid, group, `The group reached level ${level}. Well done, everyone.`, '🎉', { milestone: true });
      await notifyMany(members, { type: 'group_level', title: `${group.name} reached level ${level}`, body: 'Good work, team.', link: `/groups/${gid}?tab=progress`, pref: 'groupProgress', tag: `level_${gid}_${level}` });
    }
  }
}

/** Adds flat XP to a group (plan completion, prayer day), with level and badge follow-up. */
export async function addGroupXp(gid: string, amount: number, totalsPatch: (t: Group['totals']) => void = () => {}) {
  const ref = db.doc(`groups/${gid}`);
  const r = await db.runTransaction(async (tx) => {
    const g = await tx.get(ref);
    if (!g.exists) return null;
    const group = g.data() as Group;
    const totals = { ...emptyGroupTotals(), ...group.totals };
    totalsPatch(totals);
    const xp = group.xp + (group.memberCount >= XP.minMembers ? amount : 0);
    const level = Math.max(group.level, levelForXp(xp).level);
    tx.update(ref, { xp, level, totals });
    return { group, level, totals };
  });
  if (r) {
    const nt = ((await db.doc(`groups/${gid}/internal/nt`).get()).data()?.chapters as string[] | undefined)?.length ?? 0;
    await afterProgress(gid, r.group, r.group.level, r.level, r.totals, nt);
  }
}

/** Monday job: bonus for members who were active on at least four days of the week just ended. */
export async function awardWeeklyBonus(gid: string, group: Group, today: LocalDate) {
  const start = addDays(weekStart(today), -7);
  const marker = db.doc(`groups/${gid}/internal/week_${start}`);
  if ((await marker.get()).exists) return;
  const counts = new Map<string, number>();
  const snaps = await db.getAll(...Array.from({ length: 7 }, (_, i) => db.doc(`groups/${gid}/internal/${addDays(start, i)}`)));
  for (const s of snaps) for (const [uid, c] of Object.entries((s.data()?.members ?? {}) as Record<string, Contribution>)) if (c.active) counts.set(uid, (counts.get(uid) ?? 0) + 1);
  const steady = [...counts.values()].filter((n) => n >= XP.weekSteadyDays).length;
  const bonus = weekXp(steady, group.memberCount);
  const created = await marker.create({ steady, bonus, at: now() }).then(() => true, () => false);
  if (!created || bonus <= 0) return;
  await addGroupXp(gid, bonus);
  await postGroupEvent(gid, group, `Weekly bonus: ${steady} of ${group.memberCount} members were in the Word on four or more days last week. +${bonus} XP.`, '📅', { milestone: true });
}

export const groupToday = (group: Pick<Group, 'timeZone'>) => toLocalDate(new Date(), group.timeZone);
