/// <reference lib="webworker" />
import { BOOKS, type BookContent, type BookId } from '@app/shared';

declare const self: DedicatedWorkerGlobalScope;

export interface SearchRequest {
  id: number;
  base: string;
  translation: string;
  query: string;
  testament: 'all' | 'OT' | 'NT';
  book: BookId | 'all';
  limit: number;
}
export interface SearchHit {
  book: BookId;
  chapter: number;
  verse: number;
  text: string;
}
export interface SearchResponse {
  id: number;
  hits: SearchHit[];
  total: number;
  /** Books that could not be loaded (offline and not downloaded). */
  missing: number;
}

const cache = new Map<string, BookContent | null>();

async function load(base: string, t: string, b: BookId): Promise<BookContent | null> {
  const key = `${t}/${b}`;
  if (cache.has(key)) return cache.get(key)!;
  try {
    const res = await fetch(`${base}/${t}/${b}.json`);
    const data = res.ok ? ((await res.json()) as BookContent) : null;
    if (data) cache.set(key, data);
    return data;
  } catch {
    return null;
  }
}

/** Splits a query into required lower-case terms; "double quotes" keep a phrase together. */
export function terms(query: string): string[] {
  const out: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(query.toLowerCase()))) {
    const t = (m[1] ?? m[2] ?? '').replace(/[^\p{L}\p{N}\s'’-]/gu, '').trim();
    if (t) out.push(t);
  }
  return out;
}

self.onmessage = async (e: MessageEvent<SearchRequest>) => {
  const req = e.data;
  const want = terms(req.query);
  const hits: SearchHit[] = [];
  let total = 0;
  let missing = 0;
  if (want.length) {
    const books = BOOKS.filter((b) => (req.book === 'all' ? req.testament === 'all' || b.testament === req.testament : b.id === req.book));
    const loaded = await Promise.all(books.map((b) => load(req.base, req.translation, b.id)));
    loaded.forEach((content, i) => {
      if (!content) {
        missing++;
        return;
      }
      content.chapters.forEach((ch, ci) =>
        ch.verses.forEach((text, vi) => {
          const lower = text.toLowerCase().replace(/’/g, "'");
          if (want.every((w) => lower.includes(w.replace(/’/g, "'")))) {
            total++;
            if (hits.length < req.limit) hits.push({ book: books[i]!.id, chapter: ci + 1, verse: vi + 1, text });
          }
        }),
      );
    });
  }
  self.postMessage({ id: req.id, hits, total, missing } satisfies SearchResponse);
};
