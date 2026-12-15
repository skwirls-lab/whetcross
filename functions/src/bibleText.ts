/** Reads Bible text from the JSON files bundled next to the compiled functions. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatRange, splitByChapter, versesIn, type BookContent, type BookId, type VerseRange } from '@app/shared';

const here = dirname(fileURLToPath(import.meta.url));
const roots = [resolve(here, 'bible-data'), resolve(here, '../../packages/bible-data'), resolve(process.cwd(), 'packages/bible-data'), resolve(process.cwd(), '../packages/bible-data')];
const cache = new Map<string, BookContent>();

function loadBook(translation: string, b: BookId): BookContent | null {
  const key = `${translation}/${b}`;
  const hit = cache.get(key);
  if (hit) return hit;
  for (const root of roots) {
    const file = resolve(root, translation, `${b}.json`);
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, 'utf8')) as BookContent;
      if (cache.size > 40) cache.clear();
      cache.set(key, data);
      return data;
    }
  }
  return null;
}

/** Verse text for a range as "c:v text" lines, optionally widened by `context` verses each side, capped in length. */
export function passageText(r: VerseRange, opts: { translation?: string; context?: number; maxChars?: number } = {}): string {
  const translation = opts.translation ?? 'KJV';
  const data = loadBook(translation, r.book);
  if (!data) return '';
  const ctx = opts.context ?? 0;
  const max = opts.maxChars ?? 2500;
  const lines: string[] = [];
  let size = 0;
  const parts = splitByChapter(r);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const last = versesIn(r.book, part.chapter);
    const from = i === 0 ? Math.max(1, part.v1 - ctx) : part.v1;
    const to = i === parts.length - 1 ? Math.min(last, part.v2 + ctx) : part.v2;
    for (let v = from; v <= to; v++) {
      const text = data.chapters[part.chapter - 1]?.verses[v - 1];
      if (!text) continue;
      const line = `${part.chapter}:${v} ${text}`;
      if (size + line.length > max) return `${lines.join('\n')}\n[The passage continues; ${formatRange(r)} is longer than shown.]`;
      lines.push(line);
      size += line.length;
    }
  }
  return lines.join('\n');
}
