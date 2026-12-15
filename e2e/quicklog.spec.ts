import { expect, test } from '@playwright/test';
import { createUser, dismissMilestones, expectToast, sheet, signIn } from './helpers';

test('quick log: a passage picked from the book grid is logged, then offered as a recent chip with a "continue" chip, and can be reflected on', async ({ page }) => {
  const user = await createUser('Gridley');
  await signIn(page, user);

  // Nothing logged and the reader never opened: no recent or "continue" chips yet.
  await page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(page, 'Log time');
  const picks = log.getByRole('group', { name: 'Quick picks' });
  await expect(picks.getByRole('button', { name: 'Pick from a list' })).toBeVisible();
  await expect(picks.getByRole('button', { name: /Continue where I left off/ })).toHaveCount(0);
  await expect(picks.getByRole('button', { name: /read recently/ })).toHaveCount(0);

  // Book, then chapter, from the grid; the typed reference box is still there beside it.
  await picks.getByRole('button', { name: 'Pick from a list' }).click();
  const grid = log.getByRole('group', { name: 'Pick a book and chapter' });
  await expect(grid.getByRole('heading', { name: 'New Testament' })).toBeVisible();
  await grid.getByRole('button', { name: 'Romans', exact: true }).click();
  await expect(grid.getByRole('button', { name: 'Romans 16', exact: true })).toBeVisible();
  await grid.getByRole('button', { name: 'Romans 8', exact: true }).click();
  await expect(grid).toBeHidden();
  await expect(log.getByRole('button', { name: 'Remove Romans 8' })).toBeVisible();
  await expect(log.getByLabel('What did you read?')).toHaveValue('');

  await log.getByRole('button', { name: '10 minutes' }).click();
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await expect(log).toBeHidden();

  // The saved entry comes with an offer of reflection questions on that passage.
  await page.locator('[aria-live="polite"]').getByRole('button', { name: 'Reflect on this' }).click();
  await expect(page).toHaveURL(/\/assistant\?/);
  const conversation = page.getByRole('list', { name: 'Conversation' });
  await expect(conversation.getByText('Reflection questions')).toBeVisible();
  await expect(conversation.getByText('You: Romans 8')).toBeVisible();
  await expect(conversation.getByText('AI-generated. Test everything against Scripture.')).toBeVisible({ timeout: 30_000 });
  await dismissMilestones(page, 8_000);

  // History offers the same for each entry that has a passage.
  await page.goto('/history');
  await dismissMilestones(page, 1_000);
  await expect(page.getByRole('link', { name: 'Reflect on Romans 8' })).toHaveAttribute('href', '/assistant?mode=questions&ref=ROM.8.1-ROM.8.39');

  // Next time: Romans 8 is a recent passage, and "continue" suggests the chapter after it.
  await page.getByRole('button', { name: 'Log time' }).first().click();
  const again = sheet(page, 'Log time');
  const recent = again.getByRole('button', { name: 'Add Romans 8, read recently' });
  const next = again.getByRole('button', { name: 'Continue where I left off: Romans 9' });
  await expect(recent).toBeVisible();
  await expect(next).toBeVisible();
  await next.click();
  await expect(again.getByRole('button', { name: 'Remove Romans 9' })).toBeVisible();
  await expect(next).toHaveCount(0);
  await again.getByRole('button', { name: 'Remove Romans 9' }).click();
  await recent.click();
  await expect(again.getByRole('button', { name: 'Remove Romans 8' })).toBeVisible();
  await expect(recent).toHaveCount(0);
  await again.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await expect(page.getByRole('link', { name: 'Reflect on Romans 8' })).toHaveCount(2);
});

test('quick log: "continue where I left off" follows the reader when nothing has been logged', async ({ page }) => {
  const user = await createUser('Resumer');
  await signIn(page, user);
  await page.goto('/read/PSA/23');
  await expect(page.getByRole('article', { name: 'Psalms chapter 23' })).toContainText('I shall not want');
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(page, 'Log time');
  await log.getByRole('button', { name: 'Continue where I left off: Psalms 23' }).click();
  await expect(log.getByRole('button', { name: 'Remove Psalms 23' })).toBeVisible();
});

test('the "Log reading" app shortcut (/log) opens the quick log over home, after sign-in when needed', async ({ page }) => {
  const user = await createUser('Shortcut');

  // Signed out: the shortcut asks for sign-in first, then carries on to the log sheet.
  await page.goto('/log');
  await expect(page).toHaveURL(/\/signin$/);
  await signIn(page, user, { goto: false });
  await expect(sheet(page, 'Log time')).toBeVisible();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();

  // Signed in: straight to the sheet.
  await sheet(page, 'Log time').getByRole('button', { name: 'Close' }).click();
  await expect(sheet(page, 'Log time')).toBeHidden();
  await page.goto('/log');
  await expect(sheet(page, 'Log time')).toBeVisible();
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.getByText('Welcome. Ready when you are.')).toBeVisible();
});
