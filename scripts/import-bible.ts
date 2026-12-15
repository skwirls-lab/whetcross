/**
 * Converts public-domain Bible sources into one JSON file per book per translation under
 * packages/bible-data, and regenerates the versification table in packages/shared.
 *
 *   npm run import:bible                 downloads sources into .cache/bible-src, then converts
 *   npm run import:bible -- --src DIR    converts from an existing download
 *
 * Sources and licences are recorded in packages/bible-data/SOURCES.md.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOOKS, type BookId } from '../packages/shared/src/books';
import type { Block, BookContent, ChapterContent } from '../packages/shared/src/bibleTypes';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, 'packages/bible-data');
const argSrc = process.argv.indexOf('--src');
const srcDir = argSrc > 0 ? resolve(process.argv[argSrc + 1]!) : resolve(root, '.cache/bible-src');

const SCROLLMAPPER = 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json';
const WEB_SRC = 'https://raw.githubusercontent.com/TehShrike/world-english-bible/master/json';

const WEB_FILES: Record<BookId, string> = Object.fromEntries(
  BOOKS.map((b) => [b.id, b.name.toLowerCase().replace(/\s/g, '')]),
) as Record<BookId, string>;

/** Verses that critical-text translations omit; an empty verse anywhere else is an import error. */
const KNOWN_OMISSIONS = new Set(
  `MAT.17.21 MAT.18.11 MAT.23.14 MRK.7.16 MRK.9.44 MRK.9.46 MRK.11.26 MRK.15.28 LUK.17.36 LUK.23.17
   JHN.5.4 ACT.8.37 ACT.15.34 ACT.24.7 ACT.28.29 ROM.16.24`.split(/\s+/),
);

export const TRANSLATIONS = [
  { id: 'KJV', name: 'King James Version', copyright: 'King James Version (1769). Public domain.' },
  { id: 'ASV', name: 'American Standard Version', copyright: 'American Standard Version (1901). Public domain.' },
  { id: 'WEB', name: 'World English Bible', copyright: 'World English Bible. Public domain.' },
  { id: 'BSB', name: 'Berean Standard Bible', copyright: 'Berean Standard Bible. Public domain.' },
] as const;

