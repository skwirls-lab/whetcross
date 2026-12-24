/** Bible text access: bundled public-domain translations, optional remote ones, offline downloads. */
import { create } from 'zustand';
import { BOOKS, DEFAULT_TRANSLATION, book as bookInfo, parseRangeId, splitByChapter, type BookContent, type BookId, type ChapterContent, type TranslationMeta, type VerseRange } from '@app/shared';
import manifest from '../../../../packages/bible-data/manifest.json';
import { reportBibleView } from './bibleUsage';
import { auth, call } from './firebase';
import { BIBLE_DOWNLOADS_KEY, REMOTE_TRANSLATIONS_KEY } from './localData';

export interface TranslationProvider {
  id: string;
  kind: 'local' | 'remote';
  meta: TranslationMeta;
  /** A whole book. Bundled translations only: a licensed one is never fetched a book at a time. */
  getBook(book: BookId): Promise<BookContent>;
  getChapter(book: BookId, chapter: number): Promise<ChapterContent | undefined>;
}

/** Thrown when something asks a licensed translation for more than it may fetch in one go. */
export class RemoteLimitError extends Error {}

/** Most chapters of a licensed translation that one passage box will fetch. Longer passages are read in the reader. */
export const REMOTE_PASSAGE_CHAPTERS = 5;

const BASE = `/bible/${__BIBLE_VERSION__}`;
export const BIBLE_CACHE = `bible-${__BIBLE_VERSION__}`;
const memory = new Map<string, Promise<BookContent>>();

function keepForOffline(url: string, res: Response) {
  if (typeof caches === 'undefined') return;
  void caches
    .open(BIBLE_CACHE)
    .then(async (cache) => {
      if (!(await cache.match(url))) await cache.put(url, res);
    })
    .catch(() => {});
}

