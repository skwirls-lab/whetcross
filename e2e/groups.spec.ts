import { expect, test } from '@playwright/test';
import { api, createGroup, createUser, dismissMilestones, expectToast, joinGroup, sheet, signIn, signedInPage, uniq } from './helpers';

test('two people: create a group, join by invite link, share a reading, react and comment', async ({ browser }) => {
  const alice = await createUser('Alice');
  const ben = await createUser('Ben');
  const groupName = `Morning Group ${uniq()}`;
  const a = await signedInPage(browser, alice, { permissions: ['clipboard-read', 'clipboard-write'] });
  const b = await signedInPage(browser, ben);

  // Alice starts a group and copies its invite link.
  await a.page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Groups' }).click();
  await expect(a.page.getByRole('heading', { name: 'Read alongside others' })).toBeVisible();
  await a.page.getByRole('button', { name: 'New group' }).click();
  const create = sheet(a.page, 'Start a group');
  await create.getByLabel('Name').fill(groupName);
  await create.getByLabel('Description (optional)').fill('Reading through Romans together.');
  await create.getByRole('button', { name: 'Create group' }).click();
  await expectToast(a.page, /Group created/);
  await expect(a.page).toHaveURL(/\/groups\/[\w-]+\?tab=settings/);
  await expect(a.page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible();
  const inviteField = a.page.getByRole('textbox', { name: 'Invite link' });
  await expect(inviteField).toHaveValue(/\/join\/[\w-]+$/);
  await a.page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expectToast(a.page, 'Link copied.');
  const link = await a.page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(await inviteField.inputValue());

  // Ben opens the link and joins.
  await b.page.goto(link);
  await expect(b.page.getByText(`${alice.name} invites you to join`)).toBeVisible();
  await expect(b.page.getByRole('heading', { name: groupName })).toBeVisible();
  await expect(b.page.getByText('Reading through Romans together.')).toBeVisible();
  await expect(b.page.getByText('1 member', { exact: true })).toBeVisible();
  await b.page.getByRole('button', { name: `Join ${groupName}` }).click();
  await expectToast(b.page, `Welcome to ${groupName}.`);
  await expect(b.page).toHaveURL(/\/groups\/[\w-]+$/);
  await expect(b.page.getByRole('heading', { name: 'Nothing shared yet' })).toBeVisible();

  // Alice sees two members, then logs a reading shared with the group.
  await a.page.getByRole('tab', { name: 'Members' }).click();
  await expect(a.page.getByRole('heading', { name: '2 members' })).toBeVisible();
  await expect(a.page.getByRole('link', { name: ben.name }).first()).toBeVisible();
  await a.page.getByRole('button', { name: 'Log time' }).first().click();
  const log = sheet(a.page, 'Log time');
  await log.getByLabel('What did you read?').fill('Romans 8');
  await log.getByRole('button', { name: 'Add', exact: true }).click();
  await log.getByRole('button', { name: '15 minutes' }).click();
  await log.getByRole('group', { name: 'Share with' }).getByRole('button', { name: new RegExp(groupName) }).click();
  await log.getByRole('button', { name: /Add a title, takeaway/ }).click();
  await log.getByRole('textbox', { name: 'Takeaway' }).fill('No condemnation. What a start to the day.');
  await log.getByRole('button', { name: 'Save' }).click();
  await expectToast(a.page, 'Logged and shared.');
  await dismissMilestones(a.page, 8_000);

  // Ben sees it in the group feed, reacts, and comments.
  const post = b.page.getByRole('main').locator('div').filter({ has: b.page.getByRole('link', { name: alice.name }) }).filter({ hasText: 'No condemnation' }).last();
  await expect(post).toBeVisible();
  await expect(post).toContainText('Bible reading');
  await expect(post).toContainText('15 min');
  await expect(post.getByRole('link', { name: 'Romans 8' })).toBeVisible();
  await post.getByRole('button', { name: 'Amen' }).click();
  await expect(post.getByRole('button', { name: 'Amen, 1' })).toHaveAttribute('aria-pressed', 'true');
  await post.getByRole('link', { name: 'Comment' }).click();
  await expect(b.page).toHaveURL(/\/post\//);
  await b.page.getByRole('textbox', { name: 'Write an encouragement' }).fill('Amen, sister. Praying the same for you.');
  await b.page.getByRole('button', { name: 'Send', exact: true }).click();
  const comments = b.page.getByRole('region', { name: 'Comments' });
  await expect(comments.getByRole('list').getByText('Amen, sister. Praying the same for you.')).toBeVisible();

  // Alice sees the reaction and the comment.
  await a.page.getByRole('tab', { name: 'Feed' }).click();
  await expect(a.page.getByRole('button', { name: 'Amen, 1' })).toBeVisible();
  await a.page.getByRole('link', { name: '1 comment' }).click();
  await expect(a.page.getByRole('region', { name: 'Comments' }).getByText('Amen, sister. Praying the same for you.')).toBeVisible();
  await expect(a.page.getByRole('region', { name: 'Comments' }).getByRole('link', { name: ben.name }).first()).toBeVisible();

  // The group's progress counts people, not names.
  await a.page.goBack();
  await a.page.getByRole('tab', { name: 'Progress' }).click();
  await expect(a.page.getByText('1 of 2', { exact: true })).toBeVisible({ timeout: 20_000 });

  // The same post is in Ben's home feed too.
  await b.page.goto('/');
  await expect(b.page.getByRole('main').getByText('No condemnation. What a start to the day.')).toBeVisible();

  await a.context.close();
  await b.context.close();
});

test('an invite link opened while signed out leads back to the join page after sign-in', async ({ page }) => {
  const owner = await createUser('Olive');
  const guest = await createUser('Gideon');
  const groupName = `Invite Group ${uniq()}`;
  const group = await createGroup(owner, groupName);

  await page.goto(`/join/${group.code}`);
  // Signed out, the invitation already says what it is and whose.
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await expect(page.getByText(`${owner.name} invites you to join`)).toBeVisible();
  await expect(page.getByText('1 member', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'I already have an account' }).click();
  await expect(page.getByText(`to join ${groupName}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page).toHaveURL(/\/signin/);
  await signIn(page, guest, { goto: false });
  await expect(page).toHaveURL(new RegExp(`/join/${group.code}$`));
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await page.getByRole('button', { name: `Join ${groupName}` }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${group.id}$`));
  await expect(page.getByRole('heading', { name: new RegExp(groupName) })).toBeVisible();
  await expect(page.getByText('2 members')).toBeVisible();

  // The group is now listed on the Groups screen, and the old invite shows as already used by this member.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('link', { name: new RegExp(groupName) })).toBeVisible();
  await page.goto(`/join/${group.code}`);
  await expect(page.getByText('You are already a member.')).toBeVisible();
});

test('a member reports a post and a group leader sees it under Reports', async ({ browser }) => {
  const leader = await createUser('Leah');
  const member = await createUser('Mark');
  const groupName = `Report Group ${uniq()}`;
  const group = await createGroup(leader, groupName);
  await joinGroup(member, group.code);
  const a = await signedInPage(browser, leader);
  const b = await signedInPage(browser, member);

  // Another member shares something with the group. (A leader cannot close a report about their own post.)
  const author = await createUser('Saul');
  await joinGroup(author, group.code);
  await api(author, 'createPost', { kind: 'text', text: 'Buy my course on reading faster, link in my profile.', ref: null, milestoneId: null, audience: { groupIds: [group.id], churchIds: [], friends: false } });
  await a.page.goto(`/groups/${group.id}`);
  await expect(a.page.getByRole('main').getByText('Buy my course on reading faster')).toBeVisible();

  // The member reports it from the post's menu.
  await b.page.goto(`/groups/${group.id}`);
  await expect(b.page.getByRole('main').getByText('Buy my course on reading faster')).toBeVisible();
  await expect(b.page.getByRole('tab', { name: 'Reports' })).toHaveCount(0);
  await b.page.getByLabel('Post options').click();
  await b.page.getByRole('button', { name: 'Report', exact: true }).click();
  const report = sheet(b.page, 'Report');
  await report.getByLabel('It is spam or promotion').check();
  await report.getByRole('textbox', { name: 'More detail (optional)' }).fill('Selling something.');
  await report.getByRole('button', { name: 'Send report' }).click();
  await expectToast(b.page, 'Thank you. Someone will take a look.');

  // The leader finds it under the group's Reports tab and closes it.
  await a.page.getByRole('tab', { name: 'Reports' }).click();
  const item = a.page.getByRole('listitem').filter({ hasText: 'Buy my course on reading faster' });
  await expect(item).toBeVisible();
  await expect(item).toContainText(`Post by ${author.name}`);
  await expect(item).toContainText('Reason: It is spam or promotion: Selling something.');
  await expect(item).not.toContainText(member.name);
  await item.getByRole('button', { name: 'It is fine, close' }).click();
  await expectToast(a.page, 'Report closed.');
  await expect(a.page.getByRole('heading', { name: 'Nothing to review' })).toBeVisible();

  await a.context.close();
  await b.context.close();
});
