import { describe, expect, it } from 'vitest';
import { BOOKS, book } from './books';
import { addDays } from './dates';
import { applyDay, emptyCoverage, emptyStats, milestonesFor, summarizeDay, type DaySession } from './progress';
import { rangeId, wholeChapters } from './refs';
import { computeStreak, isLateBackfill } from './streak';
import type { UserDay } from './types';

const sess = (passages: string[], durationSec: number | null = 600, type: DaySession['type'] = 'bible', hour = 7): DaySession => ({ type, durationSec, passages, title: '', hour });
const wholeBook = (id: (typeof BOOKS)[number]['id']) => rangeId(wholeChapters(id, 1, book(id).chapters));

/** Applies a sequence of day replacements the way Functions do, tracking the stored day documents. */
function run(steps: [string, DaySession[]][], today: string) {
  let stats = emptyStats();
  let coverage = emptyCoverage();
  const days = new Map<string, UserDay>();
  for (const [date, sessions] of steps) {
    const after = summarizeDay(date, sessions);
    ({ stats, coverage } = applyDay(stats, coverage, days.get(date) ?? null, after, today));
    days.set(date, after);
  }
  return { stats, coverage, days };
}

describe('summarizeDay', () => {
  it('adds up time, chapters, types, and hours', () => {
    const d = summarizeDay('2026-01-01', [sess(['JHN.3.1-JHN.3.36'], 600), sess(['JHN.3.16', 'PSA.23.1-PSA.23.6'], 300, 'devotional', 21), sess([], 60, 'prayer')]);
    expect(d).toMatchObject({ seconds: 960, sessions: 3, qualifying: true, chapters: { 'JHN.3': 2, 'PSA.23': 1 }, byType: { bible: 600, devotional: 300, prayer: 60 }, byHour: { 7: 660, 21: 300 } });
  });
  it('is not qualifying when nothing counts', () => {
    expect(summarizeDay('2026-01-01', [sess([], 30, 'sermon')]).qualifying).toBe(false);
  });
});

describe('applyDay', () => {
  it('accumulates across days', () => {
    const { stats, coverage } = run([['2026-01-01', [sess(['JHN.1.1-JHN.1.51'])]], ['2026-01-02', [sess(['JHN.2.1-JHN.2.25'])]]], '2026-01-02');
    expect(stats).toMatchObject({ totalSeconds: 1200, totalSessions: 2, totalChapters: 2, currentStreak: 2, activeDays: ['2026-01-01', '2026-01-02'] });
    expect(coverage.chapters).toEqual({ 'JHN.1': 1, 'JHN.2': 1 });
    expect(coverage.lastRead['JHN.2']).toBe('2026-01-02');
  });

  it('replaces a day rather than double counting (idempotent)', () => {
    const a = run([['2026-01-01', [sess(['JHN.1.1'])]]], '2026-01-01');
    const b = run([['2026-01-01', [sess(['JHN.1.1'])]], ['2026-01-01', [sess(['JHN.1.1'])]], ['2026-01-01', [sess(['JHN.1.1'])]]], '2026-01-01');
    expect(b.stats).toEqual(a.stats);
    expect(b.coverage).toEqual(a.coverage);
  });

  it('undoes a deleted session completely', () => {
    const { stats, coverage } = run([['2026-01-01', [sess(['JHN.1.1'])]], ['2026-01-01', []]], '2026-01-01');
    expect(stats).toEqual(emptyStats());
    expect(coverage).toEqual(emptyCoverage());
  });

  it('moves a session between days when its date is edited', () => {
    const { stats } = run([['2026-01-01', [sess(['JHN.1.1'])]], ['2026-01-01', []], ['2026-01-03', [sess(['JHN.1.1'])]]], '2026-01-03');
    expect(stats.activeDays).toEqual(['2026-01-03']);
    expect(stats.totalSessions).toBe(1);
  });

  it('gives the same result as a rebuild in any order', () => {
    const steps: [string, DaySession[]][] = Array.from({ length: 40 }, (_, i) => [addDays('2026-01-01', i * 2 % 23), [sess([`PSA.${(i % 150) + 1}.1`], 300 + i, i % 3 ? 'bible' : 'prayer', i % 24)]]);
    // Final state per date is the last write for that date.
    const final = new Map(steps);
    const rebuilt = run([...final.entries()].sort(([a], [b]) => a.localeCompare(b)), '2026-02-01');
    const incremental = run(steps, '2026-02-01');
    expect(incremental.stats).toEqual(rebuilt.stats);
    expect(incremental.coverage.chapters).toEqual(rebuilt.coverage.chapters);
  });

  it('detects book, testament, and whole-Bible completion, and removes them if undone', () => {
    const all: [string, DaySession[]][] = BOOKS.map((b, i) => [addDays('2026-01-01', i), [sess([wholeBook(b.id)])]]);
    const { stats, coverage } = run(all, '2026-03-07');
    expect(Object.keys(coverage.booksCompleted)).toHaveLength(66);
    expect(coverage.booksCompleted.JUD).toBe(addDays('2026-01-01', 64));
    expect(coverage.bibleCompletions).toEqual([addDays('2026-01-01', 65)]);
    const keys = milestonesFor(stats, coverage).map((m) => m.key);
    expect(keys).toEqual(expect.arrayContaining(['first-session', 'book-GEN', 'book-REV', 'new-testament', 'old-testament', 'bible-1', 'streak-30']));

    const undone = run([...all, [addDays('2026-01-01', 64), []]], '2026-03-07');
    expect(undone.coverage.booksCompleted.JUD).toBeUndefined();
    expect(undone.coverage.bibleCompletions).toEqual([]);
  });

  it('does not complete a book from a partial chapter list', () => {
    const { coverage } = run([['2026-01-01', [sess(['RUT.1.1-RUT.3.18'])]]], '2026-01-01');
    expect(coverage.booksCompleted.RUT).toBeUndefined();
  });
});

