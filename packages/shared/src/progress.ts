/**
 * Personal progress math. Everything here is pure: Functions call it after each session change, and a full
 * rebuild folds the same functions over every day, so the two can never disagree.
 */
import { BOOKS, book, type BookId } from './books';
import { STREAK, type SessionType } from './config';
import type { LocalDate } from './dates';
import { chaptersForPassages, isQualifying } from './schemas';
import { computeStreak } from './streak';
import type { Session, UserCoverage, UserDay, UserStats } from './types';
import { ALL_CHAPTER_IDS, chapterId } from './versification';

/** `late`: logged too long after its date to count for the streak (see isLateBackfill). */
export type DaySession = Pick<Session, 'type' | 'durationSec' | 'passages' | 'title'> & { hour: number; late?: boolean };

export const emptyDay = (date: LocalDate): UserDay => ({ date, seconds: 0, sessions: 0, qualifying: false, chapters: {}, byType: {}, byHour: {} });

export const emptyStats = (): UserStats => ({
  currentStreak: 0,
  longestStreak: 0,
  totalActiveDays: 0,
  graceBanked: STREAK.graceStart,
  graceDays: [],
  lastActive: null,
  activeDays: [],
  lateDays: [],
  totalSeconds: 0,
  totalSessions: 0,
  totalChapters: 0,
  secondsByType: {},
  secondsByHour: Array.from({ length: 24 }, () => 0),
});

export const emptyCoverage = (): UserCoverage => ({ chapters: {}, lastRead: {}, booksCompleted: {}, bibleCompletions: [] });

/** Totals for one calendar day from that day's sessions. */
export function summarizeDay(date: LocalDate, sessions: DaySession[]): UserDay {
  const day = emptyDay(date);
  let onTime = false;
  for (const s of sessions) {
    const sec = Math.max(0, s.durationSec ?? 0);
    day.sessions++;
    day.seconds += sec;
    if (isQualifying(s)) {
      day.qualifying = true;
      if (!s.late) onTime = true;
    }
    for (const c of chaptersForPassages(s.passages)) day.chapters[c] = (day.chapters[c] ?? 0) + 1;
    if (sec) {
      day.byType[s.type] = (day.byType[s.type] ?? 0) + sec;
      const h = String(Math.min(23, Math.max(0, Math.floor(s.hour))));
      day.byHour[h] = (day.byHour[h] ?? 0) + sec;
    }
  }
  if (day.qualifying && !onTime) day.late = true;
  return day;
}

function addMap<K extends string>(target: Partial<Record<K, number>>, add: Partial<Record<K, number>>, sign: 1 | -1) {
  for (const [k, v] of Object.entries(add) as [K, number][]) {
    const n = (target[k] ?? 0) + sign * v;
    if (n > 0) target[k] = n;
    else delete target[k];
  }
}

const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);

function bookComplete(chapters: Record<string, number>, b: BookId): boolean {
  for (let c = 1; c <= book(b).chapters; c++) if (!chapters[chapterId(b, c)]) return false;
  return true;
}

function timesThroughBible(chapters: Record<string, number>): number {
  let min = Infinity;
  for (const id of ALL_CHAPTER_IDS) {
    const n = chapters[id] ?? 0;
    if (n === 0) return 0;
    if (n < min) min = n;
  }
  return min;
}

/** Folds one day's change into coverage, in place. Exact only when days are folded in calendar order. */
function foldCoverage(c: UserCoverage, old: UserDay, after: UserDay): void {
  const touchedBooks = new Set<BookId>();
  addMap(c.chapters, old.chapters, -1);
  addMap(c.chapters, after.chapters, 1);
  for (const id of new Set([...Object.keys(old.chapters), ...Object.keys(after.chapters)])) {
    touchedBooks.add(id.split('.')[0] as BookId);
    if (!c.chapters[id]) delete c.lastRead[id];
    else if (after.chapters[id] && (!c.lastRead[id] || c.lastRead[id]! < after.date)) c.lastRead[id] = after.date;
  }
  for (const b of touchedBooks) {
    const done = bookComplete(c.chapters, b);
    if (done && !c.booksCompleted[b]) c.booksCompleted[b] = after.date;
    if (!done) delete c.booksCompleted[b];
  }
  if (touchedBooks.size) {
    const times = Object.keys(c.booksCompleted).length === BOOKS.length ? timesThroughBible(c.chapters) : 0;
    while (c.bibleCompletions.length < times) c.bibleCompletions.push(after.date);
    c.bibleCompletions.length = Math.min(c.bibleCompletions.length, times);
  }
}

/**
 * Whether replacing `before` with `after` can leave the dated parts of coverage (last read, book and Bible
 * completion dates) different from what a rebuild would compute. Folding a day in is exact only when nothing is
 * taken away and nothing later has been recorded: removing a chapter from a day may move its last-read date back
 * to an earlier day, and a chapter logged for an earlier date may complete a book that was really finished later.
 * When this returns true, recompute coverage with `coverageFromDays`.
 */
export function coverageNeedsReplay(coverage: Pick<UserCoverage, 'lastRead'>, before: UserDay | null, after: UserDay): boolean {
  const old = before?.chapters ?? {};
  for (const id of Object.keys(old)) if (!after.chapters[id]) return true;
  if (!Object.keys(after.chapters).some((id) => !old[id])) return false;
  for (const d of Object.values(coverage.lastRead ?? {})) if (d > after.date) return true;
  return false;
}

