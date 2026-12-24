/** Everything that follows from a session being created, edited, or deleted (§6.4). */
import { z } from 'zod';
import { LIMITS, STREAK, XP, applyDay, book, chaptersForPassages, coverageFromDays, coverageNeedsReplay, diffDays, emptyCoverage, emptyStats, idSchema, isBookId, isLocalDate, isQualifying, localMinutes, milestonesFor, summarizeDay, toLocalDate, type DaySession, type Session, type UserCoverage, type UserDay, type UserStats } from '@app/shared';
import { action, auth, db, deleteQuery, getMemberIndex, getProfile, getSettings, now } from './core';
import { syncMemberDays } from './accountability';
import { tellPartners } from './partners';
import { setContribution, type Contribution } from './groupProgress';

type SessionDoc = Session & { id: string };

function hourOf(s: Session, tz: string): number {
  const t = s.startedAt ?? s.createdAt;
  return t ? Math.floor(localMinutes(t.toDate(), tz) / 60) : 12;
}

/** How many days after its own date a session was logged. */
function daysLate(s: Session, tz: string): number {
  const created = s.createdAt ? toLocalDate(s.createdAt.toDate(), tz) : s.localDate;
  return diffDays(s.localDate, created);
}

/** Sessions dated more than two days before they were logged earn nothing for groups (§11.1). */
const backdatedForGroups = (s: Session, tz: string): boolean => daysLate(s, tz) > XP.backdateDays;

/**
 * Recomputes one user's totals for one calendar day from that day's sessions, then updates stats, coverage,
 * milestones, and each group's collective progress. Replaces rather than increments, so it is idempotent.
 */
export async function syncUserDay(uid: string, date: string): Promise<void> {
  if (!isLocalDate(date)) return;
  const settings = await getSettings(uid);
  const tz = settings.timeZone;
  const today = toLocalDate(new Date(), tz);
  const statsRef = db.doc(`users/${uid}/private/stats`);
  const covRef = db.doc(`users/${uid}/private/coverage`);
  const dayRef = db.doc(`users/${uid}/days/${date}`);
  const q = db.collection('sessions').where('uid', '==', uid).where('localDate', '==', date).limit(LIMITS.sessionsPerDayMax);

  const out = await db.runTransaction(async (tx) => {
    const [sessSnap, statsSnap, covSnap, daySnap, profileSnap] = await Promise.all([tx.get(q), tx.get(statsRef), tx.get(covRef), tx.get(dayRef), tx.get(db.doc(`users/${uid}`))]);
    // An account that is gone (or being deleted) has no progress to keep: writing here would undo the deletion.
    if (!profileSnap.exists) return null;
    const sessions = sessSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Session) }));
    // A day logged more than two days late still counts as an active day, but does not repair the streak (§10.1).
    const after = summarizeDay(date, sessions.map((s): DaySession => ({ type: s.type, durationSec: s.durationSec, passages: s.passages ?? [], title: s.title ?? '', hour: hourOf(s, tz), late: daysLate(s, tz) > STREAK.backfillDays })));
    const before = daySnap.exists ? (daySnap.data() as UserDay) : null;
    const covBefore = { ...emptyCoverage(), ...(covSnap.data() as UserCoverage | undefined) };
    const applied = applyDay({ ...emptyStats(), ...(statsSnap.data() as UserStats | undefined) }, covBefore, before, after, today);
    const stats = applied.stats;
    let coverage = applied.coverage;
    // Removing chapters, or logging for an earlier date, can move "last read" and completion dates in ways a
    // single day's delta cannot express. Then coverage is recomputed from every day, exactly as a rebuild does.
    if (coverageNeedsReplay(covBefore, before, after)) {
      const others = (await tx.get(db.collection(`users/${uid}/days`))).docs.map((d) => d.data() as UserDay).filter((d) => d.date !== date);
      coverage = coverageFromDays(after.sessions > 0 ? [...others, after] : others);
    }
    tx.set(statsRef, { ...stats, updatedAt: now() });
    tx.set(covRef, { ...coverage, updatedAt: now() });
    if (after.sessions > 0) tx.set(dayRef, after);
    else tx.delete(dayRef);
    return { sessions, stats, coverage };
  });
  if (!out) return;

  await awardMilestones(uid, out.stats, out.coverage);

  // Group participation. Private sessions count unless the user turned that off; contribution is anonymous.
  const { groupIds } = await getMemberIndex(uid);
  await Promise.all(
    groupIds.map((gid) => {
      const counted = out.sessions.filter((s) => !backdatedForGroups(s, tz) && (settings.countPrivateForGroups || (s.groupIds ?? []).includes(gid)));
      // One sitting adds at most a long book's worth of chapters to the group's total, however much it claims.
      const chapters = counted.flatMap((s) => chaptersForPassages(s.passages ?? []).slice(0, LIMITS.groupChaptersPerSessionMax));
      const c: Contribution = {
        active: counted.some((s) => isQualifying(s)),
        seconds: counted.reduce((n, s) => n + Math.max(0, s.durationSec ?? 0), 0),
        chapters: chapters.length,
        sessions: counted.length,
        nt: [...new Set(chapters)].filter((id) => {
          const b = id.split('.')[0];
          return isBookId(b) && book(b).testament === 'NT';
        }),
      };
      return setContribution(gid, date, uid, c, today).catch((e) => console.error('group contribution', gid, e));
    }),
  );
  // Groups with open accountability also see this member's own day. Other groups are untouched.
  const news = await syncMemberDays(uid, date, groupIds, today).catch((e) => {
    console.error('member days', uid, date, e);
    return [];
  });
  await tellPartners(uid, date, today, news).catch((e) => console.error('partners', uid, date, e));
}

