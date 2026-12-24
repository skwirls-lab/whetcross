import { expect, test } from '@playwright/test';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb, api, createGroup, createUser, dismissMilestones, expectToast, joinGroup, sheet, signedInPage, uniq } from './helpers';

test('Home opens on who has been in the Word: start with a partner, invite them, see them read, be told, and encourage them', async ({ browser }) => {
  const ruth = await createUser('Ruth');
  const sam = await createUser('Sam');
  const name = `Ruth and Sam ${uniq()}`;
  const a = await signedInPage(browser, ruth);

  // With nobody yet, Home offers to start with one person: a group already set up for two.
  const alone = a.page.getByRole('region', { name: 'Your people today' });
  await alone.getByRole('link', { name: 'Invite a partner' }).click();
  const create = sheet(a.page, 'Start with a partner');
  await expect(create.getByRole('switch', { name: /^Open accountability/ })).toHaveAttribute('aria-checked', 'true');
  await create.getByLabel('Name').fill(name);
  await create.getByRole('button', { name: 'Create and get the link' }).click();
  await expect(a.page).toHaveURL(/\/groups\/[\w-]+\?tab=settings/);
  const gid = /groups\/([\w-]+)/.exec(a.page.url())![1]!;
  const link = await a.page.getByRole('textbox', { name: 'Invite link' }).inputValue();
  // The invitation can also be sent from the top of the group. (No share sheet in this browser: it copies.)
  await a.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await a.page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expectToast(a.page, 'Link copied.');
  expect(await a.page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await a.page.goto('/');
  const people = a.page.getByRole('region', { name: 'Your people today' });
  await expect(people).toContainText('Only you so far');
  await expect(people.getByRole('button', { name: 'Send the invite' })).toBeVisible();

  // Sam joins: there, with nothing logged yet.
  await api(sam, 'joinByInvite', { code: link.split('/').pop()!, toldOpenAccountability: true });
  const samToday = people.getByRole('button', { name: new RegExp(`^${sam.name}: Nothing logged yet today`) });
  await expect(samToday).toBeVisible();

  // Sam reads and shares it with the group. Ruth's Home changes by itself, and she is told what he read.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  await adminDb.collection('sessions').add({ uid: sam.uid, type: 'bible', source: 'physical', passages: ['PSA.23.1-PSA.23.6'], chapters: ['PSA.23'], durationSec: 720, startedAt: null, endedAt: null, localDate: today, title: '', takeaway: '', groupIds: [gid], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, planRef: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  const read = people.getByRole('button', { name: `${sam.name}: Read today, 12 min, 1 chapter. Encourage` });
  await expect(read).toBeVisible();
  await expect(people).toContainText('Read today · 12 min');

  // One tap from there to a word of encouragement, which can go once a day.
  await read.click();
  const nudge = sheet(a.page, `Encourage ${sam.name}`);
  await expect(nudge).toContainText('Read today · 12 min · 1 chapter.');
  await nudge.getByRole('textbox').fill('Glad you were in it today.');
  await nudge.getByRole('button', { name: 'Send', exact: true }).click();
  await expectToast(a.page, `Encouragement sent to ${sam.name}.`);
  await expect(read).toBeDisabled();
  await expect(read).toHaveText('Sent');

  await a.page.goto('/notifications');
  await expect(a.page.getByRole('main').getByText(`${sam.name} read Ps 23`)).toBeVisible();
  // It can be turned off.
  await a.page.goto('/settings');
  await expect(a.page.getByRole('switch', { name: /^My accountability partners/ })).toHaveAttribute('aria-checked', 'true');
  await a.context.close();
});

test('a group without open accountability shows only how many have read, never who', async ({ browser }) => {
  const lea = await createUser('Lea');
  const mo = await createUser('Mo');
  const name = `Quiet Group ${uniq()}`;
  const group = await createGroup(lea, name);
  await joinGroup(mo, group.code);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  await adminDb.collection('sessions').add({ uid: mo.uid, type: 'bible', source: 'physical', passages: ['PSA.23.1-PSA.23.6'], chapters: ['PSA.23'], durationSec: 720, startedAt: null, endedAt: null, localDate: today, title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, planRef: null, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  const a = await signedInPage(browser, lea);
  await dismissMilestones(a.page);
  const people = a.page.getByRole('region', { name: 'Your people today' });
  await expect(people.getByRole('link', { name: new RegExp(name) })).toContainText('1 of 2 read today');
  await expect(people).not.toContainText(mo.name.split(' ')[0]!);
  await expect(people.getByRole('button')).toHaveCount(0);
  await a.context.close();
});