/** Coverage from scratch: every day folded in calendar order. This is what a full rebuild produces. */
export function coverageFromDays(days: UserDay[]): UserCoverage {
  const c = emptyCoverage();
  for (const d of [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) foldCoverage(c, emptyDay(d.date), d);
  return c;
}

/**
 * Replaces one day's contribution: subtracts `before`, adds `after`, and recomputes everything derived.
 * `today` is the user's current local date (the streak depends on it). The returned coverage is exact unless
 * `coverageNeedsReplay` says otherwise for this change.
 */
export function applyDay(stats: UserStats, coverage: UserCoverage, before: UserDay | null, after: UserDay, today: LocalDate): { stats: UserStats; coverage: UserCoverage } {
  const s: UserStats = { ...emptyStats(), ...stats, secondsByType: { ...stats.secondsByType }, secondsByHour: [...(stats.secondsByHour?.length === 24 ? stats.secondsByHour : emptyStats().secondsByHour)], activeDays: [...(stats.activeDays ?? [])] };
  const c: UserCoverage = { chapters: { ...coverage.chapters }, lastRead: { ...coverage.lastRead }, booksCompleted: { ...coverage.booksCompleted }, bibleCompletions: [...(coverage.bibleCompletions ?? [])] };
  const old = before ?? emptyDay(after.date);

  s.totalSeconds += after.seconds - old.seconds;
  s.totalSessions += after.sessions - old.sessions;
  s.totalChapters += sum(after.chapters) - sum(old.chapters);
  addMap<SessionType>(s.secondsByType, old.byType, -1);
  addMap<SessionType>(s.secondsByType, after.byType, 1);
  for (const [h, v] of Object.entries(old.byHour)) s.secondsByHour[Number(h)] = Math.max(0, (s.secondsByHour[Number(h)] ?? 0) - v);
  for (const [h, v] of Object.entries(after.byHour)) s.secondsByHour[Number(h)] = (s.secondsByHour[Number(h)] ?? 0) + v;

  const active = new Set(s.activeDays);
  if (after.qualifying) active.add(after.date);
  else active.delete(after.date);
  s.activeDays = [...active].sort();
  const late = new Set((stats.lateDays ?? []).filter((d) => active.has(d)));
  if (after.qualifying && after.late) late.add(after.date);
  else late.delete(after.date);
  s.lateDays = [...late].sort();
  const streak = computeStreak(s.activeDays, today, s.lateDays);
  s.currentStreak = streak.current;
  s.longestStreak = streak.longest;
  s.totalActiveDays = streak.totalActiveDays;
  s.graceBanked = streak.graceBanked;
  s.graceDays = streak.graceDays;
  s.lastActive = streak.lastActive;

  foldCoverage(c, old, after);
  return { stats: s, coverage: c };
}

// ----- milestones -----

export interface MilestoneDef {
  key: string;
  title: string;
  detail: string;
  emoji: string;
}

const STREAKS = [7, 30, 100, 365];
const HOURS = [10, 50, 100, 250, 500];
const SESSIONS = [1, 10, 50, 100, 500, 1000];

/** Every milestone the given progress has earned. Milestones are never taken away once awarded. */
export function milestonesFor(stats: UserStats, coverage: UserCoverage): MilestoneDef[] {
  const out: MilestoneDef[] = [];
  for (const n of SESSIONS) if (stats.totalSessions >= n) out.push(n === 1 ? { key: 'first-session', title: 'First entry', detail: 'You logged your first time in the Word.', emoji: '🌱' } : { key: `sessions-${n}`, title: `${n} entries`, detail: `You have logged ${n} times.`, emoji: '📓' });
  for (const n of STREAKS) if (stats.longestStreak >= n) out.push({ key: `streak-${n}`, title: `${n}-day streak`, detail: `${n} days in a row.`, emoji: n >= 100 ? '🏔️' : '🔥' });
  for (const n of HOURS) if (stats.totalSeconds >= n * 3600) out.push({ key: `hours-${n}`, title: `${n} hours`, detail: `${n} hours spent with God's Word and in prayer.`, emoji: '⏳' });
  for (const b of BOOKS) if (coverage.booksCompleted[b.id]) out.push({ key: `book-${b.id}`, title: `Finished ${b.name}`, detail: `You have read all of ${b.name}.`, emoji: '📖' });
  const done = (t: 'OT' | 'NT') => BOOKS.filter((b) => b.testament === t).every((b) => coverage.booksCompleted[b.id]);
  if (done('NT')) out.push({ key: 'new-testament', title: 'The whole New Testament', detail: 'Matthew through Revelation.', emoji: '✝️' });
  if (done('OT')) out.push({ key: 'old-testament', title: 'The whole Old Testament', detail: 'Genesis through Malachi.', emoji: '📜' });
  coverage.bibleCompletions.forEach((_, i) => out.push({ key: `bible-${i + 1}`, title: i === 0 ? 'The whole Bible' : `The whole Bible, ${i + 1} times`, detail: 'Genesis to Revelation.', emoji: '👑' }));
  return out;
}

/** Share of the Bible's chapters read at least once, 0–1. */
export function coverageFraction(coverage: Pick<UserCoverage, 'chapters'>): number {
  return Object.keys(coverage.chapters).length / ALL_CHAPTER_IDS.length;
}
