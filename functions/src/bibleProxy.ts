/**
 * Licensed translations (§5.4). Text for these is fetched on demand from API.Bible and never stored by us.
 * Nothing here is used until an admin adds a translation in the admin area and the API key secret is set.
 */
import { z } from 'zod';
import { BOOK_IDS, book, versesIn, type BookContent, type BookId, type RemoteTranslationConfig } from '@app/shared';
import { db, fail } from './core';
import { API_BIBLE_KEY, secretValue } from './params';

export const bibleProxySchema = z.object({ translation: z.string().regex(/^[A-Z0-9]{2,10}$/), book: z.enum(BOOK_IDS as [BookId, ...BookId[]]) });

/** Splits API.Bible plain text ("[1] In the beginning… [2] …") into verses. */
export function splitVerses(text: string, count: number): string[] {
  const verses = Array.from({ length: count }, () => '');
  const parts = text.split(/\[(\d+)\]/);
  for (let i = 1; i < parts.length; i += 2) {
    const n = Number(parts[i]);
    if (n >= 1 && n <= count) verses[n - 1] = (parts[i + 1] ?? '').replace(/\s+/g, ' ').trim();
  }
  return verses;
}

export async function fetchRemoteBook(translation: string, b: BookId): Promise<BookContent> {
  const cfg = ((await db.doc('config/translations').get()).data()?.remote as RemoteTranslationConfig[] | undefined)?.find((t) => t.id === translation);
  if (!cfg) fail('not-found', 'That translation is not available.');
  const key = secretValue(API_BIBLE_KEY, 'API_BIBLE_KEY');
  if (!key) {
    console.log(JSON.stringify({ event: 'bible_proxy_skipped', reason: 'API key unset or disabled', translation }));
    fail('failed-precondition', 'Licensed translations are not set up yet.');
  }
  const total = book(b).chapters;
  const chapters: BookContent['chapters'] = [];
  for (let start = 1; start <= total; start += 6) {
    const batch = Array.from({ length: Math.min(6, total - start + 1) }, (_, i) => start + i);
    const texts = await Promise.all(
      batch.map(async (c) => {
        const url = `https://api.scripture.api.bible/v1/bibles/${encodeURIComponent(cfg.apiBibleId)}/chapters/${b}.${c}?content-type=text&include-notes=false&include-titles=false&include-chapter-numbers=false&include-verse-numbers=true`;
        const res = await fetch(url, { headers: { 'api-key': key }, signal: AbortSignal.timeout(20_000) });
        if (!res.ok) fail('internal', 'That translation could not be loaded just now. Please try again.');
        const body = (await res.json()) as { data?: { content?: string } };
        return splitVerses(body.data?.content ?? '', versesIn(b, c));
      }),
    );
    for (const verses of texts) chapters.push({ verses });
  }
  return { translation, book: b, chapters };
}
