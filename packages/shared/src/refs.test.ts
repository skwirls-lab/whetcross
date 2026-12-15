import { describe, expect, it } from 'vitest';
import { findReferences, formatRanges, normalizeRanges, parseRangeId, parseReferences, rangeId, chaptersOf, verseCount, formatRange, wholeChapters } from './refs';

const ok: [string, string][] = [
  ['John 3:16', 'JHN.3.16'],
  ['Jn 3:16-18', 'JHN.3.16-JHN.3.18'],
  ['jn 3:16–18', 'JHN.3.16-JHN.3.18'],
  ['John 3:16—18', 'JHN.3.16-JHN.3.18'],
  ['1 Cor 13', '1CO.13.1-1CO.13.13'],
  ['1cor13', '1CO.13.1-1CO.13.13'],
  ['I Corinthians 13:4-7', '1CO.13.4-1CO.13.7'],
  ['First Corinthians 13:4', '1CO.13.4'],
  ['1st John 4:8', '1JN.4.8'],
  ['II Kings 2:1', '2KI.2.1'],
  ['Ps 23; 121', 'PSA.23.1-PSA.23.6|PSA.121.1-PSA.121.8'],
  ['Psalm 23', 'PSA.23.1-PSA.23.6'],
  ['Romans 8:28–30, 38-39', 'ROM.8.28-ROM.8.30|ROM.8.38-ROM.8.39'],
  ['Gen 1-2', 'GEN.1.1-GEN.2.25'],
  ['Genesis 1', 'GEN.1.1-GEN.1.31'],
  ['Jude 5', 'JUD.1.5'],
  ['Jude 5-7', 'JUD.1.5-JUD.1.7'],
  ['Jude 1:5', 'JUD.1.5'],
  ['Jude', 'JUD.1.1-JUD.1.25'],
  ['Jude 1', 'JUD.1.1-JUD.1.25'],
  ['Phlm 6', 'PHM.1.6'],
  ['Obadiah 3-4', 'OBA.1.3-OBA.1.4'],
  ['3 John 14', '3JN.1.14'],
  ['2 Jn 1:3', '2JN.1.3'],
  ['John 3:16-4:2', 'JHN.3.16-JHN.4.2'],
  ['Matt 5:3-12, 6:9-13', 'MAT.5.3-MAT.5.12|MAT.6.9-MAT.6.13'],
  ['Matt 5:3, 5, 7', 'MAT.5.3|MAT.5.5|MAT.5.7'],
  ['1cor13:4-7; 14:1', '1CO.13.4-1CO.13.7|1CO.14.1'],
  ['Song of Solomon 2:1', 'SNG.2.1'],
  ['Song of Songs 2:1', 'SNG.2.1'],
  ['SoS 2:1', 'SNG.2.1'],
  ['Rev. 22:21', 'REV.22.21'],
  ['Revelation 22', 'REV.22.1-REV.22.21'],
  ['gen1:1', 'GEN.1.1'],
  ['Mk 1.1', 'MRK.1.1'],
  ['John 3:16; Rom 8:28', 'JHN.3.16|ROM.8.28'],
  ['John 3:16, Romans 8:28 and Ps 23:1', 'JHN.3.16|ROM.8.28|PSA.23.1'],
  ['Ruth', 'RUT.1.1-RUT.4.22'],
  ['  Acts 2:42-47  ', 'ACT.2.42-ACT.2.47'],
  ['Isa 53', 'ISA.53.1-ISA.53.12'],
  ['Deut 6:4-5', 'DEU.6.4-DEU.6.5'],
  ['Eph 2:8-9', 'EPH.2.8-EPH.2.9'],
  ['Phil 4:13', 'PHP.4.13'],
  ['Philemon 1:6', 'PHM.1.6'],
  ['1 Thess 5:16-18', '1TH.5.16-1TH.5.18'],
  ['2 Tim 3:16', '2TI.3.16'],
  ['Heb 11:1', 'HEB.11.1'],
  ['Jas 1:2-4', 'JAS.1.2-JAS.1.4'],
  ['1 Pet 5:7', '1PE.5.7'],
  ['Prov 3:5-6', 'PRO.3.5-PRO.3.6'],
  ['Eccl 3:1', 'ECC.3.1'],
  ['Lam 3:22-23', 'LAM.3.22-LAM.3.23'],
  ['Gen 1-2:3', 'GEN.1.1-GEN.2.3'],
  ['JHN 3:16', 'JHN.3.16'],
];

