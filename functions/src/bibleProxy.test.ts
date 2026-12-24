import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { book, versesIn } from '@app/shared';

const config = vi.hoisted(() => ({ remote: [] as { id: string; name: string; copyright: string; apiBibleId: string; offlineAllowed: boolean }[], reads: 0 }));
const budget = vi.hoisted(() => ({ reserved: [] as string[], extra: 0, refuse: false }));

// The module under test only needs the configuration document and `fail` from the core; nothing here touches Firestore.
vi.mock('./core', () => ({
  db: {
    doc: (path: string) => ({
      get: async () => {
        config.reads++;
        return { data: () => (path === 'config/translations' ? { remote: config.remote } : undefined) };
      },
    }),
    // Only the correction of a wrong Bible id writes, and only to that document.
    runTransaction: async (fn: (tx: object) => Promise<unknown>) =>
      fn({ get: async () => ({ data: () => ({ remote: config.remote }) }), update: (_ref: unknown, patch: { remote: typeof config.remote }) => void (config.remote = patch.remote) }),
  },
  fail: (code: string, message: string) => {
    throw Object.assign(new Error(message), { code });
  },
}));

vi.mock('./bibleBudget', () => ({
  reserveBibleRequest: async (uid: string) => {
    if (budget.refuse) throw Object.assign(new Error('used up'), { code: 'resource-exhausted' });
    budget.reserved.push(uid);
  },
  countExtraBibleRequests: async (n: number) => {
    budget.extra += n;
  },
}));

import { CHAPTER_CACHE, bibleProxySchema, clearChapterCache, fetchRemoteChapter as fetchFor, matchBible, splitVerses, usingFakeBible, validChapter } from './bibleProxy';

const READER = 'reader-1';
const fetchRemoteChapter = (t: string, b: Parameters<typeof fetchFor>[1], c: number, uid = READER) => fetchFor(t, b, c, uid);

const NIV = { id: 'NIV', name: 'New International Version', copyright: '© Biblica', apiBibleId: 'bible-id-1', offlineAllowed: false };

/** A stand-in for the upstream: answers every chapter with numbered verses and records what was asked. */
function upstream(status = 200) {
  const calls: { url: string; key: string | undefined }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, key: (init?.headers as Record<string, string> | undefined)?.['api-key'] });
    const m = /\/chapters\/([A-Z0-9]+)\.(\d+)\?/.exec(u)!;
    const content = `[1] First of ${m[1]} ${m[2]}.\n   [2] Second,\n with a break. [3] Third.`;
    return new Response(JSON.stringify(status === 200 ? { data: { content }, meta: { fumsToken: `token-${m[1]}-${m[2]}` } } : { error: 'nope' }), { status });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);

beforeEach(() => {
  config.remote = [NIV];
  config.reads = 0;
  Object.assign(budget, { reserved: [], extra: 0, refuse: false });
  clearChapterCache();
  process.env.API_BIBLE_KEY = 'test-key';
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete process.env.API_BIBLE_KEY;
  delete process.env.BIBLE_FAKE;
  delete process.env.FUNCTIONS_EMULATOR;
});

describe('request validation', () => {
  it('takes one chapter, and never a whole book', () => {
    expect(bibleProxySchema.safeParse({ translation: 'NIV', book: 'GEN' }).success).toBe(false);
    expect(bibleProxySchema.parse({ translation: 'NIV', book: 'GEN', chapter: 3 }).chapter).toBe(3);
  });

  it('refuses a chapter that is not a whole number from 1, an unknown book, and a malformed translation', () => {
    for (const chapter of [0, -1, 1.5, 151, '3', null, Number.NaN]) expect(bibleProxySchema.safeParse({ translation: 'NIV', book: 'GEN', chapter }).success).toBe(false);
    expect(bibleProxySchema.safeParse({ translation: 'NIV', book: 'XXX', chapter: 1 }).success).toBe(false);
    expect(bibleProxySchema.safeParse({ translation: 'niv', book: 'GEN', chapter: 1 }).success).toBe(false);
    expect(bibleProxySchema.safeParse({ translation: 'NIV/../x', book: 'GEN', chapter: 1 }).success).toBe(false);
  });

  it('checks the chapter against the length of the book', () => {
    expect(validChapter('GEN', 1)).toBe(1);
    expect(validChapter('GEN', 50)).toBe(50);
    expect(validChapter('GEN', 51)).toBeNull();
    expect(validChapter('PSA', 150)).toBe(150);
    expect(validChapter('PSA', 151)).toBeNull();
    expect(validChapter('JUD', 1)).toBe(1);
    expect(validChapter('JUD', 2)).toBeNull();
    for (const bad of [0, -3, 2.5, '2', undefined, null, Number.NaN, Infinity]) expect(validChapter('GEN', bad)).toBeNull();
  });
});

