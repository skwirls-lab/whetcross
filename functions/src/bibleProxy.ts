/**
 * Licensed translations (§5.4). Text for these is fetched on demand from API.Bible, a chapter at a time, and never
 * stored by us: the only copy kept is a short-lived one in this instance's memory, which goes when the instance does.
 * Nothing here is used until an admin adds a translation in the admin area and the API key secret is set.
 */
import { z } from 'zod';
import { BOOK_IDS, book, versesIn, type BookContent, type BookId, type RemoteTranslationConfig } from '@app/shared';
import { db, fail } from './core';
import { API_BIBLE_KEY, isEmulator, secretValue } from './params';

/**
 * A request for one chapter carries `chapter`. Without it the request is for a whole book, which costs one upstream
 * request per chapter: no current screen asks for that, and it is kept only so an older request shape still answers.
 */
export const bibleProxySchema = z.object({
  translation: z.string().regex(/^[A-Z0-9]{2,10}$/),
  book: z.enum(BOOK_IDS as [BookId, ...BookId[]]),
  chapter: z.number().int().min(1).max(150).optional(),
});
export type BibleProxyRequest = z.infer<typeof bibleProxySchema>;

/** Calls an hour for each person. A chapter is one upstream request at most; a whole book is one per chapter. */
export const BIBLE_RATE = { chapter: [240, 3600] as [number, number], book: [6, 3600] as [number, number] };

export interface RemoteChapter {
  translation: string;
  book: BookId;
  chapter: number;
  verses: string[];
}

/** The chapter number if the book has that chapter, otherwise null. */
export function validChapter(b: BookId, chapter: unknown): number | null {
  return typeof chapter === 'number' && Number.isInteger(chapter) && chapter >= 1 && chapter <= book(b).chapters ? chapter : null;
}

