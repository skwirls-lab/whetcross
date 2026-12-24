import { STREAK } from './config';
import { addDays, diffDays, type LocalDate } from './dates';

/** Whether something logged on `loggedOn` for `date` came too late to count for the streak. */
export const isLateBackfill = (date: LocalDate, loggedOn: LocalDate): boolean => diffDays(date, loggedOn) > STREAK.backfillDays;

export interface StreakResult {
  current: number;
  longest: number;
  totalActiveDays: number;
  /** Grace days currently banked. */
  graceBanked: number;
  /** Missed days that were covered by a grace day. */
  graceDays: LocalDate[];
  lastActive: LocalDate | null;
}

/**
 * Computes the streak from the full set of active days. Pure, so the incremental path (recompute after each
 * session) and a full rebuild always agree.
 *
 * - Every streak begins with `graceStart` grace days: the first weeks of a habit are when a missed day is likeliest.
 * - Every `graceEarnEvery` active days in a row earns one more, banked up to `graceBankMax`, the first ones included.
 * - The ones a streak began with are kept apart: spent last, dropped once the bank is full of earned ones, and the count
 *   toward the next one begins again when they are spent. That makes a streak at every moment at least as long as it
 *   would be without them. (Simply starting with a fuller bank does not: it shifts when later days are earned.)
 * - A missed day uses a banked grace day and the streak carries on; with none banked the streak resets.
 * - Today never counts as missed: the day is not over yet.
 * - The streak length counts active days only; grace days hold it but do not add to it.
 * - `lateDays` are active days that were only logged more than `backfillDays` after the fact (§10.1). They count
 *   toward the total, but for the streak they are still missed days: a late backfill does not repair it.
 */
export function computeStreak(activeDays: Iterable<LocalDate>, today: LocalDate, lateDays: Iterable<LocalDate> = []): StreakResult {
  const days = [...new Set(activeDays)].filter((d) => d <= today).sort();
  const late = new Set(lateDays);
  const result: StreakResult = { current: 0, longest: 0, totalActiveDays: days.length, graceBanked: STREAK.graceStart, graceDays: [], lastActive: days.at(-1) ?? null };
  if (!days.length) return result;

  const active = new Set(days.filter((d) => !late.has(d)));
  let run = 0;
  let sinceEarned = 0;
  let earned = 0;
  let first: number = STREAK.graceStart;
  let pendingGrace: LocalDate[] = [];
  const span = diffDays(days[0]!, today);
  for (let i = 0; i <= span; i++) {
    const d = addDays(days[0]!, i);
    if (active.has(d)) {
      run++;
      if (++sinceEarned === STREAK.graceEarnEvery) {
        sinceEarned = 0;
        earned = Math.min(STREAK.graceBankMax, earned + 1);
        first = Math.min(first, STREAK.graceBankMax - earned);
      }
      result.graceDays.push(...pendingGrace);
      pendingGrace = [];
      result.longest = Math.max(result.longest, run);
    } else if (d === today) {
      // not missed yet
    } else if (run > 0 && earned > 0) {
      earned--;
      pendingGrace.push(d);
    } else if (run > 0 && first > 0) {
      first--;
      sinceEarned = 0;
      pendingGrace.push(d);
    } else {
      run = 0;
      sinceEarned = 0;
      earned = 0;
      first = STREAK.graceStart;
      pendingGrace = [];
    }
  }
  // Grace days spent after the last active day still hold the streak open, so they are reported too.
  result.graceDays.push(...pendingGrace);
  result.current = run;
  result.graceBanked = earned + first;
  return result;
}
