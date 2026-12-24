import { expect, test } from '@playwright/test';
import { createGroup, createUser, expectToast, joinGroup, sheet, signedInPage, uniq } from './helpers';

test('a group talks: a question about a verse from the reader, replies, a meetup with answers, and an encouragement with a note', async ({ browser }) => {
  const alice = await createUser('Alice');
  const ben = await createUser('Ben');
  const groupName = `Talkers ${uniq()}`;
  const group = await createGroup(alice, groupName);
  await joinGroup(ben, group.code);
  const a = await signedInPage(browser, alice);
  const b = await signedInPage(browser, ben);

  // ----- a question about a verse, asked from the reader -----
  await b.page.goto('/read/JHN/3');
  await b.page.getByRole('article', { name: 'John chapter 3' }).getByRole('button', { name: /^Verse 16\. / }).click();
  await b.page.getByRole('button', { name: 'Ask my group' }).click();
  const ask = sheet(b.page, 'Ask your group');
  await expect(ask).toContainText('For God so loved the world');
  // Friends are not offered: a question goes to a group.
  await expect(ask.getByRole('button', { name: /Friends/ })).toHaveCount(0);
  await expect(ask.getByRole('button', { name: 'Ask', exact: true })).toBeDisabled();
  await ask.getByRole('textbox', { name: 'Your question' }).fill('What does “only begotten” mean here?');
  await ask.getByRole('button', { name: new RegExp(groupName) }).click();
  await ask.getByRole('button', { name: 'Ask', exact: true }).click();
  await expectToast(b.page, /Asked\./);

  // Alice is told, finds it under Discussions with the passage, and replies.
  await a.page.goto('/notifications');
  await expect(a.page.getByRole('main').getByText(`${ben.name} asked about John 3:16`)).toBeVisible();
  await a.page.goto(`/groups/${group.id}`);
  await a.page.getByRole('button', { name: 'Discussions', exact: true }).click();
  const question = a.page.getByRole('main').locator('div').filter({ hasText: 'Question for the group' }).filter({ hasText: 'only begotten' }).last();
  await expect(question).toBeVisible();
  await expect(question).toContainText('For God so loved the world');
  await question.getByRole('link', { name: 'Reply' }).click();
  await expect(a.page.getByRole('heading', { name: 'Discussion' })).toBeVisible();
  await a.page.getByRole('textbox', { name: 'Write a reply' }).fill('That he is the Father’s one and only Son.');
  await a.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(a.page.getByRole('list').getByText('That he is the Father’s one and only Son.')).toBeVisible();

  // A question asked from the group itself, with no passage. The filter shows discussions only.
  await a.page.goto(`/groups/${group.id}`);
  await a.page.getByRole('button', { name: 'Encourage', exact: true }).click();
  const share = sheet(a.page, 'Share with your group');
  await share.getByRole('textbox').fill('Keep at it this week, everyone.');
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await expectToast(a.page, 'Shared.');
  await a.page.getByRole('button', { name: 'Ask a question' }).click();
  const ask2 = sheet(a.page, 'Ask your group');
  await ask2.getByRole('textbox', { name: 'Your question' }).fill('Which Psalm do you go back to most?');
  await ask2.getByRole('button', { name: 'Ask', exact: true }).click();
  await expectToast(a.page, /Asked\./);
  await expect(a.page.getByRole('main').getByText('Keep at it this week, everyone.')).toBeVisible();
  await a.page.getByRole('button', { name: 'Discussions', exact: true }).click();
  await expect(a.page.getByRole('main').getByText('Which Psalm do you go back to most?')).toBeVisible();
  await expect(a.page.getByRole('main').getByText('What does “only begotten” mean here?')).toBeVisible();
  await expect(a.page.getByRole('main').getByText('Keep at it this week, everyone.')).toHaveCount(0);

  // ----- a meetup -----
  await a.page.getByRole('tab', { name: 'Meetups' }).click();
  await expect(a.page.getByText('Nothing planned yet')).toBeVisible();
  await a.page.getByRole('button', { name: 'Plan a meetup' }).click();
  const plan = sheet(a.page, 'Plan a meetup');
  await expect(plan.getByRole('button', { name: 'Plan it' })).toBeDisabled();
  await plan.getByLabel('What is it?').fill('Thursday Bible study');
  await plan.getByLabel('Place').fill('Alice’s kitchen');
  await plan.getByLabel('Anything else?').fill('Read John 3 beforehand.');
  // A time that has passed is refused before anything is sent.
  await plan.getByLabel('When?').fill('2020-01-01T19:00');
  await expect(plan.getByText('That time has already passed.')).toBeVisible();
  await expect(plan.getByRole('button', { name: 'Plan it' })).toBeDisabled();
  const start = new Date(Date.now() + 3 * 86400_000);
  start.setHours(19, 0, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  await plan.getByLabel('When?').fill(`${start.getFullYear()}-${p(start.getMonth() + 1)}-${p(start.getDate())}T19:00`);
  await plan.getByRole('button', { name: 'Plan it' }).click();
  await expectToast(a.page, /Meetup planned\./);
  const card = a.page.getByRole('list', { name: 'Meetups coming up' }).getByRole('listitem').filter({ hasText: 'Thursday Bible study' });
  await expect(card).toContainText('Alice’s kitchen');
  await expect(card).toContainText('at 7:00');
  await expect(card).toContainText('Read John 3 beforehand.');
  await expect(card.getByRole('button', { name: 'Going', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('1 going');

  // Ben is told, sees it at the top of the feed, and answers.
  await b.page.goto('/notifications');
  await expect(b.page.getByRole('main').getByText(`${alice.name} planned a meetup: Thursday Bible study. Can you make it?`)).toBeVisible();
  await b.page.goto(`/groups/${group.id}`);
  await b.page.getByRole('button', { name: /Thursday Bible study/ }).click();
  const bCard = b.page.getByRole('list', { name: 'Meetups coming up' }).getByRole('listitem').filter({ hasText: 'Thursday Bible study' });
  // Ben did not plan it and is not a leader: no way to change or cancel it.
  await expect(bCard.getByLabel('Options for Thursday Bible study')).toHaveCount(0);
  await bCard.getByRole('button', { name: 'Can’t make it' }).click();
  await expect(bCard).toContainText('1 going · 1 can’t');
  await bCard.getByRole('button', { name: 'Going', exact: true }).click();
  await expect(bCard).toContainText('2 going');
  await expect(card).toContainText('2 going');
  await card.getByRole('button', { name: /2 going/ }).click();
  const who = sheet(a.page, 'Thursday Bible study');
  await expect(who.getByRole('list', { name: 'Going' }).getByRole('listitem')).toContainText([alice.name, ben.name]);
  await who.getByRole('button', { name: 'Close' }).click();

  // Alice cancels it; it goes for Ben too, and he is told.
  await card.getByLabel('Options for Thursday Bible study').click();
  await card.getByRole('button', { name: 'Cancel meetup' }).click();
  await sheet(a.page, 'Cancel this meetup?').getByRole('button', { name: 'Cancel meetup' }).click();
  await expectToast(a.page, 'Meetup cancelled.');
  await expect(a.page.getByText('Nothing planned yet')).toBeVisible();
  await expect(b.page.getByText('Nothing planned yet')).toBeVisible();

  // ----- an encouragement with a few words -----
  await a.page.getByRole('tab', { name: 'Members' }).click();
  await a.page.getByRole('button', { name: 'Cheering you on' }).click();
  const nudge = sheet(a.page, `Encourage ${ben.name}`);
  await nudge.getByRole('textbox').fill('So glad you are in this group.');
  await nudge.getByRole('button', { name: 'Send', exact: true }).click();
  await expectToast(a.page, `Encouragement sent to ${ben.name}.`);
  await expect(a.page.getByText('Sent today')).toBeVisible();
  await b.page.goto('/notifications');
  await expect(b.page.getByRole('main').getByText(`${alice.name} is cheering you on`)).toBeVisible();
  await expect(b.page.getByRole('main').getByText('So glad you are in this group.')).toBeVisible();

  await a.context.close();
  await b.context.close();
});
