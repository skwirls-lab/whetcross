import { expect, test, type Page } from '@playwright/test';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, createGroup, createUser, dismissMilestones, expectToast, sheet, signIn, uniq, waitFor, PASSWORD, api } from './helpers';

/** Nothing a person read, wrote, or was promised may be lost or changed behind their back. */

const HOUR = 3600_000;
const main = (page: Page) => page.getByRole('navigation', { name: 'Main' }).first();

/** Reads one chapter for a minute and a half on a driven clock, scrolling to its end. */
async function read(page: Page, path: string, article: string) {
  await page.goto(path);
  await expect(page.getByRole('article', { name: article }).getByRole('button', { name: /^Verse 1\. / })).toBeVisible();
  await expect(page.getByTestId('tracker-chip')).toContainText('Tracking');
  await page.clock.runFor(50_000);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.clock.runFor(45_000);
}

test('closing "Log this reading?" keeps the reading; it waits on Home, survives a reload, and can be logged or discarded', async ({ page }) => {
  const user = await createUser('Keeper');
  await page.clock.install();
  await signIn(page, user);
  await read(page, '/read/PSA/23', 'Psalms chapter 23');
  await main(page).getByRole('link', { name: 'Home', exact: true }).click();
  await sheet(page, 'Log this reading?').getByRole('button', { name: 'Close' }).click();
  await expectToast(page, 'Kept for later. You can log it from Home.');
  const waiting = page.getByRole('region', { name: 'Readings to log' });
  await expect(waiting).toContainText('2 min in Psalms 23');

  // Still there after a reload, and not asked about again.
  await page.reload();
  await expect(waiting).toContainText('2 min in Psalms 23');
  await expect(sheet(page, 'Log this reading?')).toBeHidden();

  // A second reading does not replace the first.
  await page.clock.runFor(10 * 60_000);
  await read(page, '/read/PSA/1', 'Psalms chapter 1');
  await main(page).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(sheet(page, 'Log this reading?')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(waiting.getByRole('listitem')).toHaveCount(2);

  // Discard has a way back; then one is discarded and the other logged.
  await waiting.getByRole('button', { name: 'Discard 2 min in Psalms 1', exact: true }).click();
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(waiting.getByRole('listitem')).toHaveCount(2);
  await waiting.getByRole('button', { name: 'Discard 2 min in Psalms 1', exact: true }).click();
  await waiting.getByRole('button', { name: 'Log 2 min in Psalms 23' }).click();
  const prompt = sheet(page, 'Log this reading?');
  await expect(prompt.getByRole('button', { name: 'Remove Psalms 23' })).toBeVisible();
  await prompt.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Logged. Well done.');
  await expect(waiting).toHaveCount(0);
  const saved = await waitFor(async () => {
    const s = await adminDb.collection('sessions').where('uid', '==', user.uid).get();
    return s.size ? s.docs.map((d) => d.data()) : null;
  });
  expect(saved.map((s) => s.passages)).toEqual([['PSA.23.1-PSA.23.6']]);
});

test('an evening reading is still offered the next evening, dated the day it was read', async ({ page }) => {
  const user = await createUser('Evening');
  const evening = new Date();
  evening.setUTCDate(evening.getUTCDate() - 1);
  evening.setUTCHours(27, 0, 0, 0); // 9 or 10 pm in the test's time zone
  await page.clock.install({ time: evening });
  await signIn(page, user);
  await read(page, '/read/PSA/23', 'Psalms chapter 23');
  // The phone is locked with the reader open, and picked up again almost a day later.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.setSystemTime(new Date(evening.getTime() + 21 * HOUR));
  await page.goto('/');
  const prompt = sheet(page, 'Log this reading?');
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('button', { name: 'Remove Psalms 23' })).toBeVisible();
  await expect(prompt.getByLabel('When?').locator('option:checked')).toHaveText('Yesterday');
});

test('a chapter that was opened but never scrolled does not count as read', async ({ page }) => {
  const user = await createUser('Glancer');
  await page.clock.install();
  await signIn(page, user);
  // The way everyone enters: the reader opens while the text is still loading.
  await page.route('**/bible/**', async (r) => {
    await new Promise((x) => setTimeout(x, 300));
    await r.continue();
  });
  await page.goto('/read/GEN/1');
  await expect(page.getByRole('article', { name: 'Genesis chapter 1' }).getByRole('button', { name: /^Verse 1\. / })).toBeVisible();
  for (let i = 0; i < 9; i++) {
    await page.clock.runFor(10_000);
    await page.mouse.click(5, 300);
  }
  await main(page).getByRole('link', { name: 'Home', exact: true }).click();
  const prompt = sheet(page, 'Log this reading?');
  // The time counts; the chapter does not.
  await expect(prompt.getByLabel('How long?')).toHaveValue('2');
  await expect(prompt.getByRole('button', { name: /^Remove / })).toHaveCount(0);
});

