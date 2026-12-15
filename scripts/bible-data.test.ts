import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOOKS, parseVerseId, versesIn, type BookContent } from '@app/shared';

const dir = resolve(import.meta.dirname, '../packages/bible-data');
const cache = new Map<string, BookContent>();
function verse(t: string, id: string): string {
  const r = parseVerseId(id, t)!;
  const key = `${t}/${r.book}`;
  if (!cache.has(key)) cache.set(key, JSON.parse(readFileSync(resolve(dir, t, `${r.book}.json`), 'utf8')));
  return cache.get(key)!.chapters[r.chapter - 1]!.verses[r.verse - 1]!;
}

/** Each entry: verse id, then a phrase every translation must contain (lower-case), or per-translation phrases. */
const SPOT: [string, string | Record<string, string>][] = [
  ['GEN.1.1', 'in the beginning'],
  ['GEN.1.3', 'let there be light'],
  ['EXO.20.3', 'no other gods before me'],
  ['DEU.6.4', 'hear'],
  ['JOS.1.9', 'be strong'],
  ['PSA.23.1', 'my shepherd'],
  ['PSA.119.105', 'lamp'],
  ['PSA.46.10', 'be still'],
  ['PRO.3.5', 'with all'],
  ['PRO.27.17', 'iron'],
  ['ISA.40.31', 'eagles'],
  ['ISA.53.5', 'transgressions'],
  ['JER.29.11', { KJV: 'thoughts', ASV: 'thoughts', WEB: 'thoughts', BSB: 'plans' }],
  ['LAM.3.23', 'new every morning'],
  ['MIC.6.8', 'walk humbly'],
  ['MAL.4.6', 'fathers'],
  ['MAT.5.3', 'poor in spirit'],
  ['MAT.6.9', 'our father'],
  ['MAT.28.19', { KJV: 'teach all nations', ASV: 'disciples of all the nations', WEB: 'disciples of all nations', BSB: 'disciples of all nations' }],
  ['MRK.16.15', 'into all the world'],
  ['LUK.2.11', 'saviour|savior'],
  ['JHN.1.1', 'in the beginning was the word'],
  ['JHN.3.16', 'god so loved the world'],
  ['JHN.11.35', 'jesus wept'],
  ['JHN.14.6', 'the way'],
  ['ACT.1.8', 'witnesses'],
  ['ROM.3.23', 'all have sinned'],
  ['ROM.6.23', 'wages of sin'],
  ['ROM.8.28', 'together'],
  ['1CO.13.13', 'faith, hope'],
  ['GAL.2.20', 'crucified with christ'],
  ['EPH.2.8', 'through faith'],
  ['PHP.4.13', 'all things'],
  ['HEB.11.1', 'faith'],
  ['JAS.1.22', 'doers of the word'],
  ['1JN.4.8', 'god is love'],
  ['JUD.1.25', 'amen'],
  ['REV.22.21', 'grace'],
];

describe.each(['KJV', 'ASV', 'WEB', 'BSB'])('%s text', (t) => {
  it.each(SPOT)('%s', (id, want) => {
    const text = verse(t, id).toLowerCase();
    const phrase = typeof want === 'string' ? want : want[t]!;
    expect(phrase.split('|').some((p) => text.includes(p))).toBe(true);
  });
  it('matches the versification table chapter by chapter', () => {
    for (const b of BOOKS) {
      const content = JSON.parse(readFileSync(resolve(dir, t, `${b.id}.json`), 'utf8')) as BookContent;
      expect(content.chapters).toHaveLength(b.chapters);
      content.chapters.forEach((ch, i) => expect(ch.verses.length).toBe(versesIn(b.id, i + 1, t)));
    }
  });
});

describe('WEB layout blocks', () => {
  it('reproduce the verse text', () => {
    const ps = JSON.parse(readFileSync(resolve(dir, 'WEB/PSA.json'), 'utf8')) as BookContent;
    const ch = ps.chapters[22]!;
    expect(ch.blocks!.some((b) => b.k === 'q')).toBe(true);
    const joined = ch.blocks!.filter((b) => b.k !== 'h').flatMap((b) => b.s).filter(([v]) => v === 1).map(([, s]) => s).join(' ');
    expect(joined).toBe(ch.verses[0]);
  });
});
