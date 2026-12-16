import { expect, test } from '@playwright/test';
import { createUser, dismissMilestones, expectToast, sheet, signIn } from './helpers';

test('reading in the app long enough offers to log it; the entry shows in History and starts a streak', async ({ page }) => {
  const user = await createUser('Reader');
  // The tracker counts wall-clock time, so the test drives the clock instead of waiting.
  await page.clock.install();
  await signIn(page, user);
  await expect(page.getByText('Welcome. Ready when you are.')).toBeVisible();

  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Read', exact: true }).click();
  await page.getByRole('button', { name: /Choose a book and chapter/ }).click();
  const picker = sheet(page, 'Go to');
  await picker.getByRole('textbox', { name: 'Book or reference' }).fill('Psalm 23');
  await picker.getByRole('textbox', { name: 'Book or reference' }).press('Enter');
  const chapter = page.getByRole('article', { name: 'Psalms chapter 23' });
  await expect(chapter).toContainText('I shall not want');
  await expect(page.getByTestId('tracker-chip')).toContainText('Tracking');

  // Read for a minute and a half, scrolling like a reader would.
  await page.clock.fastForward(50_000);
  await page.mouse.wheel(0, 600);
  await page.clock.fastForward(45_000);
  await expect(page.getByTestId('tracker-chip')).toContainText(/Tracking · 1:[0-9]{2}/);

  // Leaving the reader brings up the prompt, already filled in.
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Home', exact: true }).click();
  const prompt = sheet(page, 'Log this reading?');
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('button', { name: 'Remove Psalms 23' })).toBeVisible();
  await expect(prompt.getByLabel('How long?')).toHaveValue('2');
  await prompt.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await expect(prompt).toBeHidden();
  await dismissMilestones(page, 8_000);

  // Home and Me show the day as counted.
  await expect(page.getByText('You have been in the Word today.')).toBeVisible();
  // A second milestone can arrive a moment after the first on a slow machine.
  await dismissMilestones(page, 1_500);
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Me', exact: true }).click();
  await dismissMilestones(page);
  const streak = page.locator('div').filter({ has: page.getByText('Current streak', { exact: true }) }).last();
  await expect(streak).toHaveText(/Current streak\s*1\s*day$/);
  await page.getByRole('button', { name: /Old Testament/ }).click();
  await expect(page.getByRole('button', { name: 'Psalms: 1 of 150 chapters read' })).toBeVisible({ timeout: 20_000 });

  // History lists it as logged from the reader.
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'History' }).click();
  const entry = page.getByRole('button', { name: 'Edit Bible reading' });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('Psalms 23');
  await expect(entry).toContainText('logged from the reader');
  await expect(entry).toContainText('2 min');
});

test('a reading that is too short is not offered for logging', async ({ page }) => {
  const user = await createUser('Skimmer');
  await page.clock.install();
  await signIn(page, user);
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Read', exact: true }).click();
  await expect(page.getByTestId('tracker-chip')).toContainText('Tracking');
  await page.clock.fastForward(20_000);
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByText('Welcome. Ready when you are.')).toBeVisible();
  await expect(sheet(page, 'Log this reading?')).toBeHidden();
});

test('quick log: a paper-Bible entry is logged, edited, and deleted', async ({ page }) => {
  const user = await createUser('Logger');
  await signIn(page, user);

  await page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(page, 'Log time');
  await log.getByLabel('What did you read?').fill('Romans 8');
  await log.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(log.getByRole('button', { name: 'Remove Romans 8' })).toBeVisible();
  await log.getByRole('button', { name: '15 minutes' }).click();
  await expect(log.getByLabel('How long?')).toHaveValue('15');
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await dismissMilestones(page, 8_000);

  await page.goto('/history');
  await dismissMilestones(page, 1_000);
  const entry = page.getByRole('button', { name: /^Edit / });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('Bible reading');
  await expect(entry).toContainText('Romans 8');
  await expect(entry).toContainText('15 min');
  await expect(entry).toContainText('Private');

  // Edit: longer, with another passage, a title and a takeaway.
  await entry.click();
  const edit = sheet(page, 'Edit entry');
  await expect(edit.getByLabel('How long?')).toHaveValue('15');
  await expect(edit.getByRole('button', { name: 'Remove Romans 8' })).toBeVisible();
  await edit.getByLabel('How long?').fill('25');
  await edit.getByLabel('What did you read?').fill('Ps 23');
  await edit.getByLabel('What did you read?').press('Enter');
  await expect(edit.getByRole('button', { name: 'Remove Psalms 23' })).toBeVisible();
  await edit.getByLabel('Title').fill('Morning reading');
  await edit.getByLabel('Takeaway').fill('Nothing can separate us.');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(page, 'Saved.');
  const edited = page.getByRole('button', { name: 'Edit Morning reading' });
  await expect(edited).toContainText('25 min');
  await expect(edited).toContainText('Psalms 23');
  await expect(edited).toContainText('Romans 8');
  await expect(edited).toContainText('Nothing can separate us.');

  // The totals follow the edit.
  await page.goto('/me');
  await expect(page.locator('div').filter({ has: page.getByText('Time', { exact: true }) }).last()).toContainText('25 min', { timeout: 20_000 });

  // Delete.
  await page.goto('/history');
  await page.getByRole('button', { name: 'Edit Morning reading' }).click();
  await sheet(page, 'Edit entry').getByRole('button', { name: 'Delete this entry' }).click();
  await sheet(page, 'Edit entry').getByRole('button', { name: 'Delete', exact: true }).click();
  await expectToast(page, 'Entry deleted.');
  await expect(page.getByRole('heading', { name: 'Nothing logged yet' })).toBeVisible();
  await page.goto('/me');
  await expect(page.locator('div').filter({ has: page.getByText('Entries', { exact: true }) }).last()).toContainText('0', { timeout: 20_000 });
});