describe('splitVerses', () => {
  it('splits numbered text into verses and tidies spacing', () => {
    expect(splitVerses('[1] In the beginning\n  God created. [2] And the earth   was without form.', 3)).toEqual(['In the beginning God created.', 'And the earth was without form.', '']);
  });

  it('leaves a verse the translation omits empty, and ignores numbers outside the chapter', () => {
    expect(splitVerses('[1] One. [3] Three. [9] Nine. [0] Zero.', 3)).toEqual(['One.', '', 'Three.']);
    expect(splitVerses('', 2)).toEqual(['', '']);
  });
});

describe('finding the right Bible and address', () => {
  /** Answers by address and Bible id, so a test can say which combinations work. */
  function world(opts: { goodHost?: string; goodId: string; list?: object[] }) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (opts.goodHost && !u.startsWith(opts.goodHost)) return new Response('{}', { status: 401 });
      if (/\/v1\/bibles$/.test(u)) return new Response(JSON.stringify({ data: opts.list ?? [] }));
      if (!u.includes(`/bibles/${opts.goodId}/`)) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ data: { content: '[1] One. [2] Two.' } }));
    }));
    return calls;
  }

  it('matches by abbreviation, then a longer abbreviation, then name', () => {
    const list = [{ id: 'a', abbreviation: 'NLT', name: 'New Living Translation' }, { id: 'b', abbreviation: 'NIV11', name: 'New International Version 2011' }, { id: 'c', abbreviation: 'engNKJV', abbreviationLocal: 'NKJV', name: 'New King James Version' }];
    expect(matchBible(list, 'NLT', '')).toBe('a');
    expect(matchBible(list, 'NIV', '')).toBe('b');
    expect(matchBible(list, 'NKJV', '')).toBe('c');
    expect(matchBible(list, 'XYZ', 'new living')).toBe('a');
    expect(matchBible(list, 'XYZ', 'Nothing Like It')).toBeNull();
    expect(matchBible([], 'NIV', 'New International Version')).toBeNull();
  });

  it('uses the current address, and the older one only when that cannot answer', async () => {
    const calls = world({ goodHost: 'https://api.scripture.api.bible/', goodId: 'bible-id-1' });
    expect((await fetchRemoteChapter('NIV', 'GEN', 1)).verses.slice(0, 2)).toEqual(['One.', 'Two.']);
    expect(calls.map((u) => new URL(u).host)).toEqual(['rest.api.bible', 'api.scripture.api.bible']);
    // One was reserved before asking; the second is added to the month afterwards.
    expect(budget.reserved).toEqual([READER]);
    expect(budget.extra).toBe(1);
  });

  it('does not ask the other address once the allowance is used up: it is the same allowance', async () => {
    const calls = upstream(429);
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1))).toBe('resource-exhausted');
    expect(calls).toHaveLength(1);
  });

  it('looks the Bible up by abbreviation when the configured id is not one the key can read, and corrects the setting', async () => {
    const calls = world({ goodId: 'real-niv', list: [{ id: 'real-nlt', abbreviation: 'NLT' }, { id: 'real-niv', abbreviation: 'NIV' }] });
    config.remote = [NIV, { ...NIV, id: 'NLT', apiBibleId: 'untouched' }];
    expect((await fetchRemoteChapter('NIV', 'GEN', 1)).verses[0]).toBe('One.');
    // Both addresses refuse the wrong id, then the list, then the right one.
    expect(calls).toHaveLength(4);
    expect(calls[3]).toContain('/bibles/real-niv/chapters/GEN.1?');
    expect(budget.extra).toBe(3);
    expect(config.remote.map((t) => t.apiBibleId)).toEqual(['real-niv', 'untouched']);
    // From here on, on any instance, it is one request again.
    clearChapterCache();
    await fetchRemoteChapter('NIV', 'GEN', 2);
    expect(calls).toHaveLength(5);
    expect(calls[4]).toContain('/bibles/real-niv/chapters/GEN.2?');
  });

  it('says the set-up is wrong when the key is refused everywhere or no Bible matches', async () => {
    world({ goodHost: 'https://nowhere/', goodId: 'x' });
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1))).toBe('failed-precondition');
    world({ goodId: 'real-niv', list: [{ id: 'real-nlt', abbreviation: 'NLT' }] });
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 2))).toBe('failed-precondition');
  });
});