function localProvider(t: { id: string; name: string; copyright: string; bytes: number }): TranslationProvider {
  return {
    id: t.id,
    kind: 'local',
    meta: { id: t.id, name: t.name, copyright: t.copyright, kind: 'local', offlineAllowed: true, bytes: t.bytes },
    getChapter: async (book, chapter) => (await getBook(t.id, book)).chapters[chapter - 1],
    async getBook(book) {
      const url = `${BASE}/${t.id}/${book}.json`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Could not load ${book} (${t.id})`);
      // Keep every opened book for offline reading. The service worker does this for requests it handles, but
      // it does not control the page on a first visit, so the copy is saved here as well.
      keepForOffline(url, res.clone());
      return (await res.json()) as BookContent;
    },
  };
}

// Licensed text is kept for this visit only, in memory, and only the chapters that were opened: nothing is written to
// the device. The oldest chapter goes first once the list is full.
const REMOTE_MEMORY_MAX = 60;
const remoteMemory = new Map<string, Promise<ChapterContent>>();

function remoteProvider(meta: TranslationMeta): TranslationProvider {
  return {
    id: meta.id,
    kind: 'remote',
    meta,
    getBook: () => Promise.reject(new RemoteLimitError(`${meta.id} is loaded one chapter at a time.`)),
    // Licensed text is fetched through the server, which holds the key. One chapter is one request.
    getChapter(book, chapter) {
      if (!Number.isInteger(chapter) || chapter < 1 || chapter > bookInfo(book).chapters) return Promise.resolve(undefined);
      const key = `${meta.id}/${book}.${chapter}`;
      const hit = remoteMemory.get(key);
      if (hit) {
        // Move to the newest end.
        remoteMemory.delete(key);
        remoteMemory.set(key, hit);
        return hit;
      }
      // The proxy needs the signed-in account, which is not known in the first moments after the page opens.
      const p = auth
        .authStateReady()
        .then(() => call<{ translation: string; book: BookId; chapter: number }, { verses: string[]; fumsToken?: string | null }>('bibleProxy', { translation: meta.id, book, chapter }))
        .then((r) => {
          reportBibleView(r.fumsToken);
          return { verses: r.verses };
        });
      remoteMemory.set(key, p);
      p.catch(() => {
        if (remoteMemory.get(key) === p) remoteMemory.delete(key);
      });
      for (const k of remoteMemory.keys()) {
        if (remoteMemory.size <= REMOTE_MEMORY_MAX) break;
        remoteMemory.delete(k);
      }
      return p;
    },
  };
}

const providers = new Map<string, TranslationProvider>(manifest.translations.map((t) => [t.id, localProvider(t)]));
/** In the order they are offered: the default first, then the other built-in ones, then licensed ones. */
const list = () => [...providers.values()].map((p) => p.meta).sort((a, b) => Number(b.id === DEFAULT_TRANSLATION) - Number(a.id === DEFAULT_TRANSLATION));

function setRemote(metas: TranslationMeta[]) {
  for (const id of [...providers.keys()]) if (providers.get(id)!.kind === 'remote') providers.delete(id);
  // A licensed translation never replaces a bundled one of the same name.
  for (const m of metas) if (!providers.has(m.id)) providers.set(m.id, remoteProvider({ id: m.id, name: m.name, copyright: m.copyright, offlineAllowed: m.offlineAllowed, kind: 'remote' }));
}

// The names of the licensed translations (not their text) are remembered between visits, so the reader opens in the
// person's own translation without first showing another. Signing out removes them with everything else.
try {
  const saved = JSON.parse(localStorage.getItem(REMOTE_TRANSLATIONS_KEY) || '[]') as TranslationMeta[];
  if (Array.isArray(saved)) setRemote(saved.filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string'));
} catch {
  // Nothing remembered.
}

const useList = create<{ list: TranslationMeta[] }>(() => ({ list: list() }));

/** Sets the licensed translations listed in config/translations. Called when the config loads and when it changes. */
export function registerRemoteTranslations(metas: TranslationMeta[]) {
  setRemote(metas);
  const next = list();
  if (JSON.stringify(next) === JSON.stringify(useList.getState().list)) return;
  remoteMemory.clear();
  try {
    const remote = next.filter((m) => m.kind === 'remote');
    if (remote.length) localStorage.setItem(REMOTE_TRANSLATIONS_KEY, JSON.stringify(remote));
    else localStorage.removeItem(REMOTE_TRANSLATIONS_KEY);
  } catch {
    // Storage is full or unavailable: the list still works for this visit.
  }
  useList.setState({ list: next });
}

/** Every translation on offer, kept up to date as licensed ones are added or removed. */
export const useTranslations = (): TranslationMeta[] => useList((s) => s.list);

/** The translation to show for a setting: the one asked for if it is on offer, otherwise the default. */
export function useResolvedTranslation(id: string): string {
  useTranslations();
  return resolveTranslation(id);
}

export function translations(): TranslationMeta[] {
  return list();
}

export function translationMeta(id: string): TranslationMeta {
  return (providers.get(id) ?? providers.get(DEFAULT_TRANSLATION)!).meta;
}

export function resolveTranslation(id: string): string {
  return providers.has(id) ? id : DEFAULT_TRANSLATION;
}

export function getBook(translation: string, book: BookId): Promise<BookContent> {
  const t = resolveTranslation(translation);
  const key = `${t}/${book}`;
  let p = memory.get(key);
  if (!p) {
    p = providers.get(t)!.getBook(book);
    memory.set(key, p);
    p.catch(() => memory.delete(key));
  }
  return p;
}

/** Shown in place of a licensed translation that cannot be loaded. */
export const STAND_IN = DEFAULT_TRANSLATION;

/** One chapter. For a licensed translation this is the only way text is fetched: one request, for that chapter. */
export function getChapter(translation: string, book: BookId, chapter: number): Promise<ChapterContent | undefined> {
  return providers.get(resolveTranslation(translation))!.getChapter(book, chapter);
}

export interface VerseText {
  book: BookId;
  chapter: number;
  verse: number;
  text: string;
}

/** The verses of a range, in order. Omitted verses come back with empty text. */
export async function getVerses(translation: string, range: VerseRange): Promise<VerseText[]> {
  const t = resolveTranslation(translation);
  const parts = splitByChapter(range, t);
  if (providers.get(t)!.kind === 'remote' && parts.length > REMOTE_PASSAGE_CHAPTERS) throw new RemoteLimitError(`This passage is too long to show here in ${t}.`);
  const chapters = await Promise.all(parts.map((p) => getChapter(t, range.book, p.chapter)));
  const out: VerseText[] = [];
  for (const [i, part] of parts.entries()) {
    const ch = chapters[i];
    if (!ch) continue;
    for (let v = part.v1; v <= Math.min(part.v2, ch.verses.length); v++) out.push({ book: range.book, chapter: part.chapter, verse: v, text: ch.verses[v - 1] ?? '' });
  }
  return out;
}

export async function getVersesById(translation: string, id: string): Promise<VerseText[]> {
  const r = parseRangeId(id);
  return r ? getVerses(translation, r) : [];
}

// ----- offline downloads -----

const DL_KEY = BIBLE_DOWNLOADS_KEY;
export function downloadedTranslations(): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(DL_KEY) || '{}') as Record<string, string>;
    return Object.keys(all).filter((id) => all[id] === __BIBLE_VERSION__);
  } catch {
    return [];
  }
}
function setDownloaded(id: string, on: boolean) {
  const all = JSON.parse(localStorage.getItem(DL_KEY) || '{}') as Record<string, string>;
  if (on) all[id] = __BIBLE_VERSION__;
  else delete all[id];
  localStorage.setItem(DL_KEY, JSON.stringify(all));
}

export async function downloadTranslation(id: string, onProgress?: (done: number, total: number) => void): Promise<void> {
  const p = providers.get(id);
  if (!p || !p.meta.offlineAllowed || p.kind !== 'local') throw new Error('This translation cannot be downloaded for offline use.');
  const cache = await caches.open(BIBLE_CACHE);
  let done = 0;
  const queue = BOOKS.map((b) => `${BASE}/${id}/${b.id}.json`);
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      if (!(await cache.match(url))) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Download failed. Check your connection and try again.');
        await cache.put(url, res);
      }
      onProgress?.(++done, BOOKS.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  setDownloaded(id, true);
}

export async function removeDownload(id: string): Promise<void> {
  const cache = await caches.open(BIBLE_CACHE);
  await Promise.all(BOOKS.map((b) => cache.delete(`${BASE}/${id}/${b.id}.json`)));
  setDownloaded(id, false);
}

export const formatBytes = (n?: number) => (n ? `${(n / 1e6).toFixed(1)} MB` : '');