test('editing an entry while its private note cannot be loaded leaves the note, and everything the form does not show, as it was', async ({ page, context }) => {
  const user = await createUser('Noter');
  const ref = adminDb.collection('sessions').doc();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const stamp = new Date(Date.now() - HOUR);
  await ref.set({ uid: user.uid, type: 'bible', source: 'in_app', passages: ['PSA.23.1-PSA.23.6'], chapters: ['PSA.23'], durationSec: 754, startedAt: stamp, endedAt: stamp, localDate: today, title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: true, planRef: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  const note = ref.collection('private').doc('note');
  await note.set({ uid: user.uid, text: 'Only for me.', updatedAt: FieldValue.serverTimestamp() });
  await signIn(page, user);
  await dismissMilestones(page, 5_000);
  await page.goto('/history');
  const entry = page.getByRole('button', { name: 'Edit Bible reading' });
  await expect(entry).toContainText('Psalms 23');

  await context.setOffline(true);
  await entry.click();
  const edit = sheet(page, 'Edit entry');
  await expect(edit.getByText(/Your note could not be loaded just now/)).toBeVisible({ timeout: 30_000 });
  await expect(edit.getByLabel('Private note')).toBeDisabled();
  await edit.getByLabel('Takeaway').fill('He restores my soul.');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await context.setOffline(false);
  await waitFor(async () => (await ref.get()).data()?.takeaway === 'He restores my soul.');
  expect((await note.get()).data()?.text).toBe('Only for me.');
  const after = (await ref.get()).data()!;
  // Twelve and a half minutes stay twelve and a half; when and how it was read stay known.
  expect(after).toMatchObject({ durationSec: 754, auto: true });
  expect(after.startedAt.toMillis()).toBe(stamp.getTime());

  // Online, the note loads, and clearing it on purpose still removes it.
  await page.reload();
  await entry.click();
  await expect(edit.getByLabel('Private note')).toHaveValue('Only for me.');
  await edit.getByLabel('Private note').fill('');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await waitFor(async () => !(await note.get()).exists);
});

test('a highlight can change colour, a link to a verse of the open chapter goes there, and an offline post says why it failed', async ({ page, context }) => {
  const user = await createUser('Marker');
  const group = await createGroup(user, `Markers ${uniq()}`);
  await signIn(page, user);
  await page.goto('/read/JHN/3');
  const chapter = page.getByRole('article', { name: 'John chapter 3' });
  const tools = page.getByRole('toolbar', { name: 'Verse actions' });
  const colour = async () => (await adminDb.doc(`users/${user.uid}/annotations/h_JHN.3.16`).get()).data()?.color;
  for (const c of ['yellow', 'blue']) {
    await chapter.getByRole('button', { name: /^Verse 16\. / }).click();
    await tools.getByRole('button', { name: `Highlight ${c}` }).click();
    await waitFor(async () => (await colour()) === c);
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: /Choose a book and chapter/ }).click();
  const box = sheet(page, 'Go to').getByRole('textbox', { name: 'Book or reference' });
  await box.fill('John 3:36');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/read\/JHN\/3\?v=36/);
  await expect(chapter.getByRole('button', { name: /^Verse 36\. / })).toBeInViewport();

  await page.goto(`/groups/${group.id}`);
  await page.getByRole('button', { name: 'Encourage', exact: true }).click();
  const share = sheet(page, 'Share with your group');
  await share.getByRole('textbox').fill('Keep going.');
  await context.setOffline(true);
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await expectToast(page, 'You appear to be offline. Try again when you have a connection.');
  // What was typed is still there.
  await expect(share.getByRole('textbox')).toHaveValue('Keep going.');
});

test('someone new who was invited to an open accountability group reads what members see before joining', async ({ page }) => {
  const owner = await createUser('Owner');
  const name = `Open Pair ${uniq()}`;
  const group = await api<{ id: string; inviteCode: string }>(owner, 'createGroup', { name, description: '', emoji: '🤝', color: 'sky', timeZone: 'America/Chicago', openAccountability: true });
  const id = uniq();
  const members = async () => (await adminDb.collection(`groups/${group.id}/members`).get()).size;

  await page.goto(`/join/${group.inviteCode}`);
  await expect(page.getByRole('note')).toContainText('This group uses open accountability.');
  await page.getByRole('link', { name: 'Create an account to join' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Email').fill(`invited.${id}@example.com`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.getByLabel('I am 13 years old or older.').check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Name', { exact: true }).fill(`Nia New ${id}`);
  await page.getByLabel('Username').fill(`nia_${id}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
  // Signing up joined nothing yet.
  expect(await members()).toBe(1);
  await page.getByRole('button', { name: 'Open my invitation' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Members of this group can see each other’s daily reading: whether you read, how long, and how many chapters.');
  expect(await members()).toBe(1);
  await page.getByRole('button', { name: `Join ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${group.id}`));
  expect(await members()).toBe(2);
});