describe('fetching one chapter', () => {
  it('makes exactly one upstream request, for that chapter, with the key in a header', async () => {
    const calls = upstream();
    const res = await fetchRemoteChapter('NIV', 'PSA', 23);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('https://rest.api.bible/v1/bibles/bible-id-1/chapters/PSA.23?');
    expect(calls[0]!.url).toContain('content-type=text');
    expect(calls[0]!.url).not.toContain('test-key');
    expect(calls[0]!.key).toBe('test-key');
    expect(res).toMatchObject({ translation: 'NIV', book: 'PSA', chapter: 23 });
    expect(res.verses).toHaveLength(versesIn('PSA', 23));
    expect(res.verses.slice(0, 4)).toEqual(['First of PSA 23.', 'Second, with a break.', 'Third.', '']);
    expect(budget).toMatchObject({ reserved: [READER], extra: 0 });
  });

  it('passes on the token that lets the showing be reported, from memory as well, and copes without one', async () => {
    upstream();
    expect((await fetchRemoteChapter('NIV', 'PSA', 23)).fumsToken).toBe('token-PSA-23');
    expect((await fetchRemoteChapter('NIV', 'PSA', 23, 'someone-else')).fumsToken).toBe('token-PSA-23');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { content: '[1] One.' } }))));
    expect(await fetchRemoteChapter('NIV', 'PSA', 24)).toMatchObject({ fumsToken: null, verses: expect.arrayContaining(['One.']) });
    expect(String(warn.mock.calls[0]![0])).toContain('bible_proxy_no_usage_token');
    warn.mockRestore();
  });

  it('asks nothing upstream when the allowance refuses, and does not count a chapter answered from memory', async () => {
    const calls = upstream();
    await fetchRemoteChapter('NIV', 'JHN', 1);
    await fetchRemoteChapter('NIV', 'JHN', 1, 'someone-else');
    expect(budget.reserved).toEqual([READER]);
    budget.refuse = true;
    expect(await code(fetchRemoteChapter('NIV', 'JHN', 2))).toBe('resource-exhausted');
    expect(calls).toHaveLength(1);
    // What is already in memory is still served.
    expect((await fetchRemoteChapter('NIV', 'JHN', 1)).verses[0]).toBe('First of JHN 1.');
  });

  it('refuses a chapter the book does not have without asking upstream or reading the configuration', async () => {
    const calls = upstream();
    expect(await code(fetchRemoteChapter('NIV', 'JUD', 2))).toBe('invalid-argument');
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 0))).toBe('invalid-argument');
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1.5))).toBe('invalid-argument');
    expect(calls).toHaveLength(0);
    expect(config.reads).toBe(0);
  });

  it('refuses a translation that is not configured', async () => {
    const calls = upstream();
    expect(await code(fetchRemoteChapter('ESV', 'GEN', 1))).toBe('not-found');
    expect(calls).toHaveLength(0);
  });

  it('is off, and asks nothing upstream, when the key is unset or the placeholder', async () => {
    const calls = upstream();
    delete process.env.API_BIBLE_KEY;
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1))).toBe('failed-precondition');
    process.env.API_BIBLE_KEY = 'disabled';
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1))).toBe('failed-precondition');
    expect(calls).toHaveLength(0);
  });

  it('reports an upstream failure, and says so plainly when the daily allowance is used up', async () => {
    upstream(500);
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 1))).toBe('internal');
    upstream(429);
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 2))).toBe('resource-exhausted');
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('socket hang up'))));
    expect(await code(fetchRemoteChapter('NIV', 'GEN', 3))).toBe('internal');
  });
});

