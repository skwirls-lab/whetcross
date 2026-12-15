import { describe, it, expect } from 'vitest';
import { BOOKS, isBookId, type BookId } from '../books';
import { ALL_CHAPTER_IDS, versesIn } from '../versification';
import mcheyne from './mcheyne.json';
import chronological from './chronological.json';

/** A reading resolved to one chapter and an inclusive verse span. */
interface Piece {
  book: BookId;
  chapter: number;
  from: number;
  to: number;
}

const WHOLE = /^([A-Z0-9]{3})\.([1-9]\d*)$/;
const RANGE = /^([A-Z0-9]{3})\.([1-9]\d*)\.([1-9]\d*)-([A-Z0-9]{3})\.([1-9]\d*)\.([1-9]\d*)$/;

/** Parses `BOOK.CHAPTER` or `BOOK.CHAPTER.VERSE-BOOK.CHAPTER.VERSE` (one chapter per string); null when invalid. */
function parseReading(s: unknown): Piece | null {
  if (typeof s !== 'string') return null;
  const w = WHOLE.exec(s);
  if (w) {
    const [, b, c] = w;
    const chapter = Number(c);
    if (!isBookId(b)) return null;
    const n = versesIn(b, chapter);
    return n > 0 ? { book: b, chapter, from: 1, to: n } : null;
  }
  const r = RANGE.exec(s);
  if (!r) return null;
  const [, b1, c1, v1, b2, c2, v2] = r;
  if (!isBookId(b1) || b1 !== b2 || c1 !== c2) return null;
  const chapter = Number(c1);
  const from = Number(v1);
  const to = Number(v2);
  const n = versesIn(b1, chapter);
  if (n === 0 || from > to || to > n) return null;
  // A span that is the whole chapter must be written as the chapter id, so there is one spelling per reading.
  if (from === 1 && to === n) return null;
  return { book: b1, chapter, from, to };
}

/** How many times each verse of each chapter is read: `counts.get('GEN.1')[0]` is Genesis 1:1. */
function verseCounts(plan: string[][]): Map<string, number[]> {
  const counts = new Map<string, number[]>();
  for (const id of ALL_CHAPTER_IDS) {
    const [b, c] = id.split('.') as [BookId, string];
    counts.set(id, new Array<number>(versesIn(b, Number(c))).fill(0));
  }
  for (const day of plan) {
    for (const s of day) {
      const p = parseReading(s);
      if (!p) continue; // reported by the format test
      const arr = counts.get(`${p.book}.${p.chapter}`)!;
      for (let v = p.from; v <= p.to; v++) arr[v - 1]! += 1;
    }
  }
  return counts;
}

/** Chapters (with the offending verses) that are not read exactly `expected(chapterId)` times in every verse. */
function coverageErrors(plan: string[][], expected: (book: BookId) => number): string[] {
  const errors: string[] = [];
  for (const [id, arr] of verseCounts(plan)) {
    const want = expected(id.split('.')[0] as BookId);
    const bad = arr.flatMap((n, i) => (n === want ? [] : [`v${i + 1}x${n}`]));
    if (bad.length) errors.push(`${id} expected x${want}: ${bad.join(' ')}`);
  }
  return errors;
}

/**
 * Per chapter, the pieces in plan order must form complete passes: each pass starts at verse 1, continues
 * without gap or overlap, and ends at the last verse before the next pass starts.
 */
function passErrors(plan: string[][]): string[] {
  const errors: string[] = [];
  const next = new Map<string, number>();
  for (const [d, day] of plan.entries()) {
    for (const s of day) {
      const p = parseReading(s);
      if (!p) continue;
      const id = `${p.book}.${p.chapter}`;
      const want = next.get(id) ?? 1;
      if (p.from !== want) errors.push(`day ${d + 1}: ${s} starts at verse ${p.from}, expected ${want}`);
      next.set(id, p.to === versesIn(p.book, p.chapter) ? 1 : p.to + 1);
    }
  }
  for (const [id, v] of next) if (v !== 1) errors.push(`${id} left unfinished at verse ${v}`);
  return errors;
}

const TESTAMENT = new Map(BOOKS.map((b) => [b.id, b.testament]));

const plans: [string, string[][]][] = [
  ["M'Cheyne", mcheyne],
  ['chronological', chronological],
];

describe.each(plans)('%s schedule', (_name, plan) => {
  it('has exactly 365 days, none empty', () => {
    expect(Array.isArray(plan)).toBe(true);
    expect(plan).toHaveLength(365);
    expect(plan.filter((day) => !Array.isArray(day) || day.length === 0)).toEqual([]);
  });

  it('uses only valid reading strings', () => {
    const invalid = plan.flatMap((day, d) => day.filter((s) => parseReading(s) === null).map((s) => `day ${d + 1}: ${String(s)}`));
    expect(invalid).toEqual([]);
  });

  it('never repeats a reading within a day', () => {
    const dupes = plan.flatMap((day, d) => (new Set(day).size === day.length ? [] : [`day ${d + 1}`]));
    expect(dupes).toEqual([]);
  });
});

describe("M'Cheyne coverage", () => {
  it('has four readings (family ×2, secret ×2) worth of chapters every day', () => {
    expect(mcheyne.filter((day) => day.length < 4).map((day) => day.join(' '))).toEqual([]);
  });

  it('reads the Old Testament outside Psalms once, and the New Testament and Psalms twice', () => {
    const expected = (b: BookId) => (TESTAMENT.get(b) === 'NT' || b === 'PSA' ? 2 : 1);
    expect(coverageErrors(mcheyne, expected)).toEqual([]);
  });

  it('reads verse-split chapters in order with no gaps or overlap in each pass', () => {
    expect(passErrors(mcheyne)).toEqual([]);
  });
});

describe('chronological coverage', () => {
  it('reads every verse of all 1,189 chapters exactly once', () => {
    expect(ALL_CHAPTER_IDS).toHaveLength(1189);
    expect(coverageErrors(chronological, () => 1)).toEqual([]);
  });

  it('touches every chapter', () => {
    const seen = new Set(chronological.flat().map((s) => s.split('-')[0]!.split('.').slice(0, 2).join('.')));
    expect(ALL_CHAPTER_IDS.filter((id) => !seen.has(id))).toEqual([]);
  });
});
