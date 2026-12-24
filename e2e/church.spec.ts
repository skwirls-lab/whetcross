import { expect, test } from '@playwright/test';
import { createGroup, createUser, expectToast, joinGroup, sheet, signedInPage, uniq } from './helpers';

test('church: created by its admin, a group asks to be linked and is approved, and an announcement reaches a member', async ({ browser }) => {
  const pastor = await createUser('Pastor');
  const leader = await createUser('Priscilla');
  const member = await createUser('Aquila');
  const id = uniq();
  const churchName = `Grace Chapel ${id}`;
  const groupName = `Young Adults ${id}`;
  const group = await createGroup(leader, groupName);
  await joinGroup(member, group.code);
  const p = await signedInPage(browser, pastor);
  const l = await signedInPage(browser, leader);
  const m = await signedInPage(browser, member);

  // The pastor creates the church and becomes its admin.
  await p.page.goto('/groups');
  await p.page.getByRole('link', { name: /My churches/ }).click();
  await expect(p.page.getByRole('heading', { name: 'Gather your church' })).toBeVisible();
  await p.page.getByRole('button', { name: 'New church' }).click();
  const create = sheet(p.page, 'Add your church');
  await create.getByLabel('Name').fill(churchName);
  await create.getByLabel('City or region (optional)').fill('Springfield');
  await create.getByLabel('Statement of faith (optional)').fill('We believe the gospel as summarized in 1 Corinthians 15:3-4.');
  await create.getByRole('button', { name: 'Create church' }).click();
  await expectToast(p.page, /Church created/);
  await expect(p.page).toHaveURL(/\/churches\/[\w-]+\?tab=settings/);
  await expect(p.page.getByRole('heading', { name: new RegExp(churchName) })).toBeVisible();
  const invite = await p.page.getByRole('textbox', { name: 'Invite link' }).inputValue();
  expect(invite).toMatch(/\/join\/[\w-]+$/);
  await p.page.getByRole('tab', { name: 'Members' }).click();
  await expect(p.page.getByRole('main').getByText('Admin', { exact: true })).toBeVisible();

  // The group leader joins the church with its link, then asks to link her group.
  await l.page.goto(invite);
  await expect(l.page.getByText('You are invited to join')).toBeVisible();
  await l.page.getByRole('button', { name: `Join ${churchName}` }).click();
  await expect(l.page).toHaveURL(/\/churches\/[\w-]+$/);
  await expect(l.page.getByRole('heading', { name: 'No announcements yet' })).toBeVisible();
  await l.page.goto(`/groups/${group.id}?tab=settings`);
  await expect(l.page.getByLabel('Link this group to a church')).toContainText(churchName);
  await l.page.getByRole('button', { name: 'Ask to link' }).click();
  await expectToast(l.page, /^Sent\./);
  await expect(l.page.getByText(`Waiting for ${churchName} to approve`)).toBeVisible();

  // The church admin approves the link.
  await p.page.getByRole('tab', { name: 'Groups' }).click();
  await expect(p.page.getByRole('heading', { name: 'Groups asking to be linked' })).toBeVisible();
  const request = p.page.getByRole('listitem').filter({ hasText: groupName });
  await request.getByRole('button', { name: 'Approve' }).click();
  await expectToast(p.page, `${groupName} is now part of the church.`);
  await expect(l.page.getByText('This group is part of this church.')).toBeVisible();
  await expect(l.page.getByRole('link', { name: churchName })).toBeVisible();

  // The leader lists the group in the church directory; the admin sees it there.
  await l.page.getByRole('switch', { name: /List in the church directory/ }).click();
  await expect(l.page.getByRole('switch', { name: /List in the church directory/ })).toHaveAttribute('aria-checked', 'true');
  await p.page.reload();
  await expect(p.page.getByRole('main').getByText(groupName)).toBeVisible();

  // An announcement from the admin...
  await p.page.getByRole('tab', { name: 'Home' }).click();
  await p.page.getByRole('textbox', { name: 'New announcement' }).fill('Sunday service moves to 10am this week. See you there!');
  await p.page.getByRole('button', { name: 'Post', exact: true }).click();
  await expectToast(p.page, 'Announcement posted.');
  await expect(p.page.getByRole('main').getByText('Sunday service moves to 10am this week. See you there!')).toBeVisible();

  // ...is visible to a member who joined with the invite link.
  await m.page.goto(invite);
  await m.page.getByRole('button', { name: /Join|Open church/ }).click();
  await expect(m.page).toHaveURL(/\/churches\/[\w-]+$/);
  const announcement = m.page.getByRole('listitem').filter({ hasText: 'Sunday service moves to 10am this week. See you there!' });
  await expect(announcement).toBeVisible();
  await expect(announcement).toContainText(pastor.name);
  await expect(m.page.getByRole('textbox', { name: 'New announcement' })).toHaveCount(0);
  await expect(m.page.getByText('We believe the gospel as summarized in')).toBeVisible();
  // The leader sees it too, and the church is listed under her churches.
  await l.page.goto('/churches');
  await l.page.getByRole('link', { name: new RegExp(churchName) }).click();
  await expect(l.page.getByRole('main').getByText('Sunday service moves to 10am this week. See you there!')).toBeVisible();

  await p.context.close();
  await l.context.close();
  await m.context.close();
});