describe('late backfills (§10.1)', () => {
  const late = (passages: string[]): DaySession => ({ ...sess(passages), late: true });
  const A = '2026-03-01';
  const day = (n: number) => addDays(A, n);

  it('isLateBackfill: within two days repairs, after that it does not', () => {
    expect(isLateBackfill(day(0), day(0))).toBe(false);
    expect(isLateBackfill(day(0), day(2))).toBe(false);
    expect(isLateBackfill(day(0), day(3))).toBe(true);
    // Logging ahead of the date (the day has already turned somewhere) is never late.
    expect(isLateBackfill(day(1), day(0))).toBe(false);
  });

  it('a day is late only when no qualifying session for it was logged in time', () => {
    expect(summarizeDay(A, [late(['JHN.1.1'])])).toMatchObject({ qualifying: true, late: true });
    expect(summarizeDay(A, [late(['JHN.1.1']), sess(['JHN.2.1'])])).not.toHaveProperty('late');
    expect(summarizeDay(A, [sess(['JHN.1.1'])])).not.toHaveProperty('late');
    // A session that does not qualify cannot rescue the day, and a day that is not active is not "late" either.
    expect(summarizeDay(A, [late(['JHN.1.1']), sess([], 30, 'sermon')])).toMatchObject({ qualifying: true, late: true });
    expect(summarizeDay(A, [{ ...sess([], 30, 'sermon'), late: true }])).not.toHaveProperty('late');
  });

  it('computeStreak: a late day counts as active but is still a missed day for the streak', () => {
    const days = [day(0), day(1), day(2), day(3), day(4)];
    expect(computeStreak(days, day(4))).toMatchObject({ current: 5, longest: 5, totalActiveDays: 5 });
    // One late day is covered by grace like any other missed day; two in a row are not.
    expect(computeStreak(days, day(4), [day(1)])).toMatchObject({ current: 4, longest: 4, totalActiveDays: 5, graceDays: [day(1)], graceBanked: 0 });
    expect(computeStreak(days, day(4), [day(1), day(2)])).toMatchObject({ current: 2, longest: 2, totalActiveDays: 5, lastActive: day(4) });
    const long = Array.from({ length: 10 }, (_, i) => day(i));
    expect(computeStreak(long, day(9), [day(8)])).toMatchObject({ current: 9, totalActiveDays: 10, graceDays: [day(8)], graceBanked: 1 });
  });

  // Active on day 0 and day 3. Grace covers day 1; day 2 is the one that breaks the streak.
  const base: [string, DaySession[]][] = [[day(0), [sess(['JHN.1.1'])]], [day(3), [sess(['JHN.3.1'])]]];

  it('a backfill within two days repairs a broken streak; a later one does not', () => {
    expect(run(base, day(3)).stats).toMatchObject({ currentStreak: 1, totalActiveDays: 2 });
    const repaired = run([...base, [day(2), [sess(['JHN.2.1'])]]], day(3)).stats;
    expect(repaired).toMatchObject({ currentStreak: 3, longestStreak: 3, totalActiveDays: 3, lateDays: [] });
    const tooLate = run([...base, [day(2), [late(['JHN.2.1'])]]], day(6)).stats;
    expect(tooLate).toMatchObject({ longestStreak: 1, totalActiveDays: 3, activeDays: [day(0), day(2), day(3)], lateDays: [day(2)], totalSessions: 3 });
  });

  it('a late day stops being late when it gets an on-time session, and is forgotten when removed', () => {
    const steps: [string, DaySession[]][] = [...base, [day(2), [late(['JHN.2.1'])]]];
    expect(run(steps, day(3)).stats).toMatchObject({ lateDays: [day(2)], currentStreak: 1 });
    expect(run([...steps, [day(2), [late(['JHN.2.1']), sess(['JHN.2.2'])]]], day(3)).stats).toMatchObject({ lateDays: [], currentStreak: 3 });
    const removed = run([...steps, [day(2), []]], day(3)).stats;
    expect(removed).toMatchObject({ lateDays: [], activeDays: [day(0), day(3)], currentStreak: 1 });
  });

  it('gives the same result whatever order the days are applied in (incremental equals rebuild)', () => {
    const steps: [string, DaySession[]][] = [[day(0), [sess(['JHN.1.1'])]], [day(1), [late(['JHN.2.1'])]], [day(2), [sess(['JHN.3.1'])]], [day(3), [sess(['JHN.4.1'])]], [day(4), [late(['JHN.5.1'])]]];
    const forward = run(steps, day(6)).stats;
    const backward = run([...steps].reverse(), day(6)).stats;
    expect(backward).toEqual(forward);
    // Grace covers day 1; nothing is left for day 4.
    expect(forward).toMatchObject({ lateDays: [day(1), day(4)], totalActiveDays: 5, longestStreak: 3, currentStreak: 0 });
  });
});
