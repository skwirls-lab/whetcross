/**
 * §5.4, §5.5: licensed translations are fetched one chapter at a time through the proxy. The emulator runs with the
 * stand-in upstream (`BIBLE_FAKE=1`, honoured only there), so the whole request path is exercised without a key;
 * the upstream request itself, the key handling and the short memory are unit-tested in functions/src/bibleProxy.test.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { utcDate, versesIn } from '@app/shared';
import { PERSON_DAILY, dailyPace } from '../../functions/src/bibleBudget';
import { callFunction, createAdmin, createUser, db, dumpAll, expectFail, get, resetEmulators, type TestUser } from './helpers';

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

  it('refuses a whole book, and limits chapters per person per hour', async () => {
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'RUT' }, u.token), 'invalid-argument');
    const p = await createUser();
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 1 }, p.token);
    expect((await rateDoc(p.uid, 'bible').get()).data()?.n).toBe(1);
    // An invalid request is refused before it is counted.
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 99 }, p.token), 'invalid-argument');
    expect((await rateDoc(p.uid, 'bible').get()).data()?.n).toBe(1);
    await rateDoc(p.uid, 'bible').update({ n: 239 });
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 2 }, p.token);
    await expectFail(callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 3 }, p.token), 'resource-exhausted');
    // Another person is unaffected.
    await callFunction('bibleProxy', { translation: 'NIV', book: 'GEN', chapter: 3 }, u.token);
  });

  it('passes on the token for reporting that the text was shown', async () => {
    const res = await callFunction('bibleProxy', { translation: 'NIV', book: 'JHN', chapter: 4 }, u.token);
    expect(res.fumsToken).toBe('stand-in-NIV-JHN.4');
  });

  describe('the allowance everyone shares', () => {
    const usage = db.doc('adminData/bibleUsage');
    const month = utcDate().slice(0, 7);
    const day = utcDate();
    let next = 1;
    /** A chapter nobody has asked for in this run, so it is not answered from memory. */
    const fresh = (who: TestUser) => callFunction('bibleProxy', { translation: 'NIV', book: 'ISA', chapter: next++ }, who.token);
    const alerts = async () => (await db.collection('adminQueue').get()).docs.map((d) => d.id).filter((i) => i.startsWith('bible_usage'));

    it('counts each new chapter once, for the app and for the person', async () => {
      await usage.set({ month, used: 10, day, usedToday: 4, limit: 5000 });
      const p = await createUser();
      await fresh(p);
      next--;
      await fresh(p); // the same chapter again: from memory
      expect(await usage.get().then((d) => d.data())).toMatchObject({ month, used: 11, day, usedToday: 5, limit: 5000 });
      expect(await get(`rateLimits/${p.uid}_bibleDay_${day}`)).toMatchObject({ n: 1 });
    });

    it('stops one person at their daily limit while others carry on', async () => {
      const [greedy, other] = [await createUser(), await createUser()];
      await db.doc(`rateLimits/${greedy.uid}_bibleDay_${day}`).set({ n: PERSON_DAILY });
      expect((await expectFail(fresh(greedy), 'resource-exhausted')).message).toContain('until tomorrow');
      await fresh(other);
    });

    it('keeps to a daily pace, so that a rush cannot empty the month', async () => {
      await usage.set({ month, used: 3000, day, usedToday: 3000, limit: 5000 });
      expect((await expectFail(fresh(u), 'resource-exhausted')).message).toContain('shared limit for today');
      // The next day it opens again.
      await usage.update({ day: '2000-01-01' });
      await fresh(u);
      // Three times an even share of what is left, and never fewer than a hundred.
      expect(dailyPace(5000, 0, '2026-03-01')).toBe(484);
      expect(dailyPace(5000, 2500, '2026-03-16')).toBe(469);
      expect(dailyPace(5000, 4990, '2026-03-30')).toBe(100);
    });

    it('stops at the end of the month\'s allowance, warns the administrators on the way, and starts again', async () => {
      await usage.set({ month, used: 3498, day: '2000-01-01', usedToday: 0, limit: 5000 });
      await fresh(u);
      expect(await alerts()).toEqual([]);
      await fresh(u); // 3,500 of 5,000
      expect(await alerts()).toEqual([`bible_usage_${month}_70`]);
      await fresh(u);
      expect(await alerts()).toHaveLength(1);
      await usage.update({ used: 4499 });
      await fresh(u);
      expect((await alerts()).sort()).toEqual([`bible_usage_${month}_70`, `bible_usage_${month}_90`]);

      await usage.update({ used: 5000 });
      expect((await expectFail(fresh(u), 'resource-exhausted')).message).toContain('until next month');
      await usage.set({ month: '2000-01', used: 5000, day: '2000-01-31', usedToday: 900, limit: 5000, warned: 0.9 });
      await fresh(u);
      expect((await usage.get()).data()).toMatchObject({ month, used: 1, day, usedToday: 1, warned: 0 });
    });
  });

  it('stores none of the text', async () => {
    await callFunction('bibleProxy', { translation: 'NIV', book: 'ROM', chapter: 8 }, u.token);
    const all = await dumpAll();
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((d) => JSON.stringify(d.data).includes('stand-in text')).map((d) => d.path)).toEqual([]);
  });
});
