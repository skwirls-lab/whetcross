import { expect, test } from '@playwright/test';
import { createGroup, createUser, dismissMilestones, expectToast, joinGroup, sheet, signedInPage, uniq } from './helpers';

test('prayer: a group request, "I prayed", the count, answered, the personal list, and the prayer timer', async ({ browser }) => {
  const asker = await createUser('Hannah');
  const friend = await createUser('Silas');
  const groupName = `Prayer Group ${uniq()}`;
  const group = await createGroup(asker, groupName);
  await joinGroup(friend, group.code);
  const a = await signedInPage(browser, asker);
  const b = await signedInPage(browser, friend);
  const text = 'Please pray for my father, who has surgery on Thursday.';

  // Hannah asks her group for prayer.
  await a.page.goto(`/groups/${group.id}`);
  await a.page.getByRole('tab', { name: 'Prayer' }).click();
  await expect(a.page.getByRole('heading', { name: 'No prayer requests yet' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Ask for prayer' }).first().click();
  const ask = sheet(a.page, 'Ask for prayer');
  await ask.getByRole('textbox', { name: 'What can people pray for?' }).fill(text);
  await expect(ask.getByRole('group', { name: 'Share with' }).getByRole('button', { name: new RegExp(groupName) })).toHaveAttribute('aria-pressed', 'true');
  await ask.getByRole('button', { name: 'Share request' }).click();
  await expectToast(a.page, 'Your request is shared.');
  await expect(a.page.getByRole('main').getByText(text)).toBeVisible();
  await expect(a.page.getByText('· Your request')).toBeVisible();

  // Silas sees it on his Prayer screen and taps "I prayed".
  await b.page.goto('/prayer');
  await expect(b.page.getByRole('main').getByText(text)).toBeVisible();
  await expect(b.page.getByRole('main').getByRole('link', { name: asker.name }).first()).toBeVisible();
  await b.page.getByRole('button', { name: 'I prayed' }).click();
  await expectToast(b.page, 'Thank you for praying.');
  await expect(b.page.getByRole('button', { name: 'Prayed today' })).toBeDisabled();
  await expect(b.page.getByText('Prayed for once')).toBeVisible();

  // Hannah sees the count and who prayed.
  await expect(a.page.getByText('Prayed for once')).toBeVisible();
  await a.page.getByRole('main').getByText(text).click();
  await expect(a.page).toHaveURL(/\/prayer\/[\w-]+/);
  await expect(a.page.getByRole('region', { name: 'Who prayed' })).toContainText(friend.name);
  await expect(a.page.getByText(`Shared with ${groupName}.`)).toBeVisible();

  // She marks it answered.
  await a.page.getByRole('button', { name: 'Mark answered' }).click();
  const answered = sheet(a.page, 'Mark as answered');
  await answered.getByRole('textbox', { name: /How was it answered/ }).fill('The surgery went well. Thank you all.');
  await answered.getByRole('button', { name: 'Mark answered' }).click();
  await expectToast(a.page, 'Praise God. Marked as answered.');
  await expect(a.page.getByText('🙌 Answered')).toBeVisible();
  await expect(a.page.getByText('How it was answered')).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Mark answered' })).toBeHidden();

  // Silas sees the answer under Answered and in the group feed's celebration.
  await b.page.getByRole('button', { name: 'Answered', exact: true }).click();
  await expect(b.page.getByRole('main').getByText(text)).toBeVisible();
  await expect(b.page.getByRole('main').getByText('The surgery went well. Thank you all.')).toBeVisible();

  // Silas keeps it on his personal list, next to something of his own.
  await b.page.getByRole('main').getByText(text).click();
  await b.page.getByRole('button', { name: 'Add to my list' }).click();
  await b.page.getByRole('link', { name: 'On your prayer list' }).click();
  await expect(b.page).toHaveURL(/\/prayer\?tab=list/);
  await expect(b.page.getByRole('tab', { name: 'My list' })).toHaveAttribute('aria-selected', 'true');
  await expect(b.page.getByRole('link', { name: 'Open the request' })).toBeVisible();
  await b.page.getByRole('textbox', { name: 'Something to pray about' }).fill('Wisdom for the new job');
  await b.page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(b.page.getByRole('main').getByRole('list').getByText('Wisdom for the new job')).toBeVisible();
  await b.page.getByRole('checkbox', { name: 'Mark as done: Wisdom for the new job' }).click();
  await expect(b.page.getByRole('checkbox', { name: 'Mark as done: Wisdom for the new job' })).toHaveCount(0);
  await b.page.reload();
  await b.page.getByText('Done (1)').click();
  await expect(b.page.getByRole('checkbox', { name: 'Mark as not done: Wisdom for the new job' })).toBeChecked();

  // The prayer timer starts, counts, pauses, and is saved as a prayer session.
  await b.page.clock.install();
  await b.page.getByRole('tab', { name: 'Prayer time' }).click();
  const timer = b.page.getByRole('timer');
  await expect(timer).toHaveText('00:00');
  await b.page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(b.page.getByText('Praying…')).toBeVisible();
  await b.page.clock.runFor(125_000);
  await expect(timer).toHaveText(/02:0[5-9]/);
  await b.page.getByRole('button', { name: 'Pause' }).click();
  await expect(b.page.getByText('Paused')).toBeVisible();
  const shown = await timer.innerText();
  await b.page.clock.runFor(30_000);
  await expect(timer).toHaveText(shown);
  await b.page.getByRole('button', { name: 'Finish' }).click();
  const log = sheet(b.page, 'Log time');
  // Closing the sheet by accident keeps the time that was prayed.
  await log.getByRole('button', { name: 'Close' }).click();
  await expect(b.page.getByText('Paused')).toBeVisible();
  await expect(timer).toHaveText(shown);
  await b.page.getByRole('button', { name: 'Finish' }).click();
  await expect(log.getByRole('group', { name: 'What was it?' }).getByRole('button', { name: 'Prayer' })).toHaveAttribute('aria-pressed', 'true');
  await expect(log.getByLabel('How long?')).toHaveValue('2');
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(b.page, /Logged/);
  await expect(timer).toHaveText('00:00');
  await dismissMilestones(b.page, 5_000);
  await b.page.goto('/history');
  await dismissMilestones(b.page, 1_000);
  const entry = b.page.getByRole('button', { name: 'Edit Prayer' });
  await expect(entry).toContainText('2 min');

  await a.context.close();
  await b.context.close();
});