async function download(url: string, file: string) {
  if (existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const clean = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\[Selah\b(?!\])/g, 'Selah') // ASV source has an unclosed bracket before "Selah"
    .trim();

async function fromScrollmapper(id: string): Promise<BookContent[]> {
  const file = resolve(srcDir, `${id}.json`);
  await download(`${SCROLLMAPPER}/${id}.json`, file);
  const src = JSON.parse(readFileSync(file, 'utf8')) as {
    books: { name: string; chapters: { chapter: number; verses: { verse: number; text: string }[] }[] }[];
  };
  if (src.books.length !== 66) throw new Error(`${id}: expected 66 books, got ${src.books.length}`);
  return src.books.map((b, i) => {
    const info = BOOKS[i]!;
    const chapters: ChapterContent[] = b.chapters.map((ch, ci) => {
      if (ch.chapter !== ci + 1) throw new Error(`${id} ${info.id}: chapter order`);
      const verses: string[] = [];
      for (const v of ch.verses) {
        if (v.verse !== verses.length + 1) throw new Error(`${id} ${info.id} ${ch.chapter}: verse order at ${v.verse}`);
        verses.push(clean(v.text));
      }
      return { verses };
    });
    return { translation: id, book: info.id, chapters };
  });
}

interface WebItem {
  type: string;
  chapterNumber?: number;
  verseNumber?: number;
  value?: string;
}

async function fromWeb(): Promise<BookContent[]> {
  const out: BookContent[] = [];
  for (const info of BOOKS) {
    const file = resolve(srcDir, 'web', `${WEB_FILES[info.id]}.json`);
    await download(`${WEB_SRC}/${WEB_FILES[info.id]}.json`, file);
    const items = JSON.parse(readFileSync(file, 'utf8')) as WebItem[];
    const chapters: ChapterContent[] = [];
    const chapter = (n: number) => (chapters[n - 1] ??= { verses: [], blocks: [] });
    let kind: 'p' | 'q' = 'p';
    let open: Block | null = null; // block currently receiving segments
    let openChapter = 0;
    let pendingHeaders: string[] = [];
    let newBlock = true;

    for (const it of items) {
      switch (it.type) {
        case 'paragraph start':
          kind = 'p';
          newBlock = true;
          break;
        case 'stanza start':
          kind = 'q';
          newBlock = true;
          break;
        case 'paragraph end':
        case 'stanza end':
        case 'break':
          newBlock = true;
          break;
        case 'header':
          pendingHeaders.push(clean(it.value ?? ''));
          break;
        case 'line break':
          break;
        case 'paragraph text':
        case 'line text': {
          const c = it.chapterNumber!;
          const v = it.verseNumber!;
          const text = clean(it.value ?? '');
          if (!text) break;
          const ch = chapter(c);
          for (const h of pendingHeaders) ch.blocks!.push({ k: 'h', s: [[0, h]] });
          if (pendingHeaders.length) newBlock = true;
          pendingHeaders = [];
          const want = it.type === 'line text' ? 'q' : kind === 'q' ? 'p' : kind;
          if (newBlock || !open || openChapter !== c || open.k !== want) {
            open = { k: want, s: [] };
            ch.blocks!.push(open);
            openChapter = c;
            newBlock = false;
          }
          open.s.push([v, text]);
          while (ch.verses.length < v) ch.verses.push('');
          ch.verses[v - 1] = ch.verses[v - 1] ? `${ch.verses[v - 1]} ${text}` : text;
          break;
        }
        default:
          throw new Error(`WEB ${info.id}: unknown item type "${it.type}"`);
      }
    }
    out.push({ translation: 'WEB', book: info.id, chapters });
  }
  return out;
}

function validate(id: string, books: BookContent[]) {
  if (books.length !== 66) throw new Error(`${id}: ${books.length} books`);
  let chapters = 0;
  let verses = 0;
  for (const b of books) {
    const info = BOOKS.find((x) => x.id === b.book)!;
    if (b.chapters.length !== info.chapters) throw new Error(`${id} ${b.book}: ${b.chapters.length} chapters, expected ${info.chapters}`);
    b.chapters.forEach((ch, ci) => {
      chapters++;
      if (!ch || ch.verses.length === 0) throw new Error(`${id} ${b.book} ${ci + 1}: empty chapter`);
      ch.verses.forEach((t, vi) => {
        verses++;
        const ref = `${b.book}.${ci + 1}.${vi + 1}`;
        if (!t && !KNOWN_OMISSIONS.has(ref)) throw new Error(`${id}: unexpected empty verse ${ref}`);
        if (/[<>{}]/.test(t)) throw new Error(`${id}: markup left in ${ref}`);
      });
    });
  }
  if (chapters !== 1189) throw new Error(`${id}: ${chapters} chapters`);
  if (verses < 31000 || verses > 31200) throw new Error(`${id}: ${verses} verses is outside the expected range`);
  return { chapters, verses };
}

async function main() {
  const all: Record<string, BookContent[]> = {
    KJV: await fromScrollmapper('KJV'),
    ASV: await fromScrollmapper('ASV'),
    WEB: await fromWeb(),
    BSB: await fromScrollmapper('BSB'),
  };

  const hash = createHash('sha256');
  const counts: Record<string, number[][]> = {};
  const stats: Record<string, { chapters: number; verses: number; bytes: number }> = {};
  for (const t of TRANSLATIONS) {
    const books = all[t.id]!;
    const s = validate(t.id, books);
    rmSync(resolve(outDir, t.id), { recursive: true, force: true });
    mkdirSync(resolve(outDir, t.id), { recursive: true });
    let bytes = 0;
    counts[t.id] = books.map((b) => b.chapters.map((c) => c.verses.length));
    for (const b of books) {
      const json = JSON.stringify(b);
      bytes += Buffer.byteLength(json);
      hash.update(json);
      writeFileSync(resolve(outDir, t.id, `${b.book}.json`), json);
    }
    stats[t.id] = { ...s, bytes };
    console.log(`${t.id}: ${s.chapters} chapters, ${s.verses} verses, ${(bytes / 1e6).toFixed(1)} MB`);
  }

  const version = hash.digest('hex').slice(0, 10);
  writeFileSync(
    resolve(outDir, 'manifest.json'),
    JSON.stringify({ version, translations: TRANSLATIONS.map((t) => ({ ...t, ...stats[t.id] })) }, null, 2) + '\n',
  );

  // Versification: KJV is canonical; other translations record only the chapters that differ.
  const canonical = counts.KJV!;
  const overrides: Record<string, Record<string, number>> = {};
  for (const t of TRANSLATIONS) {
    if (t.id === 'KJV') continue;
    counts[t.id]!.forEach((chs, bi) =>
      chs.forEach((n, ci) => {
        if (n !== canonical[bi]![ci]) (overrides[t.id] ??= {})[`${BOOKS[bi]!.id}.${ci + 1}`] = n;
      }),
    );
  }
  writeFileSync(
    resolve(root, 'packages/shared/src/versification.gen.json'),
    JSON.stringify({ canonical: Object.fromEntries(BOOKS.map((b, i) => [b.id, canonical[i]])), overrides, omissions: [...KNOWN_OMISSIONS] }) + '\n',
  );
  console.log(`Data version ${version}. Versification overrides: ${JSON.stringify(overrides)}`);
}

await main();