/** Splits API.Bible plain text ("[1] In the beginning… [2] …") into verses. */
export function splitVerses(text: string, count: number): string[] {
  const verses = Array.from({ length: count }, () => '');
  const parts = text.split(/\[(\d+)\]/);
  for (let i = 1; i < parts.length; i += 2) {
    const n = Number(parts[i]);
    if (n >= 1 && n <= count) verses[n - 1] = (parts[i + 1] ?? '').replace(/¶/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return verses;
}

// ----- a short memory of recent chapters, per instance -----

export const CHAPTER_CACHE = { ttlMs: 10 * 60_000, max: 400 };
const recent = new Map<string, { at: number; verses: Promise<string[]> }>();

/** For tests. */
export function clearChapterCache() {
  recent.clear();
  resolvedIds.clear();
}

function remembered(key: string, load: () => Promise<string[]>): Promise<string[]> {
  const now = Date.now();
  const hit = recent.get(key);
  if (hit && now - hit.at < CHAPTER_CACHE.ttlMs) return hit.verses;
  recent.delete(key);
  const verses = load();
  recent.set(key, { at: now, verses });
  // A failure is not remembered, so the next request tries again.
  verses.catch(() => {
    if (recent.get(key)?.verses === verses) recent.delete(key);
  });
  // Oldest out first: a Map keeps insertion order, and an entry is only ever inserted fresh.
  for (const k of recent.keys()) {
    if (recent.size <= CHAPTER_CACHE.max) break;
    recent.delete(k);
  }
  return verses;
}

// Only ever honoured inside the emulator: a stand-in for API.Bible so tests can exercise the whole path without a key.
export const usingFakeBible = () => process.env.BIBLE_FAKE === '1' && isEmulator();
const fakeChapter = (translation: string, b: BookId, c: number) =>
  Array.from({ length: versesIn(b, c) }, (_, i) => `[${i + 1}] ${translation} stand-in text for ${b} ${c}:${i + 1}.`).join(' ');

/**
 * The address that has always worked comes first. API.Bible has said it will move to the second; that one is tried
 * when the first refuses the key or cannot be reached, so the move needs no change here.
 */
const HOSTS = ['https://api.scripture.api.bible/v1', 'https://rest.api.bible/v1'];
const UNAVAILABLE = 'That translation could not be loaded just now. Please try again.';

/** One request, trying the next address when one refuses the key or does not answer. Null when nothing answered. */
async function upstreamGet(path: string, key: string): Promise<Response | null> {
  let last: Response | null = null;
  for (const host of HOSTS) {
    try {
      last = await fetch(`${host}${path}`, { headers: { 'api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    } catch {
      continue;
    }
    if (last.status !== 401 && last.status !== 403) return last;
  }
  return last;
}

interface ListedBible {
  id?: string;
  abbreviation?: string;
  abbreviationLocal?: string;
  name?: string;
  nameLocal?: string;
}

/**
 * Picks the Bible this key can read that matches a translation: by abbreviation first ("NIV", then "NIV11"), then by
 * name. Lets a translation work when the id typed in the admin area was the abbreviation, or is not the one the key has.
 */
export function matchBible(list: ListedBible[], translation: string, name: string): string | null {
  const t = translation.toUpperCase();
  const abbrs = (x: ListedBible) => [x.abbreviation, x.abbreviationLocal].map((v) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const n = name.trim().toLowerCase();
  const hit =
    list.find((x) => abbrs(x).includes(t)) ??
    list.find((x) => abbrs(x).some((v) => v.startsWith(t))) ??
    (n ? list.find((x) => [x.name, x.nameLocal].some((v) => (v ?? '').toLowerCase().includes(n))) : undefined);
  return hit?.id ?? null;
}

const resolvedIds = new Map<string, string>();

async function lookUpBibleId(s: Source): Promise<string | null> {
  const res = await upstreamGet('/bibles', s.key);
  if (!res?.ok) return null;
  const list = ((await res.json()) as { data?: ListedBible[] }).data ?? [];
  const id = matchBible(list, s.translation, s.name);
  console.log(JSON.stringify({ event: 'bible_proxy_lookup', translation: s.translation, available: list.map((x) => x.abbreviation ?? x.id), found: Boolean(id) }));
  return id;
}

/** One upstream request, or three the first time an id turns out not to be the one this key can read. */
async function fetchChapterText(s: Source, b: BookId, c: number): Promise<string> {
  const path = (id: string) =>
    `/bibles/${encodeURIComponent(id)}/chapters/${b}.${c}?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true`;
  const first = resolvedIds.get(s.translation) ?? s.apiBibleId;
  let res = await upstreamGet(path(first), s.key);
  if (res && [400, 403, 404].includes(res.status)) {
    const id = await lookUpBibleId(s);
    if (id && id !== first) {
      res = await upstreamGet(path(id), s.key);
      if (res?.ok) resolvedIds.set(s.translation, id);
    }
  }
  if (!res) fail('internal', UNAVAILABLE);
  if (!res.ok) {
    console.log(JSON.stringify({ event: 'bible_proxy_upstream_error', status: res.status, translation: s.translation, book: b, chapter: c }));
    if (res.status === 429) fail('resource-exhausted', 'This translation has reached its limit for now. Please read another translation and try this one again later.');
    if (res.status === 401) fail('failed-precondition', 'This translation is not set up correctly yet: the API.Bible key was not accepted.');
    if (res.status === 403 || res.status === 404) fail('failed-precondition', 'This translation is not set up correctly yet: API.Bible has no Bible for this key under that id.');
    fail('internal', UNAVAILABLE);
  }
  const body = (await res.json()) as { data?: { content?: string } };
  return body.data?.content ?? '';
}

interface Source {
  translation: string;
  name: string;
  apiBibleId: string;
  key: string;
}

async function source(translation: string): Promise<Source> {
  const cfg = ((await db.doc('config/translations').get()).data()?.remote as RemoteTranslationConfig[] | undefined)?.find((t) => t.id === translation);
  if (!cfg) fail('not-found', 'That translation is not available.');
  if (usingFakeBible()) return { translation, name: cfg.name, apiBibleId: cfg.apiBibleId, key: '' };
  const key = secretValue(API_BIBLE_KEY, 'API_BIBLE_KEY');
  if (!key) {
    console.log(JSON.stringify({ event: 'bible_proxy_skipped', reason: 'API key unset or disabled', translation }));
    fail('failed-precondition', 'Licensed translations are not set up yet.');
  }
  return { translation, name: cfg.name, apiBibleId: cfg.apiBibleId, key };
}

function chapterVerses(s: Source, b: BookId, c: number): Promise<string[]> {
  return remembered(`${s.apiBibleId}|${s.translation}|${b}.${c}`, async () => {
    const text = usingFakeBible() ? fakeChapter(s.translation, b, c) : await fetchChapterText(s, b, c);
    return splitVerses(text, versesIn(b, c));
  });
}

/** One chapter: at most one upstream request, and none when this instance fetched the chapter in the last few minutes. */
export async function fetchRemoteChapter(translation: string, b: BookId, chapter: number): Promise<RemoteChapter> {
  const c = validChapter(b, chapter);
  if (c === null) fail('invalid-argument', 'That book has no such chapter.');
  const s = await source(translation);
  return { translation, book: b, chapter: c, verses: await chapterVerses(s, b, c) };
}

/** A whole book: one upstream request for each chapter not already in memory. */
export async function fetchRemoteBook(translation: string, b: BookId): Promise<BookContent> {
  const s = await source(translation);
  const total = book(b).chapters;
  const chapters: BookContent['chapters'] = [];
  for (let start = 1; start <= total; start += 6) {
    const batch = Array.from({ length: Math.min(6, total - start + 1) }, (_, i) => start + i);
    const texts = await Promise.all(batch.map((c) => chapterVerses(s, b, c)));
    for (const verses of texts) chapters.push({ verses });
  }
  return { translation, book: b, chapters };
}
