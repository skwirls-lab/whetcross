import { expect, test } from '@playwright/test';

test.describe('Reader, signed out', () => {
  test('opens a chapter, changes translation, and finds a reference by search', async ({ page }) => {
    await page.goto('/read/JHN/3');
    const chapter = page.getByRole('article', { name: 'John chapter 3' });
    await expect(chapter).toContainText('For God so loved the world');
    await expect(chapter).toContainText('only begotten Son');

    // Change translation from the header.
    await page.getByRole('button', { name: /Change translation/ }).click();
    const translations = page.getByRole('dialog', { name: 'Translation' });
    await translations.getByRole('button', { name: /World English Bible/ }).click();
    await expect(translations).toBeHidden();
    await expect(page.getByRole('button', { name: /Change translation/ })).toHaveText('WEB');
    await expect(chapter).toContainText('one and only');
    await expect(chapter).not.toContainText('only begotten Son');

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
    await expect(page.getByRole('article', { name: 'Psalms chapter 24' })).toContainText('and the fulness thereof');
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
