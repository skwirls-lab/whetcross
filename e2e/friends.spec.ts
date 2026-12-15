import { expect, test } from '@playwright/test';
import { createUser, expectToast, sheet, signedInPage } from './helpers';

test('friends: find by username, request, accept, and see a friends-only post on the home feed', async ({ browser }) => {
  const alice = await createUser('Abigail');
  const ben = await createUser('Barnabas');
  const a = await signedInPage(browser, alice);
  const b = await signedInPage(browser, ben);

  // People are not findable by username until they allow it.
  await a.page.goto('/friends');
  await a.page.getByRole('textbox', { name: 'Find by username' }).fill(ben.username);
  await a.page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(a.page.getByText(/No one found with that username/)).toBeVisible();

  await b.page.goto('/settings');
  await b.page.getByRole('switch', { name: /Let people find me by username/ }).click();
  await expectToast(b.page, 'Saved.');
  await expect(b.page.getByRole('switch', { name: /Let people find me by username/ })).toHaveAttribute('aria-checked', 'true');

  // Alice finds Ben and sends a request.
  await a.page.getByRole('textbox', { name: 'Find by username' }).fill(`@${ben.username}`);
  await a.page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(a.page.getByRole('link', { name: new RegExp(ben.name) })).toBeVisible();
  await a.page.getByRole('button', { name: 'Add friend' }).click();
  await expectToast(a.page, 'Request sent.');
  await expect(a.page.getByRole('heading', { name: 'Waiting for a reply' })).toBeVisible();

  // Ben accepts.
  await b.page.goto('/friends');
  await expect(b.page.getByRole('heading', { name: 'Requests' })).toBeVisible();
  await expect(b.page.getByRole('link', { name: new RegExp(alice.name) })).toBeVisible();
  await b.page.getByRole('button', { name: 'Accept' }).click();
  await expectToast(b.page, 'You are now friends.');
  await expect(b.page.getByRole('heading', { name: 'Requests' })).toBeHidden();
  const friendList = b.page.locator('section').filter({ has: b.page.getByRole('heading', { name: 'Your friends' }) });
  await expect(friendList.getByRole('link', { name: new RegExp(alice.name) })).toBeVisible();

  // Alice sees the friendship as well.
  await expect(a.page.locator('section').filter({ has: a.page.getByRole('heading', { name: 'Your friends' }) }).getByRole('link', { name: new RegExp(ben.name) })).toBeVisible();
  await expect(a.page.getByRole('heading', { name: 'Waiting for a reply' })).toBeHidden();

  // Alice shares something with friends; it shows on Ben's home feed.
  await a.page.goto('/');
  await a.page.getByRole('button', { name: 'Share something' }).click();
  const share = sheet(a.page, 'Share with your group');
  await share.getByRole('textbox', { name: 'What would you like to say?' }).fill('Started Philippians this morning. Rejoice in the Lord always.');
  await expect(share.getByRole('button', { name: 'Share', exact: true })).toBeDisabled();
  await share.getByRole('button', { name: /Friends/ }).click();
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await expectToast(a.page, 'Shared.');

  await b.page.goto('/');
  const post = b.page.getByRole('main').getByText('Started Philippians this morning. Rejoice in the Lord always.');
  await expect(post).toBeVisible();
  await expect(b.page.getByRole('main').getByRole('link', { name: alice.name }).first()).toBeVisible();

  // Ben's profile, seen by Alice, shows them as friends.
  await a.page.goto(`/u/${ben.uid}`);
  await expect(a.page.getByText(`@${ben.username} · Friend`)).toBeVisible();

  await a.context.close();
  await b.context.close();
});

test('friends: a request sent from a profile link can be accepted from the sender\'s profile', async ({ browser }) => {
  const carol = await createUser('Carol');
  const dan = await createUser('Daniel');
  const c = await signedInPage(browser, carol);
  const d = await signedInPage(browser, dan);

  // Dan gave Carol his link.
  await c.page.goto(`/u/${dan.uid}`);
  await expect(c.page.getByRole('heading', { name: dan.name })).toBeVisible();
  await c.page.getByRole('button', { name: 'Add friend' }).click();
  await expectToast(c.page, 'Request sent.');
  await expect(c.page.getByRole('button', { name: /Request sent · Cancel/ })).toBeVisible();

  await d.page.goto(`/u/${carol.uid}`);
  await d.page.getByRole('button', { name: 'Accept friend request' }).click();
  await expectToast(d.page, 'You are now friends.');
  await expect(d.page.getByText(`@${carol.username} · Friend`)).toBeVisible();
  await expect(c.page.getByText(`@${dan.username} · Friend`)).toBeVisible();
  await c.page.goto('/me');
  await expect(c.page.getByRole('link', { name: '1 friend' })).toBeVisible();

  await c.context.close();
  await d.context.close();
});
