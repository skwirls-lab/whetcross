import { expect, test, type Page } from '@playwright/test';
import { createUser, ensureAdmin, expectToast, sheet, signIn, signedInPage, uniq } from './helpers';

/** Opens day `n` in the editor if it is collapsed, and returns its list item. */
async function openDay(page: Page, n: number) {
  const toggle = page.getByRole('button', { name: new RegExp(`^Day ${n}\\b`) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return page.getByRole('listitem').filter({ has: toggle }).last();
}

interface DayDraft {
  title: string;
  passages: string;
  paragraph: string;
  scripture: string;
  question: string;
}

/** Writes a devotional in the editor and saves it as a draft. Leaves the editor open on the saved plan. */
async function writeDevotional(page: Page, title: string, description: string, days: DayDraft[]) {
  await page.goto('/plans?tab=writing');
  await page.getByRole('button', { name: 'Write a plan or devotional' }).click();
  await expect(page.getByRole('heading', { name: 'New plan or devotional' })).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Description').fill(description);
  await page.getByLabel('Topics').fill('Peace');
  await page.getByLabel('Topics').press('Enter');
  await expect(page.getByRole('list', { name: 'Topics' })).toContainText('Peace');

  for (const [i, d] of days.entries()) {
    const n = i + 1;
    if (n > 1) await page.getByRole('button', { name: '+ Add a day' }).click();
    const day = await openDay(page, n);
    await day.getByLabel('Day title (optional)').fill(d.title);
    await day.getByLabel('Passages to read').fill(d.passages);
    await day.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(day.getByRole('list', { name: `Passages for day ${n}` }).getByRole('listitem')).not.toHaveCount(0);
    await day.getByRole('button', { name: '+ Paragraph' }).click();
    await day.getByRole('textbox', { name: 'Paragraph' }).fill(d.paragraph);
    // Scripture is chosen by reference; the words come from the app's own Bible text.
    await day.getByRole('button', { name: '+ Scripture' }).click();
    await day.getByLabel('Which passage?').fill(d.scripture);
    await day.getByRole('button', { name: 'Insert' }).click();
    await expect(day.getByRole('figure', { name: new RegExp(d.scripture.replace('-', '[-–]')) })).toBeVisible();
    await day.getByRole('button', { name: '+ Reflection question' }).click();
    await day.getByRole('textbox', { name: 'Reflection question' }).fill(d.question);
  }

  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await page.getByRole('button', { name: 'Save draft' }).first().click();
  await expectToast(page, 'Draft saved');
  await expect(page).toHaveURL(/\/plans\/[\w-]+\/edit/);
  await expect(page.getByText('All changes saved')).toBeVisible();
}

const DAYS: DayDraft[] = [
  {
    title: 'Peace that guards',
    passages: 'Philippians 4:4-9',
    paragraph: 'Paul writes from prison, and yet the letter is full of joy. He does not tell the church to pretend that nothing is wrong. He tells them where to take what is wrong: to God, in prayer, with thanksgiving. The promise is not that the trouble leaves, but that the peace of God stands guard over the heart.',
    scripture: 'Philippians 4:6-7',
    question: 'What are you carrying today that you have not yet brought to God in prayer?',
  },
  {
    title: 'Do not be anxious',
    passages: 'Matthew 6:25-34',
    paragraph: 'Jesus points to the birds and the lilies. They do not store or spin, and the Father cares for them. Worry cannot add an hour to a life, but seeking the kingdom first puts every other need in its right place. Tomorrow belongs to God as surely as today does.',
    scripture: 'Matthew 6:33',
    question: 'Where could you seek the kingdom first this week?',
  },
];

test('devotional: write two days, save a draft, submit as public, and it is published and listed under Browse', async ({ page }) => {
  const author = await createUser('Deborah');
  const title = `Peace in every circumstance ${uniq()}`;
  await signIn(page, author);
  await writeDevotional(page, title, 'Two days on the peace God gives when life is unsettled.', DAYS);

  // The draft is listed under Writing, not shared.
  await page.goto('/plans?tab=writing');
  const draft = page.getByRole('link', { name: new RegExp(title) });
  await expect(draft).toContainText('Draft');
  await expect(draft).toContainText('Not shared');
  await expect(draft).toContainText('2 days');
  await draft.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('Only you can see this.')).toBeVisible();

  // Submit to the public library. The (fake) reviewer passes it.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
  await page.getByRole('button', { name: 'Share…' }).click();
  const share = sheet(page, 'Share');
  await share.getByLabel('Public library').check();
  await share.getByRole('button', { name: 'Send for review' }).click();
  await expectToast(page, 'Sent for review. You will get a notification soon.');
  await expect(page).toHaveURL(/\/plans\/[\w-]+$/);
  await expect(page.getByText('Shared and available.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Published', { exact: true })).toBeVisible();

  // The reader's view: Scripture rendered from the app's own text.
  await expect(page.getByRole('button', { name: 'Start this plan' })).toBeVisible();
  await page.goto('/plans?tab=browse');
  await page.getByRole('searchbox', { name: 'Search the public library' }).fill(title);
  const listed = page.getByRole('link', { name: new RegExp(title) });
  await expect(listed).toBeVisible();
  await expect(listed).toContainText(`by ${author.name}`);
  await expect(listed).toContainText('Devotional');

  // Someone else can find it and read day 1.
  const reader = await createUser('Eunice');
  const other = await signedInPage(page.context().browser()!, reader);
  await other.page.goto('/plans?tab=browse');
  await other.page.getByRole('searchbox', { name: 'Search the public library' }).fill(title);
  await other.page.getByRole('link', { name: new RegExp(title) }).click();
  await other.page.getByRole('button', { name: 'Start this plan' }).click();
  await other.page.getByRole('button', { name: 'Start today' }).click();
  await expect(other.page).toHaveURL(/\/plans\/run\//);
  await expect(other.page.getByRole('heading', { name: 'Peace that guards' })).toBeVisible();
  await expect(other.page.getByText('Paul writes from prison')).toBeVisible();
  await expect(other.page.getByRole('figure', { name: /Philippians 4:6[-–]7/ })).toContainText('Be careful for nothing');
  await other.context.close();
});

test('devotional: one the reviewer flags is held, the admin approves it from the review queue, and it is published', async ({ page, browser }) => {
  const author = await createUser('Phoebe');
  const admin = await ensureAdmin();
  const title = `Rest for the weary ${uniq()}`;
  const flagged = DAYS.map((d, i) => (i === 0 ? { ...d, paragraph: `${d.paragraph} FLAGME` } : d));
  await signIn(page, author);
  await writeDevotional(page, title, 'Two days on resting in God. Held for a person to read.', flagged);

  await page.getByRole('button', { name: 'Share…' }).click();
  const share = sheet(page, 'Share');
  await share.getByLabel('Public library').check();
  await share.getByRole('button', { name: 'Send for review' }).click();
  await expectToast(page, 'Sent for review. You will get a notification soon.');
  await expect(page.getByText('Held for review', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/A person will take a look/)).toBeVisible();

  // It is not in the public library while held.
  await page.goto('/plans?tab=browse');
  await page.getByRole('searchbox', { name: 'Search the public library' }).fill(title);
  await expect(page.getByRole('heading', { name: 'Nothing matches' })).toBeVisible();

  // The admin finds it in the review queue, reads the finding, and approves.
  const a = await signedInPage(browser, admin);
  await a.page.goto('/me');
  await a.page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Admin' }).click();
  await expect(a.page.getByRole('tab', { name: /^Review/ })).toHaveAttribute('aria-selected', 'true');
  const item = a.page.getByRole('listitem').filter({ has: a.page.getByRole('heading', { name: title }) });
  await expect(item).toBeVisible();
  await expect(item).toContainText(`by ${author.name}`);
  await expect(item).toContainText('Simulated finding for tests.');
  await item.getByRole('button', { name: /Read the content/ }).click();
  await expect(item.getByText('Paul writes from prison')).toBeVisible();
  await item.getByRole('button', { name: 'Approve', exact: true }).click();
  const confirm = sheet(a.page, 'Approve and publish?');
  await confirm.getByRole('button', { name: 'Approve', exact: true }).click();
  await expectToast(a.page, 'Published to the library');
  await expect(a.page.getByRole('heading', { name: title })).toBeHidden();

  // The author sees it published, and it is now listed.
  await page.goto('/plans?tab=writing');
  await expect(page.getByRole('link', { name: new RegExp(title) })).toContainText('Published');
  await page.goto('/plans?tab=browse');
  await page.getByRole('searchbox', { name: 'Search the public library' }).fill(title);
  await expect(page.getByRole('link', { name: new RegExp(title) })).toBeVisible();
  await a.context.close();
});
