/** Bible text access: bundled public-domain translations, optional remote ones, offline downloads. */
import { BOOKS, parseRangeId, splitByChapter, type BookContent, type BookId, type TranslationMeta, type VerseRange } from '@app/shared';
import manifest from '../../../../packages/bible-data/manifest.json';
import { call } from './firebase';
import { BIBLE_DOWNLOADS_KEY } from './localData';

export interface TranslationProvider {
  id: string;
  kind: 'local' | 'remote';
  meta: TranslationMeta;
  getBook(book: BookId): Promise<BookContent>;
}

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

function remoteProvider(meta: TranslationMeta): TranslationProvider {
  return {
    id: meta.id,
    kind: 'remote',
    meta,
    // Licensed text is fetched through the server, which holds the key and applies the licence's caching limits.
    getBook: (book) => call<{ translation: string; book: BookId }, BookContent>('bibleProxy', { translation: meta.id, book }),
  };
}

const providers = new Map<string, TranslationProvider>(manifest.translations.map((t) => [t.id, localProvider(t)]));

/** Adds licensed translations listed in config/translations. Called once the config has loaded. */
export function registerRemoteTranslations(list: TranslationMeta[]) {
  for (const id of [...providers.keys()]) if (providers.get(id)!.kind === 'remote') providers.delete(id);
  for (const m of list) providers.set(m.id, remoteProvider({ ...m, kind: 'remote' }));
}

export function translations(): TranslationMeta[] {
  return [...providers.values()].map((p) => p.meta);
}

export function translationMeta(id: string): TranslationMeta {
  return (providers.get(id) ?? providers.get('KJV')!).meta;
}

export function resolveTranslation(id: string): string {
  return providers.has(id) ? id : 'KJV';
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

export interface VerseText {
  book: BookId;
  chapter: number;
  verse: number;
  text: string;
}

/** The verses of a range, in order. Omitted verses come back with empty text. */
export async function getVerses(translation: string, range: VerseRange): Promise<VerseText[]> {
  const t = resolveTranslation(translation);
  const content = await getBook(t, range.book);
  const out: VerseText[] = [];
  for (const part of splitByChapter(range, t)) {
    const ch = content.chapters[part.chapter - 1];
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
