import { expect, test } from '@playwright/test';
import { createUser, expectToast, sheet, signIn } from './helpers';

test('bookmarks: a label is entered when bookmarking, shown in the library, and can be edited there and in the reader', async ({ page }) => {
  const user = await createUser('Marker');
  await signIn(page, user);
  await page.goto('/read/JHN/3');
  const chapter = page.getByRole('article', { name: 'John chapter 3' });
  await expect(chapter).toContainText('For God so loved the world');

  // Bookmark verse 16 with a label.
  await chapter.getByRole('button', { name: /^Verse 16\. / }).click();
  const tools = page.getByRole('toolbar', { name: 'Verse actions' });
  await tools.getByRole('button', { name: 'Bookmark', exact: true }).click();
  const add = sheet(page, 'Bookmark John 3:16');
  await add.getByLabel('Label').fill('Memorize this week');
  await add.getByRole('button', { name: 'Save bookmark' }).click();
  await expectToast(page, 'Bookmarked');
  await expect(add).toBeHidden();
  await expect(chapter.getByLabel('Bookmarked')).toHaveCount(1);

  // A label is optional: verse 17 is bookmarked without one.
  await chapter.getByRole('button', { name: /^Verse 17\. / }).click();
  await tools.getByRole('button', { name: 'Bookmark', exact: true }).click();
  await sheet(page, 'Bookmark John 3:17').getByRole('button', { name: 'Save bookmark' }).click();
  await expect(chapter.getByLabel('Bookmarked')).toHaveCount(2);

  // The library lists both, the label on the one that has it, and finds a bookmark by its label.
  await page.getByRole('link', { name: 'My library' }).click();
  await page.getByRole('tab', { name: 'Bookmarks' }).click();
  const items = page.getByRole('main').getByRole('listitem');
  const labelled = items.filter({ has: page.getByRole('link', { name: 'John 3:16', exact: true }) });
  const plain = items.filter({ has: page.getByRole('link', { name: 'John 3:17', exact: true }) });
  await expect(labelled.getByTestId('bookmark-label')).toHaveText(/Memorize this week/);
  await expect(plain.getByTestId('bookmark-label')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Filter' }).fill('memorize');
  await expect(labelled).toBeVisible();
  await expect(plain).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Filter' }).fill('');

  // Edit the label from the library; add one to the bookmark that had none.
  await labelled.locator('summary[aria-label="Actions"]').click();
  await labelled.getByRole('button', { name: 'Edit label' }).click();
  const edit = sheet(page, 'Bookmark label for John 3:16');
  await expect(edit.getByLabel('Label')).toHaveValue('Memorize this week');
  await edit.getByLabel('Label').fill('Learned by heart');
  await edit.getByRole('button', { name: 'Save label' }).click();
  await expectToast(page, 'Bookmark updated');
  await expect(labelled.getByTestId('bookmark-label')).toHaveText(/Learned by heart/);
  await plain.locator('summary[aria-label="Actions"]').click();
  await plain.getByRole('button', { name: 'Add a label' }).click();
  await sheet(page, 'Bookmark label for John 3:17').getByLabel('Label').fill('Not to condemn');
  await sheet(page, 'Bookmark label for John 3:17').getByLabel('Label').press('Enter');
  await expect(plain.getByTestId('bookmark-label')).toHaveText(/Not to condemn/);

  // The labels are stored with the account, not just on screen, and the reader edits the same label.
  await page.reload();
  await page.getByRole('tab', { name: 'Bookmarks' }).click();
  await expect(labelled.getByTestId('bookmark-label')).toHaveText(/Learned by heart/);
  await expect(plain.getByTestId('bookmark-label')).toHaveText(/Not to condemn/);
  await page.goto('/read/JHN/3');
  await chapter.getByRole('button', { name: /Verse 16\. / }).click();
  await tools.getByRole('button', { name: 'Bookmark label' }).click();
  const relabel = sheet(page, 'Bookmark label for John 3:16');
  await expect(relabel.getByLabel('Label')).toHaveValue('Learned by heart');
  await relabel.getByLabel('Label').fill('');
  await relabel.getByRole('button', { name: 'Save label' }).click();
  await expectToast(page, 'Bookmark updated');
  await expect(chapter.getByLabel('Bookmarked')).toHaveCount(2);
  await page.getByRole('link', { name: 'My library' }).click();
  await page.getByRole('tab', { name: 'Bookmarks' }).click();
  await expect(plain.getByTestId('bookmark-label')).toHaveText(/Not to condemn/);
  await expect(labelled).toBeVisible();
  await expect(labelled.getByTestId('bookmark-label')).toHaveCount(0);
});
