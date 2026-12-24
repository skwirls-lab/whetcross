import { expect, test } from '@playwright/test';
import { api, createUser, ensureAdmin, signedInPage } from './helpers';

test.describe('Reader, signed out', () => {
  test('opens a chapter, changes translation, and finds a reference by search', async ({ page }) => {
    await page.goto('/read/JHN/3');
    const chapter = page.getByRole('article', { name: 'John chapter 3' });
    // Someone who has not chosen a translation reads the BSB.
    await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('BSB');
    await expect(chapter).toContainText('For God so loved the world that He gave His one and only Son');

    // Change translation from the header. A verse that was chosen stays chosen.
    await chapter.getByRole('button', { name: /^Verse 16\. / }).click();
    await expect(page.getByRole('toolbar', { name: 'Verse actions' })).toBeVisible();
    await page.getByRole('button', { name: /Change translation/ }).click();
    const translations = page.getByRole('dialog', { name: 'Translation' });
    await translations.getByRole('button', { name: /World English Bible/ }).click();
    await expect(translations).toBeHidden();
    await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('WEB');
    await expect(page.getByRole('toolbar', { name: 'Verse actions' })).toBeVisible();
    await expect(chapter).toContainText('one and only');
    await expect(chapter).not.toContainText('He gave His one and only Son');

    // The choice is remembered on this device.
    await page.reload();
    await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('WEB');
    await expect(chapter).toContainText('one and only');

    // Search: a reference offers a direct link...
    await page.getByRole('link', { name: 'Search the Bible' }).click();
    await expect(page.getByRole('heading', { name: 'Search', exact: true })).toBeVisible();
    const box = page.getByRole('searchbox', { name: 'Search the Bible' });
    await box.fill('Romans 8:28');
    await page.getByRole('link', { name: /Go to Romans 8:28/ }).click();
    await expect(page).toHaveURL(/\/read\/ROM\/8\?v=28/);
    await expect(page.getByRole('article', { name: 'Romans chapter 8' })).toContainText('all things work together for good');

    // ...and words are found in the text.
    await page.goto('/search');
    await page.getByRole('searchbox', { name: 'Search the Bible' }).fill('"good shepherd"');
    const hit = page.getByRole('link', { name: /John 10:11/ });
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page).toHaveURL(/\/read\/JHN\/10\?v=11/);
    await expect(page.getByRole('article', { name: 'John chapter 10' })).toContainText('good shepherd');
  });

  test('goes to a reference typed into the book picker', async ({ page }) => {
    await page.goto('/read/JHN/3');
    await page.getByRole('button', { name: /Choose a book and chapter/ }).click();
    const picker = page.getByRole('dialog', { name: 'Go to' });
    await picker.getByRole('textbox', { name: 'Book or reference' }).fill('Psalm 23');
    await picker.getByRole('textbox', { name: 'Book or reference' }).press('Enter');
    await expect(page).toHaveURL(/\/read\/PSA\/23/);
    await expect(page.getByRole('article', { name: 'Psalms chapter 23' })).toContainText('shepherd');
    await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /Ps 24/ }).click();
    await expect(page.getByRole('article', { name: 'Psalms chapter 24' })).toContainText('and the fullness thereof');
  });
});

test.describe('Reader, offline', () => {
  test.use({ serviceWorkers: 'allow' });

  test('a chapter that was opened still renders after going offline and reloading', async ({ page, context }) => {
    await page.goto('/read/JHN/3');
    const chapter = page.getByRole('article', { name: 'John chapter 3' });
    await expect(chapter).toContainText('For God so loved the world');
    // The app shell is saved by the service worker once it has installed.
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (reg.active?.state !== 'activated') await new Promise<void>((done) => reg.active!.addEventListener('statechange', () => reg.active!.state === 'activated' && done()));
    });

    await context.setOffline(true);
    await page.reload();
    await expect(chapter).toContainText('For God so loved the world');
    await expect(page.getByText('You are offline.')).toBeVisible();
    await expect(page.getByText('This chapter is not saved on your device')).toBeHidden();

    // Another chapter of the same book is on the device too.
    await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /John 4|Jn 4|Jhn 4/i }).click();
    await expect(page.getByRole('article', { name: 'John chapter 4' })).toContainText('Jacob');
    await context.setOffline(false);
  });
});