async function awardMilestones(uid: string, stats: UserStats, coverage: UserCoverage) {
  const earned = milestonesFor(stats, coverage);
  if (!earned.length) return;
  const col = db.collection(`users/${uid}/milestones`);
  const have = new Set((await col.select().get()).docs.map((d) => d.id));
  await Promise.all(earned.filter((m) => !have.has(m.key)).map((m) => col.doc(m.key).create({ ...m, earnedAt: now(), shared: false, seen: false }).catch(() => {})));
}

/** Creates, updates, or removes the shareable post for a session, exposing only what the author allowed. */
export async function syncSessionPost(id: string, s: SessionDoc | null): Promise<void> {
  const ref = db.doc(`posts/s_${id}`);
  if (!s) return void (await db.recursiveDelete(ref));
  const [profile, idx] = await Promise.all([getProfile(s.uid), getMemberIndex(s.uid)]);
  const groupIds = (s.groupIds ?? []).filter((g) => idx.groupIds.includes(g));
  if (!profile || (!groupIds.length && !s.friends)) return void (await db.recursiveDelete(ref));
  // Sharing needs a verified email address (§4.1). Until then the session counts privately and nothing is posted.
  const verified = await auth.getUser(s.uid).then((u) => u.emailVerified, () => false);
  if (!verified) return void (await db.recursiveDelete(ref));
  const share = s.share ?? { duration: true, passages: true, takeaway: true };
  const data = {
    authorUid: s.uid,
    authorName: profile.displayName,
    authorPhoto: profile.photoURL,
    kind: 'session',
    text: share.takeaway ? (s.takeaway ?? '') : '',
    session: { type: s.type, source: s.source, passages: share.passages ? (s.passages ?? []) : [], durationSec: share.duration ? s.durationSec : null, title: s.title ?? '', localDate: s.localDate },
    groupIds,
    churchIds: [],
    friends: Boolean(s.friends),
    updatedAt: now(),
  };
  const snap = await ref.get();
  if (snap.exists) await ref.update(data);
  else await ref.set({ ...data, reactionCounts: {}, commentCount: 0, createdAt: s.createdAt ?? now() });
}

/** Firestore trigger body for sessions/{id}. */
export async function onSessionWritten(id: string, before: Session | undefined, after: Session | undefined) {
  // Written and deleted again before this event was dealt with: it carries neither version, and there is nothing to do.
  // This trigger retries, so failing here would be repeated for as long as retries last.
  const uid = (after ?? before)?.uid;
  if (!uid) return;
  // Written by a device that was still signed in to an account that has been deleted: it goes the way of the rest.
  if (after && !before && !(await getProfile(uid)) && (await auth.getUser(uid).then(() => false, (e: { code?: string }) => e.code === 'auth/user-not-found'))) return void (await db.recursiveDelete(db.doc(`sessions/${id}`)));
  // What the rest of this run treats as the session's current state.
  let live = after;
  if (after) {
    // The client supplies `chapters`; make sure it matches the passages.
    const chapters = chaptersForPassages(after.passages ?? []);
    if (JSON.stringify(chapters) !== JSON.stringify(after.chapters ?? [])) {
      // The session may have been deleted since this event was sent. That is not a failure: this trigger retries,
      // and a correction to a document that is gone would otherwise be retried for as long as retries last.
      const corrected = await db.doc(`sessions/${id}`).update({ chapters }).then(() => true, (e: { code?: number | string }) => {
        if (e?.code === 5 || e?.code === 'not-found') return false;
        throw e;
      });
      // Gone: recount its days from what is left, and make sure no post is created for it.
      if (!corrected) live = undefined;
    }
  } else {
    await db.doc(`sessions/${id}/private/note`).delete().catch(() => {});
  }
  const dates = new Set([before?.localDate, after?.localDate].filter((d): d is string => Boolean(d)));
  for (const d of dates) await syncUserDay(uid, d);
  await syncSessionPost(id, live ? { id, ...live } : null);
  if (live?.planRef && !before) await markPlanDayFromSession(uid, live).catch((e) => console.error('plan day', e));
}

async function markPlanDayFromSession(uid: string, s: Session) {
  // The client wrote this: act only on a well-formed reference to a whole day number.
  const ref = s.planRef as { enrollmentId?: unknown; day?: unknown } | null | undefined;
  if (!ref || typeof ref !== 'object' || !idSchema.safeParse(ref.enrollmentId).success || !Number.isInteger(ref.day) || (ref.day as number) < 1 || (ref.day as number) > LIMITS.planDaysMax) return;
  const { completePlanDay } = await import('./plans');
  await completePlanDay(uid, ref.enrollmentId as string, ref.day as number);
}

/** Recomputes a user's progress from scratch. Used by the admin "rebuild" tool and by tests. */
export async function rebuildUser(uid: string): Promise<{ days: number }> {
  await deleteQuery(db.collection(`users/${uid}/days`));
  await db.doc(`users/${uid}/private/stats`).set({ ...emptyStats(), updatedAt: now() });
  await db.doc(`users/${uid}/private/coverage`).set({ ...emptyCoverage(), updatedAt: now() });
  const snap = await db.collection('sessions').where('uid', '==', uid).select('localDate').get();
  const dates = [...new Set(snap.docs.map((d) => d.data().localDate as string))].sort();
  for (const d of dates) await syncUserDay(uid, d);
  return { days: dates.length };
}

action('rebuildMyProgress', z.object({}), { rate: [3, 3600] }, async (ctx) => rebuildUser(ctx.uid));
