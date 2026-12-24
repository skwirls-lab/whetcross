import { expect, test, type Page } from '@playwright/test';
import { adminDb, createGroup, createUser, ensureAdmin, expectToast, sheet, signedInPage, uniq } from './helpers';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const main = (page: Page) => page.getByRole('navigation', { name: 'Main' }).filter({ visible: true });

test('feedback is about the screen the person came from, keeps what was written, and reaches the admin, who can write back', async ({ browser }) => {
  const admin = await ensureAdmin();
  const tess = await createUser('Tess');
  const g = await createGroup(tess, `Testers ${uniq()}`);
  const { page, context } = await signedInPage(browser, tess, PHONE);
  await page.goto(`/groups/${g.id}?tab=plans`);
  await expect(page.getByRole('tab', { name: 'Plans' })).toBeVisible();
  await main(page).getByRole('link', { name: 'Me', exact: true }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  const form = sheet(page, 'Send feedback');
  await expect(form.getByLabel('Which part of the app?')).toHaveValue('groups');
  await expect(form.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'An idea' }).click();
  const text = `A calendar would help us. ${uniq()}`;
  await form.getByLabel('In your own words').fill(text);
  // Closed by mistake: nothing is lost.
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(form.getByLabel('In your own words')).toHaveValue(text);
  await expect(form.getByRole('switch', { name: /You may write back to me/ })).toHaveAttribute('aria-checked', 'false');
  await form.getByRole('switch', { name: /You may write back to me/ }).click();
  await form.getByRole('button', { name: 'Send', exact: true }).click();
  await expectToast(page, 'Thank you. We read every one.');
  // The next one starts empty. It is also on Home and in Settings.
  await main(page).getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(form.getByLabel('Which part of the app?')).toHaveValue('home');
  await expect(form.getByLabel('In your own words')).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Send feedback' })).toBeVisible();
  await context.close();

  const a = await signedInPage(browser, admin, PHONE);
  await a.page.goto('/admin?tab=feedback');
  const item = a.page.getByRole('region', { name: 'What people wrote' }).getByRole('listitem').filter({ hasText: text });
  await expect(item).toContainText('An idea · Groups');
  await expect(item).toContainText(tess.name);
  await expect(item).toContainText('/groups/…?tab=plans');
  await expect(item).not.toContainText(g.id);
  await expect(item.getByRole('link', { name: 'Write back' })).toHaveAttribute('href', new RegExp(`^mailto:${tess.email}`));
  await item.getByRole('button', { name: 'Done' }).click();
  await expect(item).toBeHidden();
  await a.context.close();
});

test('a screen that breaks for someone shows up for the admin, without saying whose it was', async ({ browser }) => {
  const admin = await ensureAdmin();
  const user = await createUser('Briar');
  const { page, context } = await signedInPage(browser, user, PHONE);
  await expect(page.getByRole('button', { name: 'Send feedback' })).toBeVisible();
  // A record no version of the app would write.
  await adminDb.doc(`users/${user.uid}`).update({ displayName: null });
  await expect(page.getByRole('alert')).toContainText('We are told that this happened, but not to whom.');
  await context.close();

  const a = await signedInPage(browser, admin, PHONE);
  await a.page.goto('/admin?tab=feedback');
  const item = a.page.getByRole('region', { name: 'Broken screens' }).getByRole('listitem').filter({ hasText: "(reading 'split')" }).first();
  await expect(item).toContainText(/TypeError/);
  await expect(item).toContainText(/HomePage|index-/);
  await expect(item).not.toContainText(user.uid);
  await item.getByRole('button', { name: 'Mark as fixed' }).click();
  await expect(item).toBeHidden();
  await a.context.close();
});
