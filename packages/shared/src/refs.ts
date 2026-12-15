/**
 * Scripture references.
 *
 * A verse id is `BOOK.CHAPTER.VERSE` ("JHN.3.16"); a range id is `JHN.3.16-JHN.3.18`. Ranges never cross books.
 * `parseReferences` reads what people type ("Jn 3:16-18", "Ps 23; 121", "Romans 8:28–30, 38-39", "Jude 5").
 */
import { BOOKS, BOOK_ALIASES, book, bookIndex, findBook, isBookId, type BookId } from './books';
import { chapterId, verseExists, verseOrdinal, versesIn, type ChapterId } from './versification';

export interface VerseRange {
  book: BookId;
  c1: number;
  v1: number;
  c2: number;
  v2: number;
}

export interface VerseRef {
  book: BookId;
  chapter: number;
  verse: number;
}

// ---------- ids ----------

export function verseId(b: BookId, chapter: number, verse: number): string {
  return `${b}.${chapter}.${verse}`;
}

export function parseVerseId(id: string, translation?: string): VerseRef | null {
  const m = /^([1-3A-Z]{3})\.(\d{1,3})\.(\d{1,3})$/.exec(id);
  if (!m || !isBookId(m[1])) return null;
  const chapter = Number(m[2]);
  const verse = Number(m[3]);
  return verseExists(m[1], chapter, verse, translation) ? { book: m[1], chapter, verse } : null;
}

export function rangeId(r: VerseRange): string {
  const a = verseId(r.book, r.c1, r.v1);
  return r.c1 === r.c2 && r.v1 === r.v2 ? a : `${a}-${verseId(r.book, r.c2, r.v2)}`;
}

/** Parses a verse id or range id. Returns null for anything malformed, out of range, reversed, or cross-book. */
export function parseRangeId(id: string, translation?: string): VerseRange | null {
  if (typeof id !== 'string') return null;
  const [a, b, extra] = id.split('-');
  if (!a || extra !== undefined) return null;
  const start = parseVerseId(a, translation);
  if (!start) return null;
  const end = b === undefined ? start : parseVerseId(b, translation);
  if (!end || end.book !== start.book) return null;
  if (verseOrdinal(end.book, end.chapter, end.verse) < verseOrdinal(start.book, start.chapter, start.verse)) return null;
  return { book: start.book, c1: start.chapter, v1: start.verse, c2: end.chapter, v2: end.verse };
}

export function isValidRange(r: VerseRange, translation?: string): boolean {
  return (
    isBookId(r.book) &&
    verseExists(r.book, r.c1, r.v1, translation) &&
    verseExists(r.book, r.c2, r.v2, translation) &&
    verseOrdinal(r.book, r.c2, r.v2) >= verseOrdinal(r.book, r.c1, r.v1)
  );
}

export function wholeChapters(b: BookId, c1: number, c2 = c1): VerseRange {
  return { book: b, c1, v1: 1, c2, v2: versesIn(b, c2) };
}

// ---------- derived facts ----------

export function isWholeChapters(r: VerseRange): boolean {
  return r.v1 === 1 && r.v2 >= versesIn(r.book, r.c2);
}

/** Chapters a range touches, fully or partly. */
export function chaptersOf(r: VerseRange): ChapterId[] {
  const out: ChapterId[] = [];
  for (let c = r.c1; c <= r.c2; c++) out.push(chapterId(r.book, c));
  return out;
}

export function chaptersOfAll(ranges: VerseRange[]): ChapterId[] {
  return [...new Set(ranges.flatMap(chaptersOf))];
}

export function verseCount(r: VerseRange, translation?: string): number {
  if (r.c1 === r.c2) return r.v2 - r.v1 + 1;
  let n = versesIn(r.book, r.c1, translation) - r.v1 + 1;
  for (let c = r.c1 + 1; c < r.c2; c++) n += versesIn(r.book, c, translation);
  return n + r.v2;
}

/** Splits a range into one entry per chapter: [chapter, firstVerse, lastVerse]. */
export function splitByChapter(r: VerseRange, translation?: string): { chapter: number; v1: number; v2: number }[] {
  const out = [];
  for (let c = r.c1; c <= r.c2; c++) {
    out.push({ chapter: c, v1: c === r.c1 ? r.v1 : 1, v2: c === r.c2 ? r.v2 : versesIn(r.book, c, translation) });
  }
  return out;
}