const bad = ['', 'Hezekiah 3:4', 'John 99', 'John 3:99', 'Ps 151', 'Jude 26', 'John 3:18-16', 'John', 'hello world', 'John 3:16 is great', 'Gen 2-1', '3:16', 'John 0', 'John 3:0', 'Rom 16:28', 'Obadiah 2:1'];

describe('parseReferences', () => {
  it.each(ok)('%s', (input, expected) => {
    const r = parseReferences(input);
    expect(r?.map(rangeId).join('|')).toBe(expected);
  });
  it.each(bad.filter((b) => b !== 'John'))('rejects %j', (input) => {
    expect(parseReferences(input)).toBeNull();
  });
  it('treats a bare multi-chapter book as the whole book', () => {
    expect(parseReferences('John')!.map(rangeId)).toEqual(['JHN.1.1-JHN.21.25']);
  });
  it('honours translation versification', () => {
    expect(parseReferences('Rom 14:26')).toBeNull();
    expect(parseReferences('Rom 14:26', 'WEB')).not.toBeNull();
    expect(parseReferences('Rom 16:27', 'WEB')).toBeNull();
  });
});

describe('range ids', () => {
  it('round-trips', () => {
    for (const [, id] of ok) for (const part of id.split('|')) expect(rangeId(parseRangeId(part)!)).toBe(part);
  });
  it.each(['JHN.3', 'JHN.3.16-ROM.1.1', 'JHN.3.18-JHN.3.16', 'XXX.1.1', 'JHN.3.99', 'JHN.3.16-JHN.3.17-JHN.3.18', 'jhn.3.16', 'HEZ.3.4', 'JHN.3.16 ', '', 'JHN.03.16x'])('rejects %j', (id) => {
    expect(parseRangeId(id)).toBeNull();
  });
  it('rejects non-strings', () => {
    expect(parseRangeId(undefined as unknown as string)).toBeNull();
  });
});

describe('formatting and derived facts', () => {
  it('formats', () => {
    expect(formatRanges(parseReferences('jn 3:16-18; ps 23; gen 1-2; jude 5; jn 3:16-4:2')!)).toBe('John 3:16–18; Psalms 23; Genesis 1–2; Jude 5; John 3:16–4:2');
    expect(formatRange(parseRangeId('1CO.13.4-1CO.13.7')!, { short: true })).toBe('1 Cor 13:4–7');
    expect(formatRange(wholeChapters('JUD', 1))).toBe('Jude');
  });
  it('lists chapters and counts verses', () => {
    const r = parseRangeId('JHN.3.16-JHN.5.2')!;
    expect(chaptersOf(r)).toEqual(['JHN.3', 'JHN.4', 'JHN.5']);
    expect(verseCount(r)).toBe(21 + 54 + 2);
    expect(verseCount(parseRangeId('JHN.3.16')!)).toBe(1);
  });
  it('merges overlapping and adjacent ranges', () => {
    const merged = normalizeRanges(parseReferences('John 3:16-18; John 3:1-5; John 3:6-10; John 3:17-20; Gen 1; Gen 2')!);
    expect(merged.map(rangeId)).toEqual(['GEN.1.1-GEN.2.25', 'JHN.3.1-JHN.3.10', 'JHN.3.16-JHN.3.20']);
  });
});

describe('findReferences in prose', () => {
  const text = 'As Paul says in Romans 8:28, and see John 3:16-17; Is 5 not; I am 5 years old. Mark 2 things. See also 1 Peter 5:7 (and Hezekiah 3:4).';
  it('finds real references and skips look-alikes in strict mode', () => {
    expect(findReferences(text, { strict: true }).map((f) => f.text)).toEqual(['Romans 8:28', 'John 3:16-17', 'Mark 2', '1 Peter 5:7']);
  });
  it('reports positions', () => {
    for (const f of findReferences(text, { strict: true })) expect(text.slice(f.start, f.end)).toBe(f.text);
  });
  it('keeps the valid prefix of a list', () => {
    const f = findReferences('John 3:16, 99 bottles');
    expect(f.map((x) => x.text)).toEqual(['John 3:16']);
  });
});
