/** The 66-book Protestant canon, USFM codes, display names, and the aliases the reference parser accepts. */

export interface BookInfo {
  id: BookId;
  name: string;
  short: string;
  testament: 'OT' | 'NT';
  chapters: number;
  /** Lower-case aliases without spaces or periods. The name and id are added automatically. */
  aliases: string[];
}

const RAW = [
  ['GEN', 'Genesis', 'Gen', 50, 'ge gn'],
  ['EXO', 'Exodus', 'Exod', 40, 'ex exod'],
  ['LEV', 'Leviticus', 'Lev', 27, 'le lv'],
  ['NUM', 'Numbers', 'Num', 36, 'nu nm nb numb'],
  ['DEU', 'Deuteronomy', 'Deut', 34, 'dt deut de'],
  ['JOS', 'Joshua', 'Josh', 24, 'josh jsh'],
  ['JDG', 'Judges', 'Judg', 21, 'judg jg jdgs'],
  ['RUT', 'Ruth', 'Ruth', 4, 'rth ru'],
  ['1SA', '1 Samuel', '1 Sam', 31, '1sam 1sm 1s isamuel isam firstsamuel 1stsamuel'],
  ['2SA', '2 Samuel', '2 Sam', 24, '2sam 2sm 2s iisamuel iisam secondsamuel 2ndsamuel'],
  ['1KI', '1 Kings', '1 Kgs', 22, '1kgs 1kin 1k ikings ikgs firstkings 1stkings'],
  ['2KI', '2 Kings', '2 Kgs', 25, '2kgs 2kin 2k iikings iikgs secondkings 2ndkings'],
  ['1CH', '1 Chronicles', '1 Chr', 29, '1chr 1chron 1ch ichronicles ichr firstchronicles 1stchronicles'],
  ['2CH', '2 Chronicles', '2 Chr', 36, '2chr 2chron 2ch iichronicles iichr secondchronicles 2ndchronicles'],
  ['EZR', 'Ezra', 'Ezra', 10, 'ez'],
  ['NEH', 'Nehemiah', 'Neh', 13, 'ne'],
  ['EST', 'Esther', 'Esth', 10, 'esth es'],
  ['JOB', 'Job', 'Job', 42, 'jb'],
  ['PSA', 'Psalms', 'Ps', 150, 'ps psalm pslm psm pss'],
  ['PRO', 'Proverbs', 'Prov', 31, 'prov pr prv proverb'],
  ['ECC', 'Ecclesiastes', 'Eccl', 12, 'eccl eccles ec qoh'],
  ['SNG', 'Song of Solomon', 'Song', 8, 'song songofsongs sos so canticles sg'],
  ['ISA', 'Isaiah', 'Isa', 66, 'is'],
  ['JER', 'Jeremiah', 'Jer', 52, 'je jr'],
  ['LAM', 'Lamentations', 'Lam', 5, 'la'],
  ['EZK', 'Ezekiel', 'Ezek', 48, 'ezek eze'],
  ['DAN', 'Daniel', 'Dan', 12, 'da dn'],
  ['HOS', 'Hosea', 'Hos', 14, 'ho'],
  ['JOL', 'Joel', 'Joel', 3, 'jl joe'],
  ['AMO', 'Amos', 'Amos', 9, 'am'],
  ['OBA', 'Obadiah', 'Obad', 1, 'obad ob'],
  ['JON', 'Jonah', 'Jonah', 4, 'jnh'],
  ['MIC', 'Micah', 'Mic', 7, 'mc'],
  ['NAM', 'Nahum', 'Nah', 3, 'nah na'],
  ['HAB', 'Habakkuk', 'Hab', 3, 'hb'],
  ['ZEP', 'Zephaniah', 'Zeph', 3, 'zeph zp'],
  ['HAG', 'Haggai', 'Hag', 2, 'hg'],
  ['ZEC', 'Zechariah', 'Zech', 14, 'zech zc'],
  ['MAL', 'Malachi', 'Mal', 4, 'ml'],
  ['MAT', 'Matthew', 'Matt', 28, 'matt mt'],
  ['MRK', 'Mark', 'Mark', 16, 'mk mr mar'],
  ['LUK', 'Luke', 'Luke', 24, 'lk lu'],
  ['JHN', 'John', 'John', 21, 'jn joh'],
  ['ACT', 'Acts', 'Acts', 28, 'ac actsoftheapostles'],
  ['ROM', 'Romans', 'Rom', 16, 'ro rm'],
  ['1CO', '1 Corinthians', '1 Cor', 16, '1cor icorinthians icor firstcorinthians 1stcorinthians'],
  ['2CO', '2 Corinthians', '2 Cor', 13, '2cor iicorinthians iicor secondcorinthians 2ndcorinthians'],
  ['GAL', 'Galatians', 'Gal', 6, 'ga'],
  ['EPH', 'Ephesians', 'Eph', 6, 'ephes'],
  ['PHP', 'Philippians', 'Phil', 4, 'phil pp php'],
  ['COL', 'Colossians', 'Col', 4, ''],
  ['1TH', '1 Thessalonians', '1 Thess', 5, '1thess 1thes 1th ithessalonians ithess firstthessalonians 1stthessalonians'],
  ['2TH', '2 Thessalonians', '2 Thess', 3, '2thess 2thes 2th iithessalonians iithess secondthessalonians 2ndthessalonians'],
  ['1TI', '1 Timothy', '1 Tim', 6, '1tim 1ti itimothy itim firsttimothy 1sttimothy'],
  ['2TI', '2 Timothy', '2 Tim', 4, '2tim 2ti iitimothy iitim secondtimothy 2ndtimothy'],
  ['TIT', 'Titus', 'Titus', 3, 'ti'],
  ['PHM', 'Philemon', 'Phlm', 1, 'phlm philem pm'],
  ['HEB', 'Hebrews', 'Heb', 13, ''],
  ['JAS', 'James', 'Jas', 5, 'jm jam'],
  ['1PE', '1 Peter', '1 Pet', 5, '1pet 1pe 1pt 1p ipeter ipet firstpeter 1stpeter'],
  ['2PE', '2 Peter', '2 Pet', 3, '2pet 2pe 2pt 2p iipeter iipet secondpeter 2ndpeter'],
  ['1JN', '1 John', '1 John', 5, '1jn 1jo 1joh 1j ijohn ijn firstjohn 1stjohn'],
  ['2JN', '2 John', '2 John', 1, '2jn 2jo 2joh 2j iijohn iijn secondjohn 2ndjohn'],
  ['3JN', '3 John', '3 John', 1, '3jn 3jo 3joh 3j iiijohn iiijn thirdjohn 3rdjohn'],
  ['JUD', 'Jude', 'Jude', 1, 'jd'],
  ['REV', 'Revelation', 'Rev', 22, 'rv re revelations revelationofjohn apocalypse'],
] as const;

