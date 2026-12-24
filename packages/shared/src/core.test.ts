import { describe, expect, it } from 'vitest';
import { BOOKS, TOTAL_CHAPTERS } from './books';
import { addDays, canonicalTimeZone, diffDays, isLocalDate, isValidTimeZone, localMinutes, toLocalDate, utcDate, weekStart, formatDuration } from './dates';
import { isQualifying, sessionInputSchema } from './schemas';
import { computeStreak } from './streak';
import { ALL_CHAPTER_IDS, versesIn, nextChapter, prevChapter } from './versification';
import { dayXp, levelForXp, weekXp, xpAtLevel, xpForNextLevel } from './xp';

const range = (start: string, n: number) => Array.from({ length: n }, (_, i) => addDays(start, i));

describe('books and versification', () => {
  it('has the 66-book canon and 1,189 chapters', () => {
    expect(BOOKS).toHaveLength(66);
    expect(TOTAL_CHAPTERS).toBe(1189);
    expect(ALL_CHAPTER_IDS).toHaveLength(1189);
    expect(BOOKS.filter((b) => b.testament === 'NT')).toHaveLength(27);
  });
  it('agrees with the imported data on chapter counts', () => {
    for (const b of BOOKS) {
      expect(versesIn(b.id, b.chapters)).toBeGreaterThan(0);
      expect(versesIn(b.id, b.chapters + 1)).toBe(0);
    }
    expect(versesIn('PSA', 119)).toBe(176);
    expect(versesIn('JHN', 3)).toBe(36);
    expect(versesIn('ROM', 14, 'WEB')).toBe(26);
  });
  it('steps across book boundaries', () => {
    expect(nextChapter('GEN', 50)).toEqual({ book: 'EXO', chapter: 1 });
    expect(prevChapter('MAT', 1)).toEqual({ book: 'MAL', chapter: 4 });
    expect(nextChapter('REV', 22)).toBeNull();
    expect(prevChapter('GEN', 1)).toBeNull();
  });
});

describe('dates', () => {
  it('validates', () => {
    expect(isLocalDate('2026-02-28')).toBe(true);
    expect(isLocalDate('2026-02-30')).toBe(false);
    expect(isLocalDate('2026-2-3')).toBe(false);
  });
  it('does arithmetic across months and DST', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(1);
    expect(weekStart('2026-12-15')).toBe('2026-12-14');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });
  it('converts instants to local dates', () => {
    const t = new Date('2026-12-16T03:30:00Z');
    expect(toLocalDate(t, 'America/Chicago')).toBe('2026-12-15');
    expect(toLocalDate(t, 'Asia/Tokyo')).toBe('2026-12-16');
    expect(localMinutes(t, 'America/Chicago')).toBe(21 * 60 + 30);
    expect(toLocalDate(t, 'Not/AZone')).toBe('2026-12-16');
  });
  it('formats durations', () => {
    expect(formatDuration(20)).toBe('<1 min');
    expect(formatDuration(900)).toBe('15 min');
    expect(formatDuration(3600)).toBe('1 hr');
    expect(formatDuration(5400)).toBe('1 hr 30 min');
  });
});

describe('time zone names', () => {
  it('gives a real zone its one canonical name, however it is spelled', () => {
    expect(canonicalTimeZone('America/Chicago')).toBe('America/Chicago');
    expect(canonicalTimeZone('america/chicago')).toBe('America/Chicago');
    expect(canonicalTimeZone('AMERICA/CHICAGO')).toBe('America/Chicago');
    expect(canonicalTimeZone('UTC')).toBe('UTC');
    expect(canonicalTimeZone('utc')).toBe('UTC');
    // Two spellings of one zone come out the same, whichever of them this runtime prefers.
    expect(canonicalTimeZone('Asia/Kolkata')).toBe(canonicalTimeZone('Asia/Calcutta'));
    expect(canonicalTimeZone(canonicalTimeZone('Asia/Kolkata')!)).toBe(canonicalTimeZone('Asia/Kolkata'));
  });

  it('has no name for anything that is not an IANA zone', () => {
    // Offsets are accepted by the runtime as zones; they are not names a person's device reports, and there is no end of them.
    for (const bad of ['Mars/Olympus_Mons', 'Not/AZone', '', ' ', '+05:00', '-0800', '1/2', 'America/Chicago ', 'America/Chi cago', 'x'.repeat(65), `Zz/${'x'.repeat(61)}`]) {
      expect(canonicalTimeZone(bad), bad).toBeNull();
      expect(isValidTimeZone(bad), bad).toBe(false);
    }
    for (const notText of [undefined, null, 5, {}]) expect(canonicalTimeZone(notText as never)).toBeNull();
    expect(isValidTimeZone('Europe/London')).toBe(true);
  });

  it('utcDate is the calendar date at Greenwich, whatever zone anyone claims', () => {
    expect(utcDate(new Date('2026-12-15T23:59:59Z'))).toBe('2026-12-15');
    expect(utcDate(new Date('2026-12-16T00:00:00Z'))).toBe('2026-12-16');
    expect(utcDate()).toBe(new Date().toISOString().slice(0, 10));
  });
});