export function compareRanges(a: VerseRange, b: VerseRange): number {
  return verseOrdinal(a.book, a.c1, a.v1) - verseOrdinal(b.book, b.c1, b.v1) || verseOrdinal(a.book, a.c2, a.v2) - verseOrdinal(b.book, b.c2, b.v2);
}

/** Sorts ranges and merges ones that overlap or touch. */
export function normalizeRanges(ranges: VerseRange[]): VerseRange[] {
  const sorted = [...ranges].sort(compareRanges);
  const out: VerseRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.book === r.book && adjacentOrOverlapping(last, r)) {
      if (verseOrdinal(r.book, r.c2, r.v2) > verseOrdinal(last.book, last.c2, last.v2)) {
        last.c2 = r.c2;
        last.v2 = r.v2;
      }
    } else out.push({ ...r });
  }
  return out;
}

function adjacentOrOverlapping(a: VerseRange, b: VerseRange): boolean {
  const aEnd = verseOrdinal(a.book, a.c2, a.v2);
  const bStart = verseOrdinal(b.book, b.c1, b.v1);
  if (bStart <= aEnd + 1) return true;
  // end of one chapter followed by verse 1 of the next
  return b.c1 === a.c2 + 1 && b.v1 === 1 && a.v2 >= versesIn(a.book, a.c2);
}

// ---------- formatting ----------

const DASH = '–';

export function formatRange(r: VerseRange, opts: { short?: boolean } = {}): string {
  const info = book(r.book);
  const name = opts.short ? info.short : info.name;
  const single = info.chapters === 1;
  if (isWholeChapters(r)) {
    if (single) return name;
    return r.c1 === r.c2 ? `${name} ${r.c1}` : `${name} ${r.c1}${DASH}${r.c2}`;
  }
  if (single) return r.v1 === r.v2 ? `${name} ${r.v1}` : `${name} ${r.v1}${DASH}${r.v2}`;
  if (r.c1 === r.c2) return r.v1 === r.v2 ? `${name} ${r.c1}:${r.v1}` : `${name} ${r.c1}:${r.v1}${DASH}${r.v2}`;
  return `${name} ${r.c1}:${r.v1}${DASH}${r.c2}:${r.v2}`;
}

export function formatRanges(ranges: VerseRange[], opts: { short?: boolean } = {}): string {
  return ranges.map((r) => formatRange(r, opts)).join('; ');
}

// ---------- parsing ----------

function aliasPattern(alias: string): string {
  let m = /^(first|second|third|1st|2nd|3rd)(.+)$/.exec(alias);
  if (m) return `${m[1]}\\s*${m[2]}`;
  m = /^([1-3])(.+)$/.exec(alias);
  if (m) return `${m[1]}\\s*${m[2]}`;
  m = /^(i{1,3})(samuel|sam|kings|kgs|chronicles|chr|corinthians|cor|thessalonians|thess|timothy|tim|peter|pet|john|jn)$/.exec(alias);
  if (m) return `${m[1]}\\s*${m[2]}`;
  m = /^(song|revelation|acts)of(the)?(.+)$/.exec(alias);
  if (m) return `${m[1]}\\s*of\\s*${m[2] ? 'the\\s*' : ''}${m[3]}`;
  return alias;
}

const BOOK_RE_SRC = `(?:${BOOK_ALIASES.map(aliasPattern).join('|')})`;
const NUM = '\\d{1,3}';
const SEP = '\\s*[-–—]\\s*';
// One segment: "3:16-4:2", "3:16-18", "3:16", "3-4", "3"
const seg = (g: string) => `${g}${NUM})(?:\\s*[:.]\\s*${g}${NUM}))?(?:${SEP}${g}${NUM})(?:\\s*[:.]\\s*${g}${NUM}))?)?`;
const SEG_SRC = seg('(');
const SEG_NC = seg('(?:');
const TAIL_SRC = `${SEG_NC}(?:\\s*[,;]\\s*(?:and\\s+)?${SEG_NC})*`;
const REF_RE = new RegExp(`(?<![A-Za-z0-9])(${BOOK_RE_SRC})\\.?\\s*(${TAIL_SRC})(?![0-9:])`, 'gi');
const SEG_RE = new RegExp(`^\\s*(?:and\\s+)?${SEG_SRC}\\s*$`, 'i');
const BOOK_ONLY_RE = new RegExp(`^\\s*(${BOOK_RE_SRC})\\.?\\s*$`, 'i');

export interface FoundReference {
  start: number;
  end: number;
  text: string;
  ranges: VerseRange[];
}

