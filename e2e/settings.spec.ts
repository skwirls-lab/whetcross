import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { adminDb, createUser, dismissMilestones, expectToast, sheet, signIn, waitFor } from './helpers';

test('settings: reader settings persist across a reload and come back from the account', async ({ page }) => {
  const user = await createUser('Tabitha');
  await signIn(page, user);
  await page.goto('/read/JHN/3');
  const chapter = page.getByRole('article', { name: 'John chapter 3' });
  await expect(chapter).toContainText('For God so loved the world');
  await expect(chapter).toHaveCSS('font-size', '19px');

  await page.getByRole('button', { name: 'Reading settings' }).click();
  const settings = sheet(page, 'Reading settings');
  await settings.getByRole('button', { name: 'Larger text' }).click();
  await settings.getByRole('button', { name: 'Larger text' }).click();
  await settings.getByRole('button', { name: 'Larger text' }).click();
  await settings.getByRole('button', { name: 'Sans' }).click();
  await settings.getByRole('button', { name: 'Dark' }).click();
  await settings.getByRole('switch', { name: 'One verse per line' }).click();
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(chapter).toHaveCSS('font-size', '22px');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.reload();
  await expect(chapter).toContainText('For God so loved the world');
  await expect(chapter).toHaveCSS('font-size', '22px');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Reading settings' }).click();
  await expect(settings.getByRole('button', { name: 'Sans' })).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.getByRole('switch', { name: 'One verse per line' })).toHaveAttribute('aria-checked', 'true');
  await settings.getByRole('button', { name: 'Close' }).click();

  // The Settings screen shows the same choice, and changes made there reach the reader.
  await page.goto('/settings');
  await expect(page.getByLabel('Appearance')).toHaveValue('dark');
  await page.getByLabel('Appearance').selectOption('sepia');
  await page.getByLabel('Bible translation').selectOption('WEB');
  await page.getByLabel('Shortest reading worth logging').selectOption('120');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');

  // Not only on this device: wipe the local copy and the account's settings come back.
  await waitFor(async () => {
    const saved = (await adminDb.doc(`users/${user.uid}/private/settings`).get()).data();
    return saved?.reader?.theme === 'sepia' && saved?.minAutoLogSeconds === 120;
  });
  await page.evaluate(() => localStorage.removeItem('app.settings.v1'));
  await page.reload();
  await expect(page.getByLabel('Appearance')).toHaveValue('sepia');
  await expect(page.getByLabel('Bible translation')).toHaveValue('WEB');
  await expect(page.getByLabel('Shortest reading worth logging')).toHaveValue('120');
  await page.goto('/read/JHN/3');
  await expect(chapter).toContainText('one and only');
  await expect(chapter).toHaveCSS('font-size', '22px');
});

test('account: export my data downloads a JSON file with what I logged', async ({ page }) => {
  const user = await createUser('Exporter');
  await signIn(page, user);
  await page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(page, 'Log time');
  await log.getByLabel('What did you read?').fill('James 1');
  await log.getByRole('button', { name: 'Add', exact: true }).click();
  await log.getByRole('button', { name: '10 minutes' }).click();
  await log.getByRole('button', { name: /Add a title, takeaway/ }).click();
  await log.getByLabel('Private note').fill('Only for my eyes.');
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await dismissMilestones(page, 8_000);

  await page.goto('/settings');
  await dismissMilestones(page, 1_000);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download my data' }).click()]);
  expect(download.suggestedFilename()).toMatch(/-my-data\.json$/);
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(data.profile.displayName).toBe(user.name);
  expect(data.profile.username).toBe(user.username);
  expect(data.private.settings.translation).toBe('KJV');
  expect(data.sessions).toHaveLength(1);
  expect(data.sessions[0].passages).toEqual(['JAS.1.1-JAS.1.27']);
  expect(data.sessions[0].durationSec).toBe(600);
  expect(data.sessions[0].privateNote).toBe('Only for my eyes.');
  expect(typeof data.exportedAt).toBe('string');
});

test('account: deleting the account signs out and the account can no longer sign in', async ({ page }) => {
  const user = await createUser('Leaver');
  await signIn(page, user);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  const confirm = sheet(page, 'Delete your account?');
  const destroy = confirm.getByRole('button', { name: 'Delete everything' });
  await expect(destroy).toBeDisabled();
  await confirm.getByLabel('Type DELETE to confirm').fill('delete');
  await expect(destroy).toBeDisabled();
  await confirm.getByLabel('Type DELETE to confirm').fill('DELETE');
  await destroy.click();
  await expectToast(page, 'Your account has been deleted.');

  // Signed out, on the public landing page.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Get started' })).toBeVisible();
  await page.goto('/me');
  await expect(page).toHaveURL(/\/signin/);

  // The old credentials no longer work.
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('alert')).toHaveText('That email and password do not match.');
  await expect(page).toHaveURL(/\/signin/);
});