describe('streak', () => {
  it('is zero with no activity, with a grace day ready for when it begins', () => {
    expect(computeStreak([], '2026-01-10')).toMatchObject({ current: 0, longest: 0, graceBanked: 1, graceDays: [] });
  });
  it('counts consecutive days and does not penalize today', () => {
    expect(computeStreak(range('2026-01-01', 3), '2026-01-03').current).toBe(3);
    expect(computeStreak(range('2026-01-01', 3), '2026-01-04').current).toBe(3);
  });
  it('the first missed day of a new streak does not end it', () => {
    expect(computeStreak(['2026-01-01'], '2026-01-03')).toMatchObject({ current: 1, graceBanked: 0, graceDays: ['2026-01-02'] });
    expect(computeStreak([...range('2026-01-01', 3), '2026-01-05'], '2026-01-05')).toMatchObject({ current: 4, longest: 4, graceBanked: 0, graceDays: ['2026-01-04'] });
  });
  it('resets after a missed day with no grace banked', () => {
    // Jan 4 uses the grace day the streak began with, Jan 5 ends it.
    const r = computeStreak(range('2026-01-01', 3), '2026-01-06');
    expect(r.current).toBe(0);
    expect(r.longest).toBe(3);
    expect(r.graceDays).toEqual([]);
  });
  it('begins again with a grace day after a reset', () => {
    const again = [...range('2026-01-01', 3), ...range('2026-01-10', 2)];
    expect(computeStreak(again, '2026-01-11')).toMatchObject({ current: 2, longest: 3, graceBanked: 1 });
    expect(computeStreak(again, '2026-01-13')).toMatchObject({ current: 2, graceBanked: 0, graceDays: ['2026-01-12'] });
  });
  it('earns a grace day every 7 active days, banked up to 2', () => {
    // The first one is spent on Jan 3, and seven more days in a row earn the next.
    const spent = [...range('2026-01-01', 2), ...range('2026-01-04', 7)];
    expect(computeStreak(spent.slice(0, -1), '2026-01-09').graceBanked).toBe(0);
    expect(computeStreak(spent, '2026-01-10')).toMatchObject({ current: 9, graceBanked: 1 });
    expect(computeStreak(range('2026-01-01', 7), '2026-01-07').graceBanked).toBe(2);
    expect(computeStreak(range('2026-01-01', 28), '2026-01-28').graceBanked).toBe(2);
  });
  it('spends a grace day on a miss and keeps the streak', () => {
    const days = [...range('2026-01-01', 7), ...range('2026-01-09', 2)];
    const r = computeStreak(days, '2026-01-10');
    expect(r.current).toBe(9);
    expect(r.graceBanked).toBe(1);
    expect(r.graceDays).toEqual(['2026-01-08']);
  });
  it('resets when misses outrun the bank', () => {
    const days = range('2026-01-01', 7);
    // Jan 8 and 9 use the two grace days, Jan 10 breaks the streak.
    expect(computeStreak(days, '2026-01-10')).toMatchObject({ current: 7, graceBanked: 0, graceDays: ['2026-01-08', '2026-01-09'] });
    const r = computeStreak(days, '2026-01-11');
    expect(r.current).toBe(0);
    expect(r.longest).toBe(7);
  });
  it('holds the streak open with a trailing grace day', () => {
    const r = computeStreak(range('2026-01-01', 7), '2026-01-09');
    expect(r.current).toBe(7);
    expect(r.graceDays).toEqual(['2026-01-08']);
  });
  it('is repaired by backfilling a missed day', () => {
    // Two days missed: one more than grace covers.
    const broken = [...range('2026-01-01', 3), '2026-01-06'];
    expect(computeStreak(broken, '2026-01-06').current).toBe(1);
    expect(computeStreak([...broken, '2026-01-05'], '2026-01-06').current).toBe(5);
  });
  it('starting with a grace day never makes a streak, or the longest one, shorter than it was without', () => {
    // The rule before: the same, with nothing banked at the start.
    const before = (days: boolean[]) => {
      let run = 0, bank = 0, longest = 0;
      for (const active of days) {
        if (active) {
          run++;
          if (run % 7 === 0) bank = Math.min(2, bank + 1);
          longest = Math.max(longest, run);
        } else if (run > 0 && bank > 0) bank--;
        else run = bank = 0;
      }
      return { current: run, longest };
    };
    // Repeatable pseudo-random histories of up to a year, from patchy to nearly perfect.
    let seed = 20260101;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const all = range('2026-01-01', 365);
    let helped = 0;
    for (let n = 0; n < 1500; n++) {
      const likely = 0.5 + random() * 0.47;
      // The first and last days are active: a streak begins with one, and today is never counted as missed.
      const length = 20 + Math.floor(random() * 345);
      const days = Array.from({ length }, (_, i) => i === 0 || i === length - 1 || random() < likely);
      const was = before(days);
      const is = computeStreak(all.filter((_, i) => days[i]), all[length - 1]!);
      expect(is.current, `history ${n}`).toBeGreaterThanOrEqual(was.current);
      expect(is.longest, `history ${n}`).toBeGreaterThanOrEqual(was.longest);
      expect(is.graceBanked).toBeLessThanOrEqual(2);
      if (is.longest > was.longest) helped++;
    }
    expect(helped).toBeGreaterThan(100);
  });
  it('ignores duplicates, order, and future dates', () => {
    const r = computeStreak(['2026-01-02', '2026-01-01', '2026-01-02', '2026-02-01'], '2026-01-02');
    expect(r.current).toBe(2);
    expect(r.totalActiveDays).toBe(2);
  });
});

