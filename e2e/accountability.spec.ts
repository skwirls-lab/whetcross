import { expect, test } from '@playwright/test';
import { createGroup, createUser, dismissMilestones, expectToast, joinGroup, sheet, signedInPage, uniq } from './helpers';

test('open accountability: the owner turns it on, members see each other\'s daily reading, and turning it off takes it away', async ({ browser }) => {
  const alice = await createUser('Alice');
  const ben = await createUser('Ben');
  const carl = await createUser('Carl');
  const groupName = `Accountability Pair ${uniq()}`;
  const group = await createGroup(alice, groupName);
  await joinGroup(ben, group.code);
  const a = await signedInPage(browser, alice);
  const b = await signedInPage(browser, ben);
  const notice = 'Open accountability is on. Members can see each other’s daily reading.';

  // Off: the group looks as it always has. No banner, no Accountability section, only a count.
  await b.page.goto(`/groups/${group.id}?tab=progress`);
  await expect(b.page.getByText('0 of 2', { exact: true })).toBeVisible();
  await expect(b.page.getByRole('region', { name: 'Accountability' })).toHaveCount(0);
  await expect(b.page.getByText(notice)).toHaveCount(0);
  // A member sees the setting but cannot change it.
  await b.page.getByRole('tab', { name: 'Settings' }).click();
  await expect(b.page.getByText('Open accountability is off')).toBeVisible();
  await expect(b.page.getByText(/Only the group owner can change this\./)).toBeVisible();
  await expect(b.page.getByRole('switch', { name: /^Open accountability/ })).toHaveCount(0);

  // The owner turns it on, after a confirm step that says what it means.
  await a.page.goto(`/groups/${group.id}?tab=settings`);
  const toggle = a.page.getByRole('switch', { name: /^Open accountability/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  const confirm = sheet(a.page, 'Turn on open accountability?');
  await expect(confirm).toContainText('whether they read, how long, and how many chapters');
  await expect(confirm).toContainText('Nothing from before today is shown.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await sheet(a.page, 'Turn on open accountability?').getByRole('button', { name: 'Turn on' }).click();
  await expectToast(a.page, /Open accountability is on\./);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(a.page.getByRole('note').filter({ hasText: notice })).toBeVisible();

  // Ben is told: the banner on the group, the setting, and a notification.
  await expect(b.page.getByRole('note').filter({ hasText: notice })).toBeVisible();
  await expect(b.page.getByText('Open accountability is on', { exact: true })).toBeVisible();
  await b.page.goto('/notifications');
  await expect(b.page.getByRole('main').getByText(`${groupName}: open accountability is on`)).toBeVisible();

  // Someone invited now is told before joining.
  const c = await signedInPage(browser, carl);
  await c.page.goto(`/join/${group.code}`);
  await expect(c.page.getByRole('heading', { name: groupName })).toBeVisible();
  await expect(c.page.getByRole('note')).toContainText('This group uses open accountability.');
  await expect(c.page.getByRole('note')).toContainText('Members of this group can see each other’s daily reading: whether you read, how long, and how many chapters.');
  await expect(c.page.getByRole('button', { name: `Join ${groupName}` })).toBeVisible();
  await c.context.close();

  // Ben logs a private reading: shared with nobody.
  await b.page.goto(`/groups/${group.id}`);
  await b.page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(b.page, 'Log time');
  await log.getByLabel('What did you read?').fill('Romans 8');
  await log.getByRole('button', { name: 'Add', exact: true }).click();
  await log.getByRole('button', { name: '15 minutes' }).click();
  await expect(log.getByText(new RegExp(`${groupName} has open accountability`))).toBeVisible();
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(b.page, 'Logged. Well done.');
  await dismissMilestones(b.page, 8_000);

  // Alice sees that Ben read today, for how long, and how many chapters. Nothing was posted to the feed.
  await a.page.getByRole('tab', { name: 'Progress' }).click();
  const section = a.page.getByRole('region', { name: 'Accountability' });
  await expect(section).toBeVisible();
  const benRow = section.getByRole('listitem').filter({ has: a.page.getByRole('button', { name: new RegExp(ben.name) }) });
  await expect(benRow.getByRole('button', { name: new RegExp(ben.name) })).toContainText('Read today · 15 min · 1 chapter', { timeout: 20_000 });
  await expect(benRow.getByRole('listitem', { name: /: read$/ })).toHaveCount(1);
  await expect(benRow.getByRole('listitem', { name: /: not shown$/ })).toHaveCount(6);
  const aliceRow = section.getByRole('listitem').filter({ has: a.page.getByRole('button', { name: new RegExp(alice.name) }) });
  await expect(aliceRow.getByRole('button', { name: new RegExp(alice.name) })).toContainText('Nothing logged today yet');
  await expect(aliceRow.getByRole('listitem', { name: /: nothing logged$/ })).toHaveCount(1);
  await expect(section).not.toContainText('Romans');
  await expect(a.page.getByText('1 of 2', { exact: true })).toBeVisible();

  // Tapping Ben shows his days: date, minutes, chapters.
  await benRow.getByRole('button', { name: new RegExp(ben.name) }).click();
  const days = sheet(a.page, `${ben.name}: daily reading`);
  await expect(days.getByRole('columnheader', { name: 'Minutes' })).toBeVisible();
  const todayRow = days.getByRole('row').filter({ hasText: '(today)' });
  await expect(todayRow.getByRole('cell').nth(0)).toHaveText('15');
  await expect(todayRow.getByRole('cell').nth(1)).toHaveText('1');
  await days.getByRole('button', { name: 'Close' }).click();
  await a.page.getByRole('tab', { name: 'Feed' }).click();
  await expect(a.page.getByRole('main').getByText('Romans 8')).toHaveCount(0);

  // Ben sees the same section, himself included.
  await b.page.goto(`/groups/${group.id}?tab=progress`);
  const mine = b.page.getByRole('region', { name: 'Accountability' });
  await expect(mine.getByRole('button', { name: new RegExp(ben.name) })).toContainText('Read today · 15 min · 1 chapter');
  await expect(mine.getByRole('button', { name: new RegExp(alice.name) })).toContainText('Nothing logged today yet');

  // The owner turns it off: the section and the banner go, for both, and the count remains.
  await a.page.getByRole('tab', { name: 'Settings' }).click();
  await a.page.getByRole('switch', { name: /^Open accountability/ }).click();
  await expectToast(a.page, /Open accountability is off\./);
  await expect(a.page.getByRole('switch', { name: /^Open accountability/ })).toHaveAttribute('aria-checked', 'false');
  await expect(a.page.getByText(notice)).toHaveCount(0);
  await a.page.getByRole('tab', { name: 'Progress' }).click();
  await expect(a.page.getByText('1 of 2', { exact: true })).toBeVisible();
  await expect(a.page.getByRole('region', { name: 'Accountability' })).toHaveCount(0);
  await expect(b.page.getByRole('region', { name: 'Accountability' })).toHaveCount(0);
  await expect(b.page.getByText(notice)).toHaveCount(0);
  await expect(b.page.getByText('1 of 2', { exact: true })).toBeVisible();

  await a.context.close();
  await b.context.close();
});

test('a group can be started with open accountability on', async ({ browser }) => {
  const owner = await createUser('Priya');
  const groupName = `Started Open ${uniq()}`;
  const { context, page } = await signedInPage(browser, owner);
  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const create = sheet(page, 'Start a group');
  await create.getByLabel('Name').fill(groupName);
  const toggle = create.getByRole('switch', { name: /^Open accountability/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await create.getByRole('button', { name: 'Create group' }).click();
  await expectToast(page, /Group created/);
  await expect(page).toHaveURL(/\/groups\/[\w-]+\?tab=settings/);
  await expect(page.getByRole('note').filter({ hasText: 'Open accountability is on.' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /^Open accountability/ })).toHaveAttribute('aria-checked', 'true');
  await context.close();
});
