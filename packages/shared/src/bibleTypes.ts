import type { BookId } from './books';

/**
 * A rendering block. `p` = prose paragraph (segments flow inline), `q` = poetry (each segment is a line),
 * `h` = heading (one segment, verse 0). Each segment is [verseNumber, text].
 */
export interface Block {
  k: 'p' | 'q' | 'h';
  s: [number, string][];
}

export interface ChapterContent {
  /** Plain text per verse; index = verse number - 1. An empty string means the translation omits the verse. */
  verses: string[];
  /** Optional layout from the source. When absent the chapter renders one verse per paragraph. */
  blocks?: Block[];
}

export interface BookContent {
  translation: string;
  book: BookId;
  chapters: ChapterContent[];
}

export interface TranslationMeta {
  id: string;
  name: string;
  copyright: string;
  kind: 'local' | 'remote';
  offlineAllowed: boolean;
  bytes?: number;
}
