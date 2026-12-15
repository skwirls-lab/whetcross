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
 * - Every `graceEarnEvery` active days in a row earns one grace day, banked up to `graceBankMax`.
 * - A missed day uses a banked grace day and the streak carries on; with none banked the streak resets.
 * - Today never counts as missed: the day is not over yet.
 * - The streak length counts active days only; grace days hold it but do not add to it.
 * - `lateDays` are active days that were only logged more than `backfillDays` after the fact (§10.1). They count
 *   toward the total, but for the streak they are still missed days: a late backfill does not repair it.
 */
export function computeStreak(activeDays: Iterable<LocalDate>, today: LocalDate, lateDays: Iterable<LocalDate> = []): StreakResult {
  const days = [...new Set(activeDays)].filter((d) => d <= today).sort();
  const late = new Set(lateDays);
  const result: StreakResult = { current: 0, longest: 0, totalActiveDays: days.length, graceBanked: 0, graceDays: [], lastActive: days.at(-1) ?? null };
  if (!days.length) return result;

  const active = new Set(days.filter((d) => !late.has(d)));
  let run = 0;
  let bank = 0;
  let pendingGrace: LocalDate[] = [];
  const span = diffDays(days[0]!, today);
  for (let i = 0; i <= span; i++) {
    const d = addDays(days[0]!, i);
    if (active.has(d)) {
      run++;
      if (run % STREAK.graceEarnEvery === 0) bank = Math.min(STREAK.graceBankMax, bank + 1);
      result.graceDays.push(...pendingGrace);
      pendingGrace = [];
      result.longest = Math.max(result.longest, run);
    } else if (d === today) {
      // not missed yet
    } else if (run > 0 && bank > 0) {
      bank--;
      pendingGrace.push(d);
    } else {
      run = 0;
      bank = 0;
      pendingGrace = [];
    }
  }
  // Grace days spent after the last active day still hold the streak open, so they are reported too.
  result.graceDays.push(...pendingGrace);
  result.current = run;
  result.graceBanked = bank;
  return result;
}