export type BookId = (typeof RAW)[number][0];

export const BOOKS: readonly BookInfo[] = RAW.map(([id, name, short, chapters, aliases], i) => ({
  id,
  name,
  short,
  chapters,
  testament: i < 39 ? 'OT' : 'NT',
  aliases: aliases.split(' ').filter(Boolean),
}));

export const BOOK_IDS: readonly BookId[] = BOOKS.map((b) => b.id);
export const TOTAL_CHAPTERS = BOOKS.reduce((n, b) => n + b.chapters, 0);

const byId = new Map<string, BookInfo>(BOOKS.map((b) => [b.id, b]));
const order = new Map<string, number>(BOOKS.map((b, i) => [b.id, i]));

export function isBookId(x: unknown): x is BookId {
  return typeof x === 'string' && byId.has(x);
}

export function book(id: BookId): BookInfo {
  return byId.get(id)!;
}

export function bookIndex(id: BookId): number {
  return order.get(id)!;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s.]/g, '');

const aliasMap = new Map<string, BookId>();
for (const b of BOOKS) {
  for (const a of [b.id, b.name, b.short, ...b.aliases]) aliasMap.set(norm(a), b.id);
}

/** Looks up a book by any accepted name or abbreviation ("1 Cor", "Jn", "Psalm", "II Kings"). */
export function findBook(name: string): BookId | undefined {
  return aliasMap.get(norm(name));
}

/** All normalized aliases, longest first; used by the parser to find references inside free text. */
export const BOOK_ALIASES: readonly string[] = [...aliasMap.keys()].sort((a, b) => b.length - a.length);