test.describe('Reader, a licensed translation', () => {
  test('is read one chapter at a time, with its copyright notice, and is not searched or downloaded', async ({ browser }) => {
    const admin = await ensureAdmin();
    const reader = await createUser('Lydia Licensed');
    // The emulator answers for the licensed text with a stand-in, so no key is involved.
    await api(admin, 'adminSetTranslations', { remote: [{ id: 'NIV', name: 'New International Version', copyright: 'Scripture stand-in notice, © Biblica.', apiBibleId: 'abc123', offlineAllowed: false }] });
    const { context, page } = await signedInPage(browser, reader);
    try {
      const asked: { book?: string; chapter?: number }[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' && /\/bibleProxy$/.test(new URL(r.url()).pathname)) asked.push((r.postDataJSON() as { data: { book?: string; chapter?: number } }).data);
      });

      await page.goto('/read/JHN/3');
      const chapter = page.getByRole('article', { name: 'John chapter 3' });
      await expect(chapter).toContainText('For God so loved the world');
      await page.getByRole('button', { name: /Change translation/ }).click();
      const translations = page.getByRole('dialog', { name: 'Translation' });
      const row = translations.getByRole('listitem').filter({ hasText: 'New International Version' });
      // It cannot be downloaded for offline reading.
      await expect(row).toContainText('Online only');
      await expect(row.getByRole('button', { name: /Download/ })).toHaveCount(0);
      await row.getByRole('button', { name: /New International Version/ }).click();
      await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('NIV');
      await expect(chapter).toContainText('NIV stand-in text for JHN 3:16.');
      await expect(chapter).toContainText('Scripture stand-in notice, © Biblica.');
      await expect(chapter).not.toContainText('For God so loved the world');
      // One request, for the chapter on screen.
      expect(asked).toEqual([{ translation: 'NIV', book: 'JHN', chapter: 3 }]);

      // The next chapter is one more request; going back asks for nothing.
      await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /4/ }).click();
      await expect(page.getByRole('article', { name: 'John chapter 4' })).toContainText('NIV stand-in text for JHN 4:1.');
      expect(asked).toHaveLength(2);
      expect(asked[1]).toMatchObject({ book: 'JHN', chapter: 4 });
      await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /3/ }).click();
      await expect(chapter).toContainText('NIV stand-in text for JHN 3:1.');
      expect(asked).toHaveLength(2);

      // After a reload the reader opens straight in the same translation.
      await page.reload();
      await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('NIV');
      await expect(chapter).toContainText('NIV stand-in text for JHN 3:16.');
      expect(asked).toHaveLength(3);

      // Word search says it is unavailable and asks for no text; a bundled translation can be searched instead.
      await page.goto('/search');
      await expect(page.getByText('Word search is not available in the NIV.')).toBeVisible();
      const box = page.getByRole('searchbox', { name: 'Search the Bible' });
      await box.fill('"good shepherd"');
      await expect(page.getByRole('link', { name: /John 10:11/ })).toHaveCount(0);
      await page.getByRole('button', { name: 'Search the KJV' }).click();
      await expect(page.getByRole('link', { name: /John 10:11/ })).toBeVisible();
      expect(asked).toHaveLength(3);
      // A reference still opens in the licensed translation.
      await box.fill('Romans 8:28');
      await page.getByRole('link', { name: /Go to Romans 8:28/ }).click();
      await expect(page.getByRole('article', { name: 'Romans chapter 8' })).toContainText('NIV stand-in text for ROM 8:28.');
      expect(asked).toHaveLength(4);
      expect(asked.every((a) => Number.isInteger(a.chapter))).toBe(true);
    } finally {
      await api(admin, 'adminSetTranslations', { remote: [] });
      await context.close();
    }
  });
});
