import { expect, test } from '@playwright/test';
import { createGroup, createUser, dismissMilestones, expectToast, joinGroup, sheet, signIn, signedInPage, uniq } from './helpers';

test('plans: start a built-in plan, complete today, and see one day done', async ({ page }) => {
  const user = await createUser('Planner');
  await signIn(page, user);

  await page.getByRole('navigation', { name: 'Shortcuts' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page.getByRole('heading', { name: 'No plan yet' })).toBeVisible();
  await page.getByRole('tab', { name: 'Browse' }).click();
  await page.getByRole('link', { name: /The Gospels in 30 Days/ }).click();
  await expect(page.getByRole('heading', { name: 'The Gospels in 30 Days' })).toBeVisible();
  await expect(page.getByText('Walk with Jesus through Matthew, Mark, Luke, and John in a month.')).toBeVisible();
  await page.getByRole('button', { name: 'Start this plan' }).click();
  const start = sheet(page, /Start “The Gospels in 30 Days”/);
  await expect(start.getByLabel('Today')).toBeChecked();
  await start.getByRole('button', { name: 'Start today' }).click();

  // The plan's own screen, on day 1.
  await expect(page).toHaveURL(/\/plans\/run\//);
  await expect(page.getByText('0 of 30 days done')).toBeVisible();
  await expect(page.getByText('Today is day 1')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Plan progress' })).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('link', { name: /Matthew 1/ }).first()).toBeVisible();

  // Marking the day complete goes through the log sheet, already filled in.
  await page.getByRole('button', { name: 'Mark complete' }).click();
  const log = sheet(page, 'Log time');
  await expect(log.getByLabel('Title')).toHaveValue('The Gospels in 30 Days — Day 1');
  await expect(log.getByRole('button', { name: /^Remove Matthew/ }).first()).toBeVisible();
  await log.getByRole('button', { name: '20 minutes' }).click();
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(page, 'Day 1 is done.');
  await dismissMilestones(page, 8_000);
  await expect(page.getByText('1 of 30 days done')).toBeVisible();
  await expect(page.getByText('You have completed this day.')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Plan progress' })).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByRole('button', { name: 'Mark complete' })).toBeHidden();

  // My plans and Home show the same progress.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const card = page.getByRole('link', { name: /The Gospels in 30 Days/ });
  await expect(card).toContainText('1 of 30 days done');
  await expect(card).toContainText('Done today · Day 1');
  await page.goto('/');
  await expect(page.getByRole('link', { name: /The Gospels in 30 Days/ })).toContainText('Day 1 of 30 · done');
  await page.goto('/history');
  await expect(page.getByRole('button', { name: 'Edit The Gospels in 30 Days — Day 1' })).toContainText('20 min');
});

test('plans: a leader starts a plan for the group, a member joins and finishes day 1, and they discuss it', async ({ browser }) => {
  const leader = await createUser('Lydia');
  const member = await createUser('Titus');
  const groupName = `Plan Group ${uniq()}`;
  const group = await createGroup(leader, groupName);
  await joinGroup(member, group.code);
  const a = await signedInPage(browser, leader);
  const b = await signedInPage(browser, member);
  const title = 'Psalms and Proverbs in 31 Days';

  // The leader starts a plan together from the group's Plans tab.
  await a.page.goto(`/groups/${group.id}`);
  await a.page.getByRole('tab', { name: 'Plans' }).click();
  await expect(a.page.getByRole('heading', { name: 'No plan running yet' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Start a plan together' }).first().click();
  const pick = sheet(a.page, 'Start a plan together');
  await expect(pick.getByRole('button', { name: 'Choose a plan' })).toBeDisabled();
  await pick.getByRole('button', { name: new RegExp(title) }).click();
  await pick.getByRole('button', { name: `Start “${title}”` }).click();
  await expectToast(a.page, 'The plan has started. Everyone in the group has been told.');
  await expect(a.page).toHaveURL(/\/plans\/run\//);
  await expect(a.page.getByRole('heading', { name: title })).toBeVisible();
  await expect(a.page.getByText(`With ${groupName}`)).toBeVisible();
  await expect(a.page.getByText('0 of 2 finished day 1')).toBeVisible();

  // The member sees it in the group and joins in.
  await b.page.goto(`/groups/${group.id}?tab=plans`);
  const running = b.page.getByRole('region', { name: 'Group plans' });
  await expect(running.getByRole('link', { name: title })).toBeVisible();
  await expect(running.getByText('0 of 2 finished day 1')).toBeVisible();
  await running.getByRole('button', { name: 'Join in' }).click();
  await expect(b.page).toHaveURL(/\/plans\/run\//);
  await expect(b.page.getByText('0 of 31 days done')).toBeVisible();

  // He completes day 1; the count updates for both of them.
  await b.page.getByRole('button', { name: 'Mark complete' }).click();
  const log = sheet(b.page, 'Log time');
  await log.getByRole('button', { name: '15 minutes' }).click();
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(b.page, 'Day 1 is done.');
  await dismissMilestones(b.page, 8_000);
  await expect(b.page.getByText('1 of 31 days done')).toBeVisible();
  await expect(b.page.getByText('1 of 2 finished day 1')).toBeVisible();
  await expect(a.page.getByText('1 of 2 finished day 1')).toBeVisible();

  // The day's discussion.
  await expect(b.page.getByRole('heading', { name: 'Day 1 discussion' })).toBeVisible();
  await b.page.getByRole('textbox', { name: 'Share a thought about today’s reading' }).fill('Blessed is the man: what a way to open the Psalms.');
  await b.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(b.page.getByRole('region', { name: 'Comments' }).getByRole('list').getByText('Blessed is the man: what a way to open the Psalms.')).toBeVisible();
  const discussion = a.page.getByRole('region', { name: 'Comments' });
  await expect(discussion.getByText('Blessed is the man: what a way to open the Psalms.')).toBeVisible();
  await expect(discussion.getByRole('link', { name: member.name }).first()).toBeVisible();
  await a.page.getByRole('textbox', { name: 'Share a thought about today’s reading' }).fill('And Proverbs 1 right beside it. Glad you joined.');
  await a.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(b.page.getByRole('region', { name: 'Comments' }).getByText('And Proverbs 1 right beside it. Glad you joined.')).toBeVisible();

  // The group's Plans tab shows the same count and lets the member reopen the plan.
  await b.page.goto(`/groups/${group.id}?tab=plans`);
  await expect(b.page.getByRole('region', { name: 'Group plans' }).getByText('1 of 2 finished day 1')).toBeVisible();
  await expect(b.page.getByRole('region', { name: 'Group plans' }).getByRole('button', { name: 'Open' })).toBeVisible();

  await a.context.close();
  await b.context.close();
});
