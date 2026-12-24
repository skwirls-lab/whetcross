/**
 * The app's shared allowance of API.Bible requests. The free plan gives 5,000 a calendar month to everyone together,
 * with nothing beyond it, so every request is counted here before it is made. Three things keep one person, or one
 * busy day, from using up everybody's month: a daily limit for each person, a daily pace for the app, and the month's
 * total. The administrators hear when most of a month is gone. Chapters answered from memory cost nothing and are
 * not counted.
 */
import { utcDate } from '@app/shared';
import { alertAdmins } from './admin';
import { FieldValue, Timestamp, db, fail, now } from './core';
import { API_BIBLE_MONTHLY_LIMIT } from './params';

/** New chapters a day for one person. The whole Bible in ninety days is about thirteen. */
export const PERSON_DAILY = 60;
/** On any day the app may use this many times an even share of what is left, so an early rush cannot empty the month. */
const PACE = 3;
const PACE_FLOOR = 100;
const WARN_AT = [0.9, 0.7];

export interface BibleUsage {
  month: string;
  used: number;
  day: string;
  usedToday: number;
  limit: number;
  /** The highest warning already sent this month. */
  warned?: number;
}

const usageRef = () => db.doc('adminData/bibleUsage');
export const monthlyLimit = () => Math.max(0, Math.floor(Number(API_BIBLE_MONTHLY_LIMIT.value()) || 5000));

/** How many requests the app may make today, given what is left and how many days it has to last. */
export function dailyPace(limit: number, usedBeforeToday: number, today: string): number {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - d + 1;
  return Math.max(PACE_FLOOR, Math.ceil(((limit - usedBeforeToday) / daysLeft) * PACE));
}

/** Takes one request out of the allowance, or refuses with a reason a reader can act on. */
export async function reserveBibleRequest(uid: string): Promise<void> {
  const today = utcDate();
  const month = today.slice(0, 7);
  const limit = monthlyLimit();
  const personRef = db.doc(`rateLimits/${uid}_bibleDay_${today}`);
  const outcome = await db.runTransaction(async (tx) => {
    const [u, p] = await Promise.all([tx.get(usageRef()), tx.get(personRef)]);
    const cur = u.data() as BibleUsage | undefined;
    const used = cur?.month === month ? cur.used : 0;
    const usedToday = cur?.day === today ? cur.usedToday : 0;
    const mine = (p.data()?.n as number | undefined) ?? 0;
    if (mine >= PERSON_DAILY) return { refused: 'person' as const };
    if (used >= limit) return { refused: 'month' as const };
    if (usedToday >= dailyPace(limit, used - usedToday, today)) return { refused: 'day' as const };
    const warned = cur?.month === month ? (cur.warned ?? 0) : 0;
    const reached = WARN_AT.find((w) => used + 1 >= limit * w) ?? 0;
    tx.set(usageRef(), { month, used: used + 1, day: today, usedToday: usedToday + 1, limit, warned: Math.max(warned, reached), updatedAt: now() });
    tx.set(personRef, { n: mine + 1, expiresAt: Timestamp.fromMillis(Date.now() + 2 * 86400_000) });
    return { refused: null, warn: reached > warned ? reached : 0, used: used + 1 };
  });
  if (outcome.refused === 'person') fail('resource-exhausted', 'You have opened a lot of new chapters in this translation today. Please read in another translation until tomorrow.');
  if (outcome.refused === 'month') fail('resource-exhausted', 'This translation has reached its shared limit for the month. Please read in another translation until next month.');
  if (outcome.refused === 'day') fail('resource-exhausted', 'This translation has reached its shared limit for today. Please read in another translation until tomorrow.');
  if (outcome.warn) {
    await alertAdmins(
      'Licensed Bible translations are running low',
      `${outcome.used.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} API.Bible requests have been used in ${month}. When they run out, licensed translations stop until next month; the built-in ones are not affected.`,
      `bible_usage_${month}_${Math.round(outcome.warn * 100)}`,
      { link: '/admin?tab=ai' },
    ).catch((e) => console.error('bible usage alert', e));
  }
}

/** Requests beyond the one reserved: a second address, or looking up which Bible an id meant. */
export async function countExtraBibleRequests(n: number): Promise<void> {
  if (n > 0) await usageRef().set({ used: FieldValue.increment(n), usedToday: FieldValue.increment(n) }, { merge: true }).catch(() => {});
}
