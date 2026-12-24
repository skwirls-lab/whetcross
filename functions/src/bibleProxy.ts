/**
 * Licensed translations (§5.4). Text for these is fetched on demand from API.Bible, a chapter at a time, and never
 * stored by us: the only copy kept is a short-lived one in this instance's memory, which goes when the instance does.
 * Nothing here is used until an admin adds a translation in the admin area and the API key secret is set.
 */
import { z } from 'zod';
import { BOOK_IDS, book, versesIn, type BookId, type RemoteTranslationConfig } from '@app/shared';
import { countExtraBibleRequests, reserveBibleRequest } from './bibleBudget';
import { db, fail } from './core';
import { API_BIBLE_KEY, isEmulator, secretValue } from './params';

/** One chapter is the only thing that can be asked for: a whole book would cost a request for every chapter in it. */
export const bibleProxySchema = z.object({
  translation: z.string().regex(/^[A-Z0-9]{2,10}$/),
  book: z.enum(BOOK_IDS as [BookId, ...BookId[]]),
  chapter: z.number().int().min(1).max(150),
});
export type BibleProxyRequest = z.infer<typeof bibleProxySchema>;

/** Calls an hour for each person, answered from memory or not. What reaches API.Bible is limited further in `bibleBudget.ts`. */
export const BIBLE_RATE: [number, number] = [240, 3600];

export interface RemoteChapter {
  translation: string;
  book: BookId;
  chapter: number;
  verses: string[];
  /** Comes with the text from API.Bible, whose terms ask that each showing of it be reported with this token. */
  fumsToken: string | null;
}

interface Text {
  verses: string[];
  fumsToken: string | null;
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
const recent = new Map<string, { at: number; text: Promise<Text> }>();

/** For tests. */
export function clearChapterCache() {
  recent.clear();
  resolvedIds.clear();
}

function remembered(key: string, load: () => Promise<Text>): Promise<Text> {
  const at = Date.now();
  const hit = recent.get(key);
  if (hit && at - hit.at < CHAPTER_CACHE.ttlMs) return hit.text;
  recent.delete(key);
  const text = load();
  recent.set(key, { at, text });
  // A failure is not remembered, so the next request tries again.
  text.catch(() => {
    if (recent.get(key)?.text === text) recent.delete(key);
  });
  // Oldest out first: a Map keeps insertion order, and an entry is only ever inserted fresh.
  for (const k of recent.keys()) {
    if (recent.size <= CHAPTER_CACHE.max) break;
    recent.delete(k);
  }
  return text;
}

// Only ever honoured inside the emulator: a stand-in for API.Bible so tests can exercise the whole path without a key.
export const usingFakeBible = () => process.env.BIBLE_FAKE === '1' && isEmulator();
const fakeChapter = (translation: string, b: BookId, c: number) =>
  Array.from({ length: versesIn(b, c) }, (_, i) => `[${i + 1}] ${translation} stand-in text for ${b} ${c}:${i + 1}.`).join(' ');

/** API.Bible's current address, then the one it is moving away from. */
const HOSTS = ['https://rest.api.bible/v1', 'https://api.scripture.api.bible/v1'];
const UNAVAILABLE = 'That translation could not be loaded just now. Please try again.';

/** Counts the requests one chapter turned out to need, so those beyond the first can be added to the month's total. */
interface Tally {
  requests: number;
}

/**
 * One request, tried at the other address if the first cannot answer it. Being over the limit is an answer: the
 * allowance is the same at both. When neither has it, the first one's refusal is returned; null when nothing answered.
 */
async function upstreamGet(path: string, key: string, tally: Tally): Promise<Response | null> {
  let refusal: Response | null = null;
  for (const host of HOSTS) {
    let res: Response;
    tally.requests++;
    try {
      res = await fetch(`${host}${path}`, { headers: { 'api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    } catch {
      continue;
    }
    if (res.ok || res.status === 429) return res;
    refusal ??= res;
  }
  return refusal;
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

async function lookUpBibleId(s: Source, tally: Tally): Promise<string | null> {
  const res = await upstreamGet('/bibles', s.key, tally);
  if (!res?.ok) return null;
  const list = ((await res.json()) as { data?: ListedBible[] }).data ?? [];
  const id = matchBible(list, s.translation, s.name);
  console.log(JSON.stringify({ event: 'bible_proxy_lookup', translation: s.translation, available: list.map((x) => x.abbreviation ?? x.id), found: Boolean(id) }));
  return id;
}

/** Writes the id that worked back to the settings, so no other instance has to go looking for it again. */
async function correctId(translation: string, wrong: string, right: string) {
  const ref = db.doc('config/translations');
  await db
    .runTransaction(async (tx) => {
      const remote = (await tx.get(ref)).data()?.remote as RemoteTranslationConfig[] | undefined;
      if (!remote?.some((t) => t.id === translation && t.apiBibleId === wrong)) return;
      tx.update(ref, { remote: remote.map((t) => (t.id === translation ? { ...t, apiBibleId: right } : t)) });
    })
    .catch((e) => console.error('bible id correction', translation, e));
}

/** One upstream request; a few more the first time an id turns out not to be the one this key can read. */
async function fetchChapterText(s: Source, b: BookId, c: number, tally: Tally): Promise<{ content: string; fumsToken: string | null }> {
  const path = (id: string) =>
    `/bibles/${encodeURIComponent(id)}/chapters/${b}.${c}?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true`;
  const known = `${s.translation}|${s.apiBibleId}`;
  const first = resolvedIds.get(known) ?? s.apiBibleId;
  let res = await upstreamGet(path(first), s.key, tally);
  if (res && [400, 403, 404].includes(res.status)) {
    const id = await lookUpBibleId(s, tally);
    if (id && id !== first) {
      res = await upstreamGet(path(id), s.key, tally);
      if (res?.ok) {
        resolvedIds.set(known, id);
        await correctId(s.translation, s.apiBibleId, id);
      }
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
  const body = (await res.json()) as { data?: { content?: string }; meta?: { fumsToken?: unknown } };
  const fumsToken = typeof body.meta?.fumsToken === 'string' && body.meta.fumsToken ? body.meta.fumsToken : null;
  // Without it the reading cannot be reported, which the terms for web apps ask for: worth knowing about.
  if (!fumsToken) console.warn(JSON.stringify({ event: 'bible_proxy_no_usage_token', translation: s.translation }));
  return { content: body.data?.content ?? '', fumsToken };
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

function chapterText(s: Source, b: BookId, c: number, uid: string): Promise<Text> {
  return remembered(`${s.apiBibleId}|${s.translation}|${b}.${c}`, async () => {
    await reserveBibleRequest(uid);
    if (usingFakeBible()) return { verses: splitVerses(fakeChapter(s.translation, b, c), versesIn(b, c)), fumsToken: `stand-in-${s.translation}-${b}.${c}` };
    const tally: Tally = { requests: 0 };
    try {
      const { content, fumsToken } = await fetchChapterText(s, b, c, tally);
      return { verses: splitVerses(content, versesIn(b, c)), fumsToken };
    } finally {
      await countExtraBibleRequests(tally.requests - 1);
    }
  });
}

/** One chapter: normally one upstream request, and none when this instance fetched the chapter in the last few minutes. */
export async function fetchRemoteChapter(translation: string, b: BookId, chapter: number, uid: string): Promise<RemoteChapter> {
  const c = validChapter(b, chapter);
  if (c === null) fail('invalid-argument', 'That book has no such chapter.');
  const s = await source(translation);
  return { translation, book: b, chapter: c, ...(await chapterText(s, b, c, uid)) };
}