describe('group xp', () => {
  it('rewards breadth and is size-normalized', () => {
    expect(dayXp(4, 8)).toBe(50);
    expect(dayXp(2, 4)).toBe(50);
    expect(dayXp(8, 8)).toBe(150);
    expect(dayXp(40, 40)).toBe(150);
    expect(dayXp(1, 3)).toBe(33);
    expect(dayXp(0, 8)).toBe(0);
  });
  it('gives nothing to a group of one', () => {
    expect(dayXp(1, 1)).toBe(0);
    expect(weekXp(1, 1)).toBe(0);
  });
  it('never exceeds the cap even with bad input', () => {
    expect(dayXp(9, 8)).toBe(150);
    expect(weekXp(9, 8)).toBe(200);
  });
  it('computes the weekly bonus', () => {
    expect(weekXp(4, 8)).toBe(100);
    expect(weekXp(8, 8)).toBe(200);
  });
  it('levels up on the documented curve', () => {
    expect(xpForNextLevel(1)).toBe(300);
    expect(xpForNextLevel(2)).toBe(400);
    expect(xpAtLevel(1)).toBe(0);
    expect(xpAtLevel(2)).toBe(300);
    expect(xpAtLevel(14)).toBe(11700);
    expect(levelForXp(0)).toEqual({ level: 1, into: 0, needed: 300 });
    expect(levelForXp(299).level).toBe(1);
    expect(levelForXp(300)).toEqual({ level: 2, into: 0, needed: 400 });
    expect(levelForXp(11700).level).toBe(14);
    for (let l = 1; l < 40; l++) expect(levelForXp(xpAtLevel(l)).level).toBe(l);
  });
});

describe('sessions', () => {
  const base = { type: 'bible', source: 'physical', passages: [], durationSec: null, localDate: '2026-01-01', title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false } as const;
  it('needs a passage, a duration, or a title', () => {
    expect(sessionInputSchema.safeParse(base).success).toBe(false);
    expect(sessionInputSchema.safeParse({ ...base, passages: ['JHN.3.16'] }).success).toBe(true);
    expect(sessionInputSchema.safeParse({ ...base, durationSec: 600 }).success).toBe(true);
    expect(sessionInputSchema.safeParse({ ...base, title: 'My Utmost for His Highest' }).success).toBe(true);
  });
  it('rejects bad references and over-long sessions', () => {
    expect(sessionInputSchema.safeParse({ ...base, passages: ['HEZ.3.4'] }).success).toBe(false);
    expect(sessionInputSchema.safeParse({ ...base, durationSec: 8 * 3600 + 1 }).success).toBe(false);
    expect(sessionInputSchema.safeParse({ ...base, durationSec: 60, localDate: 'yesterday' }).success).toBe(false);
  });
  it('decides what makes a day active', () => {
    expect(isQualifying({ type: 'bible', durationSec: 119, passages: [], title: '' })).toBe(false);
    expect(isQualifying({ type: 'bible', durationSec: 120, passages: [], title: '' })).toBe(true);
    expect(isQualifying({ type: 'bible', durationSec: null, passages: ['JHN.3.16'], title: '' })).toBe(true);
    expect(isQualifying({ type: 'prayer', durationSec: 30, passages: [], title: 'Morning prayer' })).toBe(true);
    expect(isQualifying({ type: 'sermon', durationSec: 30, passages: [], title: 'Sunday' })).toBe(false);
  });
});

import { VERSE_OF_DAY, verseOfDay } from './votd';
import { parseRangeId } from './refs';
describe('verse of the day', () => {
  it('has a valid, distinct reference for every day of a leap year', () => {
    expect(VERSE_OF_DAY.length).toBeGreaterThanOrEqual(366);
    expect(new Set(VERSE_OF_DAY).size).toBe(VERSE_OF_DAY.length);
    for (const id of VERSE_OF_DAY) expect(parseRangeId(id)).not.toBeNull();
  });
  it('is stable for a date and differs day to day', () => {
    expect(verseOfDay('2026-01-01')).toBe(VERSE_OF_DAY[0]);
    expect(verseOfDay('2028-12-31')).toBe(VERSE_OF_DAY[365 % VERSE_OF_DAY.length]);
    expect(verseOfDay('2026-03-01')).not.toBe(verseOfDay('2026-03-02'));
  });
});
