import { BOOKS, book, bookIndex, isBookId, type BookId } from './books';
import data from './versification.gen.json';

const canonical = data.canonical as Record<BookId, number[]>;
const overrides = data.overrides as Record<string, Record<string, number>>;

/** Verses the critical-text translations leave out; they render as "omitted" rather than as an error. */
export const KNOWN_OMISSIONS: ReadonlySet<string> = new Set(data.omissions);

/** Number of verses in a chapter, or 0 when the chapter does not exist. */
export function versesIn(b: BookId, chapter: number, translation?: string): number {
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > book(b).chapters) return 0;
  const o = translation ? overrides[translation]?.[`${b}.${chapter}`] : undefined;
  return o ?? canonical[b]![chapter - 1]!;
}

export function chapterExists(b: BookId, chapter: number): boolean {
  return versesIn(b, chapter) > 0;
}

export function verseExists(b: BookId, chapter: number, verse: number, translation?: string): boolean {
  return Number.isInteger(verse) && verse >= 1 && verse <= versesIn(b, chapter, translation);
}

/** A stable sortable number for a verse: book order, chapter, verse. */
export function verseOrdinal(b: BookId, chapter: number, verse: number): number {
  return bookIndex(b) * 1_000_000 + chapter * 1000 + verse;
}

export type ChapterId = `${BookId}.${number}`;

export function chapterId(b: BookId, chapter: number): ChapterId {
  return `${b}.${chapter}`;
}

export function parseChapterId(id: string): { book: BookId; chapter: number } | null {
  const [b, c] = id.split('.');
  const chapter = Number(c);
  if (!isBookId(b) || !chapterExists(b, chapter)) return null;
  return { book: b, chapter };
}

export function nextChapter(b: BookId, chapter: number): { book: BookId; chapter: number } | null {
  if (chapter < book(b).chapters) return { book: b, chapter: chapter + 1 };
  const next = BOOKS[bookIndex(b) + 1];
  return next ? { book: next.id, chapter: 1 } : null;
}

export function prevChapter(b: BookId, chapter: number): { book: BookId; chapter: number } | null {
  if (chapter > 1) return { book: b, chapter: chapter - 1 };
  const prev = BOOKS[bookIndex(b) - 1];
  return prev ? { book: prev.id, chapter: prev.chapters } : null;
}

/** Every chapter id in canonical order. */
export const ALL_CHAPTER_IDS: readonly ChapterId[] = BOOKS.flatMap((b) =>
  Array.from({ length: b.chapters }, (_, i) => chapterId(b.id, i + 1)),
);
