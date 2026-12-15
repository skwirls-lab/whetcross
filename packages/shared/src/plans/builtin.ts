/**
 * Built-in reading plans. They are generated from the canon and two checked-in schedules, so they need no
 * database documents: the app and Functions both build a plan's days from its id.
 */
import { BOOKS, book, isBookId, type BookId } from '../books';
import { normalizeRanges, parseRangeId, rangeId, wholeChapters, type VerseRange } from '../refs';
import { parseChapterId } from '../versification';
import type { PlanDay } from '../types';
import chronological from './chronological.json';
import mcheyne from './mcheyne.json';

export interface BuiltinPlan {
  id: string;
  title: string;
  description: string;
  emoji: string;
  color: string;
  topics: string[];
  dayCount: number;
  days: () => PlanDay[];
}

type Chapter = [BookId, number];

const chaptersOfBooks = (ids: readonly BookId[]): Chapter[] => ids.flatMap((b) => Array.from({ length: book(b).chapters }, (_, i): Chapter => [b, i + 1]));

/** Merges neighbouring chapters of the same book into one range, keeping reading order. */
function toPassages(chapters: Chapter[]): string[] {
  const out: VerseRange[] = [];
  for (const [b, c] of chapters) {
    const last = out[out.length - 1];
    if (last && last.book === b && last.c2 === c - 1) out[out.length - 1] = wholeChapters(b, last.c1, c);
    else out.push(wholeChapters(b, c));
  }
  return out.map(rangeId);
}

/** Splits chapters into `days` nearly equal parts, in order. */
export function spread(chapters: Chapter[], days: number): Chapter[][] {
  return Array.from({ length: days }, (_, i) => chapters.slice(Math.floor((i * chapters.length) / days), Math.floor(((i + 1) * chapters.length) / days)));
}

const day = (n: number, passages: string[]): PlanDay => ({ n, title: '', passages, blocks: [] });

/** Turns a schedule entry ("GEN.1" or "PSA.119.1-PSA.119.24") into a range. */
export function scheduleRange(s: string): VerseRange | null {
  const ch = parseChapterId(s);
  if (ch) return wholeChapters(ch.book, ch.chapter);
  return parseRangeId(s);
}

function fromSchedule(schedule: string[][], merge: boolean): PlanDay[] {
  return schedule.map((entries, i) => {
    const ranges = entries.map(scheduleRange).filter((r): r is VerseRange => r !== null);
    if (!merge) {
      // Keep the published order of readings; only join chapters that follow one another.
      const out: VerseRange[] = [];
      for (const r of ranges) {
        const last = out[out.length - 1];
        const joined = last && last.book === r.book ? normalizeRanges([last, r]) : [];
        if (joined.length === 1) out[out.length - 1] = joined[0]!;
        else out.push(r);
      }
      return day(i + 1, out.map(rangeId));
    }
    return day(i + 1, normalizeRanges(ranges).map(rangeId));
  });
}

const OT = BOOKS.filter((b) => b.testament === 'OT').map((b) => b.id);
const NT = BOOKS.filter((b) => b.testament === 'NT').map((b) => b.id);

function psalmsAndProverbs(): PlanDay[] {
  const psalms = spread(chaptersOfBooks(['PSA']), 31);
  return psalms.map((p, i) => day(i + 1, toPassages([...p, ['PRO', i + 1]])));
}

export const BUILTIN_PLANS: readonly BuiltinPlan[] = [
  { id: 'b_bible-year', title: 'The Bible in a Year', description: 'Genesis to Revelation in order, three or four chapters a day.', emoji: '📖', color: 'amber', topics: ['Whole Bible'], dayCount: 365, days: () => spread(chaptersOfBooks([...OT, ...NT]), 365).map((c, i) => day(i + 1, toPassages(c))) },
  { id: 'b_chronological', title: 'Chronological Bible in a Year', description: 'The whole Bible in the order the events happened.', emoji: '🧭', color: 'teal', topics: ['Whole Bible'], dayCount: chronological.length, days: () => fromSchedule(chronological, false) },
  { id: 'b_mcheyne', title: "M'Cheyne Reading Plan", description: 'Four readings a day: the Old Testament once, and the New Testament and Psalms twice, in a year.', emoji: '🕯️', color: 'violet', topics: ['Whole Bible'], dayCount: mcheyne.length, days: () => fromSchedule(mcheyne, false) },
  { id: 'b_nt-90', title: 'New Testament in 90 Days', description: 'Matthew to Revelation, about three chapters a day.', emoji: '✝️', color: 'sky', topics: ['New Testament'], dayCount: 90, days: () => spread(chaptersOfBooks(NT), 90).map((c, i) => day(i + 1, toPassages(c))) },
  { id: 'b_gospels-30', title: 'The Gospels in 30 Days', description: 'Walk with Jesus through Matthew, Mark, Luke, and John in a month.', emoji: '👣', color: 'emerald', topics: ['Gospels', 'Jesus'], dayCount: 30, days: () => spread(chaptersOfBooks(['MAT', 'MRK', 'LUK', 'JHN']), 30).map((c, i) => day(i + 1, toPassages(c))) },
  { id: 'b_psalms-proverbs', title: 'Psalms and Proverbs in 31 Days', description: 'Five psalms and one chapter of Proverbs each day.', emoji: '🌿', color: 'rose', topics: ['Wisdom', 'Worship'], dayCount: 31, days: psalmsAndProverbs },
];

/** "Pick a book": id is `b_book_<BOOK>_<chaptersPerDay>`. */
export function bookPlan(b: BookId, perDay: number): BuiltinPlan {
  const info = book(b);
  const n = Math.max(1, Math.min(10, Math.floor(perDay)));
  const dayCount = Math.ceil(info.chapters / n);
  return {
    id: `b_book_${b}_${n}`,
    title: `${info.name}, ${n === 1 ? 'a chapter' : `${n} chapters`} a day`,
    description: `Read ${info.name} in ${dayCount} ${dayCount === 1 ? 'day' : 'days'}.`,
    emoji: '📜',
    color: 'stone',
    topics: [info.testament === 'OT' ? 'Old Testament' : 'New Testament'],
    dayCount,
    days: () => Array.from({ length: dayCount }, (_, i) => day(i + 1, toPassages(chaptersOfBooks([b]).slice(i * n, (i + 1) * n)))),
  };
}

export const isBuiltinPlanId = (id: string) => id.startsWith('b_');

const cache = new Map<string, PlanDay[]>();

export function builtinPlan(id: string): BuiltinPlan | null {
  const fixed = BUILTIN_PLANS.find((p) => p.id === id);
  if (fixed) return fixed;
  const m = /^b_book_([A-Z0-9]{3})_(\d{1,2})$/.exec(id);
  return m && isBookId(m[1]) ? bookPlan(m[1], Number(m[2])) : null;
}

export function builtinDays(id: string): PlanDay[] | null {
  const plan = builtinPlan(id);
  if (!plan) return null;
  let days = cache.get(id);
  if (!days) cache.set(id, (days = plan.days()));
  return days;
}