describe('the short memory of recent chapters', () => {
  it('answers a repeat from memory, and separate chapters and translations separately', async () => {
    const calls = upstream();
    config.remote = [NIV, { ...NIV, id: 'NLT', apiBibleId: 'bible-id-2' }];
    const first = await fetchRemoteChapter('NIV', 'JHN', 3);
    expect(await fetchRemoteChapter('NIV', 'JHN', 3)).toEqual(first);
    expect(calls).toHaveLength(1);
    await fetchRemoteChapter('NIV', 'JHN', 4);
    await fetchRemoteChapter('NLT', 'JHN', 3);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.url).toContain('/bibles/bible-id-2/chapters/JHN.3?');
  });

  it('shares one upstream request between people asking for the same chapter at the same moment', async () => {
    const calls = upstream();
    await Promise.all([fetchRemoteChapter('NIV', 'ROM', 8), fetchRemoteChapter('NIV', 'ROM', 8), fetchRemoteChapter('NIV', 'ROM', 8)]);
    expect(calls).toHaveLength(1);
  });

  it('forgets a chapter after its time is up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const calls = upstream();
    await fetchRemoteChapter('NIV', 'ROM', 8);
    vi.setSystemTime(Date.now() + CHAPTER_CACHE.ttlMs - 1000);
    await fetchRemoteChapter('NIV', 'ROM', 8);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2000);
    await fetchRemoteChapter('NIV', 'ROM', 8);
    expect(calls).toHaveLength(2);
  });

  it('does not remember a failure', async () => {
    upstream(500);
    expect(await code(fetchRemoteChapter('NIV', 'ROM', 8))).toBe('internal');
    const calls = upstream();
    await fetchRemoteChapter('NIV', 'ROM', 8);
    expect(calls).toHaveLength(1);
  });

  it('holds a bounded number of chapters, dropping the oldest', async () => {
    const calls = upstream();
    await fetchRemoteChapter('NIV', 'GEN', 1);
    let n = 0;
    outer: for (const b of ['PSA', 'ISA', 'JER', 'EZK', 'EXO', 'NUM', 'DEU', '1CH', '2CH', 'JOB', 'PRO', 'MAT', 'ACT'] as const) {
      for (let c = 1; c <= book(b).chapters; c++) {
        await fetchRemoteChapter('NIV', b, c);
        if (++n === CHAPTER_CACHE.max) break outer;
      }
    }
    expect(n).toBe(CHAPTER_CACHE.max);
    expect(calls).toHaveLength(CHAPTER_CACHE.max + 1);
    // The first chapter was pushed out; the most recent one was not.
    await fetchRemoteChapter('NIV', 'GEN', 1);
    expect(calls).toHaveLength(CHAPTER_CACHE.max + 2);
    await fetchRemoteChapter('NIV', 'PSA', 2);
    expect(calls).toHaveLength(CHAPTER_CACHE.max + 2);
  });
});

describe('the emulator stand-in', () => {
  it('is honoured only inside the emulator', async () => {
    process.env.BIBLE_FAKE = '1';
    expect(usingFakeBible()).toBe(false);
    const calls = upstream();
    await fetchRemoteChapter('NIV', 'GEN', 1);
    expect(calls).toHaveLength(1);
  });

  it('needs no key and asks nothing upstream', async () => {
    process.env.BIBLE_FAKE = '1';
    process.env.FUNCTIONS_EMULATOR = 'true';
    delete process.env.API_BIBLE_KEY;
    const calls = upstream();
    const res = await fetchRemoteChapter('NIV', 'JHN', 3);
    expect(calls).toHaveLength(0);
    expect(res.verses).toHaveLength(versesIn('JHN', 3));
    expect(res.verses[15]).toBe('NIV stand-in text for JHN 3:16.');
    expect(await code(fetchRemoteChapter('ESV', 'JHN', 3))).toBe('not-found');
  });
});
