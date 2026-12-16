/**
 * §5.4, §5.5: licensed translations are fetched one chapter at a time through the proxy. The emulator runs with the
 * stand-in upstream (`BIBLE_FAKE=1`, honoured only there), so the whole request path is exercised without a key;
 * the upstream request itself, the key handling and the short memory are unit-tested in functions/src/bibleProxy.test.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { book, versesIn } from '@app/shared';
import { callFunction, createAdmin, createUser, db, dumpAll, expectFail, resetEmulators, type TestUser } from './helpers';

const NIV = { id: 'NIV', name: 'New International Version', copyright: '© Biblica', apiBibleId: 'abc123', offlineAllowed: false };
const HOUR = 3600;
const rateDoc = (uid: string, name: string) => db.doc(`rateLimits/${uid}_${name}_${Math.floor(Date.now() / (HOUR * 1000))}`);

describe('the Bible proxy, a chapter at a time', () => {
  let admin: TestUser;
  let u: TestUser;

  beforeAll(async () => {
    await resetEmulators();
    admin = await createAdmin();
    u = await createUser();
    await admin.call('adminSetTranslations', { remote: [NIV] });
  });

  it('returns one chapter, with a verse for every verse of that chapter', async () => {
    const res = await callFunction('bibleProxy', { translation: 'NIV', book: 'JHN', chapter: 3 }, u.token);
    expect(res).toMatchObject({ translation: 'NIV', book: 'JHN', chapter: 3 });
    expect(res.chapters).toBeUndefined();
    expect(res.verses).toHaveLength(versesIn('JHN', 3));
    expect(res.verses[15]).toBe('NIV stand-in text for JHN 3:16.');
    // The same chapter again, and the last chapter of the longest book.
    expect((await callFunction('bibleProxy', { translation: 'NIV', book: 'JHN', chapter: 3 }, u.token)).verses).toEqual(res.verses);
    expect((await callFunction('bibleProxy', { translation: 'NIV', book: 'PSA', chapter: 150 }, u.token)).verses).toHaveLength(versesIn('PSA', 150));
  });

  it('refuses a chapter the book does not have, and anything that is not a whole chapter number', async () => {
    for (const chapter of [0, -1, 2.5, 51, 151, 100000, '3', null]) await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter }, u.token), 'invalid-argument');
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'JUD', chapter: 2 }, u.token), 'invalid-argument');
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'XXX', chapter: 1 }, u.token), 'invalid-argument');
    await expectFail(callFunction('bibleProxy', { translation: 'niv', book: 'GEN', chapter: 1 }, u.token), 'invalid-argument');
    await expectFail(callFunction('bibleProxy', undefined, u.token), 'invalid-argument');
  });

  it('refuses a translation that is not configured, and anyone without a finished, unsuspended account', async () => {
    const body = { translation: 'NIV', book: 'GEN', chapter: 1 };
    await expectFail(callFunction('bibleProxy', { ...body, translation: 'ESV' }, u.token), 'not-found');
    await expectFail(callFunction('bibleProxy', body), 'unauthenticated');
    const fresh = await createUser({ onboard: false });
    await expectFail(callFunction('bibleProxy', body, fresh.token), 'failed-precondition');
    const s = await createUser();
    await admin.call('adminSetUser', { uid: s.uid, suspended: true });
    await expectFail(callFunction('bibleProxy', body, s.token), 'permission-denied');
  });

  it('still answers the older whole-book request', async () => {
    const res = await callFunction('bibleProxy', { translation: 'NIV', book: 'RUT' }, u.token);
    expect(res).toMatchObject({ translation: 'NIV', book: 'RUT' });
    expect(res.chapters).toHaveLength(book('RUT').chapters);
    expect(res.chapters.map((c: { verses: string[] }) => c.verses.length)).toEqual([1, 2, 3, 4].map((c) => versesIn('RUT', c)));
    expect(res.chapters[1].verses[0]).toBe('NIV stand-in text for RUT 2:1.');
  });

  it('limits chapters per person per hour, and whole books far more tightly, each on its own count', async () => {
    const p = await createUser();
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 1 }, p.token);
    expect((await rateDoc(p.uid, 'bible').get()).data()?.n).toBe(1);
    // An invalid request is refused before it is counted.
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 99 }, p.token), 'invalid-argument');
    expect((await rateDoc(p.uid, 'bible').get()).data()?.n).toBe(1);

    await rateDoc(p.uid, 'bible').update({ n: 239 });
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 2 }, p.token);
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 3 }, p.token), 'resource-exhausted');

    // Whole books are counted separately: six an hour.
    await callFunction('bibleProxy', { translation: 'NIV', book: 'JUD' }, p.token);
    expect((await rateDoc(p.uid, 'bibleBook').get()).data()?.n).toBe(1);
    await rateDoc(p.uid, 'bibleBook').update({ n: 5 });
    await callFunction('bibleProxy', { translation: 'NIV', book: 'JUD' }, p.token);
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'JUD' }, p.token), 'resource-exhausted');
    // Another person is unaffected.
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 3 }, u.token);
  });

  it('stores none of the text', async () => {
    await callFunction('bibleProxy', { translation: 'NIV', book: 'ROM', chapter: 8 }, u.token);
    const all = await dumpAll();
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((d) => JSON.stringify(d.data).includes('stand-in text')).map((d) => d.path)).toEqual([]);
  });
});