function parseTail(b: BookId, tail: string, translation?: string): VerseRange[] | null {
  const single = book(b).chapters === 1;
  const out: VerseRange[] = [];
  let verseContext: number | null = null; // chapter that bare numbers refer to, after a "c:v" and a comma
  const parts = tail.split(/([,;])/);
  for (let i = 0; i < parts.length; i += 2) {
    const sep = i === 0 ? ';' : parts[i - 1];
    const m = SEG_RE.exec(parts[i]!);
    if (!m) return null;
    const a = Number(m[1]);
    const av = m[2] !== undefined ? Number(m[2]) : undefined;
    const c = m[3] !== undefined ? Number(m[3]) : undefined;
    const cv = m[4] !== undefined ? Number(m[4]) : undefined;
    if (sep === ';') verseContext = null;
    let r: VerseRange;
    if (av !== undefined) {
      // "c:v", "c:v-v2", "c:v-c2:v2"
      if (c === undefined) r = { book: b, c1: a, v1: av, c2: a, v2: av };
      else if (cv !== undefined) r = { book: b, c1: a, v1: av, c2: c, v2: cv };
      else r = { book: b, c1: a, v1: av, c2: a, v2: c };
      verseContext = r.c2;
    } else if (cv !== undefined) {
      // "3-4:5": chapter 3 verse 1 through 4:5
      r = { book: b, c1: a, v1: 1, c2: c!, v2: cv };
      verseContext = r.c2;
    } else if (verseContext !== null) {
      r = { book: b, c1: verseContext, v1: a, c2: verseContext, v2: c ?? a };
    } else if (single && !(a === 1 && c === undefined)) {
      // "Jude 5", "Jude 5-7" are verses; bare "Jude 1" is the whole book
      r = { book: b, c1: 1, v1: a, c2: 1, v2: c ?? a };
      verseContext = 1;
    } else {
      const last = c ?? a;
      r = { book: b, c1: a, v1: 1, c2: last, v2: versesIn(b, last, translation) };
    }
    if (!isValidRange(r, translation)) return null;
    out.push(r);
  }
  return out;
}

/** Finds every reference inside free text, with positions. Invalid references are skipped. */
export function findReferences(text: string, opts: { translation?: string; strict?: boolean } = {}): FoundReference[] {
  const out: FoundReference[] = [];
  REF_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REF_RE.exec(text))) {
    const raw = m[1]!;
    const b = findBook(raw);
    if (!b) continue;
    if (opts.strict) {
      // In prose, require a capital letter or digit and skip two-letter abbreviations ("is 3", "am 5").
      const compact = raw.replace(/[\s.]/g, '');
      if (compact.length < 3 || !/^[A-Z0-9]/.test(raw)) continue;
    }
    let tail = m[2]!;
    let ranges = parseTail(b, tail, opts.translation);
    // If a later list item is invalid ("John 3:16, 99"), fall back to the longest valid prefix.
    while (!ranges && /[,;]/.test(tail)) {
      tail = tail.slice(0, Math.max(tail.lastIndexOf(','), tail.lastIndexOf(';'))).trimEnd();
      ranges = parseTail(b, tail, opts.translation);
    }
    if (!ranges) continue;
    const end = m.index + m[0].indexOf(m[2]!) + tail.length;
    REF_RE.lastIndex = end;
    out.push({ start: m.index, end, text: text.slice(m.index, end), ranges });
  }
  return out;
}

/**
 * Parses text that is meant to be only references ("John 3:16; Ps 23"). Returns null if any part is not a
 * valid reference. A bare book name ("Jude", "Ruth") means the whole book.
 */
export function parseReferences(input: string, translation?: string): VerseRange[] | null {
  const text = input.trim();
  if (!text) return null;
  const whole = BOOK_ONLY_RE.exec(text);
  if (whole) {
    const b = findBook(whole[1]!);
    return b ? [wholeChapters(b, 1, book(b).chapters)] : null;
  }
  const found = findReferences(text, { translation });
  if (!found.length) return null;
  let pos = 0;
  for (const f of found) {
    if (!/^[\s,;]*(?:and\s+)?$/i.test(text.slice(pos, f.start))) return null;
    pos = f.end;
  }
  if (!/^[\s,;.]*$/.test(text.slice(pos))) return null;
  return found.flatMap((f) => f.ranges);
}

export function bookOrder(a: BookId, b: BookId): number {
  return bookIndex(a) - bookIndex(b);
}

export { BOOKS };
