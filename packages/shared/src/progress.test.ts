import { describe, expect, it } from 'vitest';
import { BOOKS, book } from './books';
import { addDays } from './dates';
import { applyDay, emptyCoverage, emptyStats, milestonesFor, summarizeDay, type DaySession } from './progress';
import { rangeId, wholeChapters } from './refs';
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
