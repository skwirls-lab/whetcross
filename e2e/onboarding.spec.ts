import { expect, test } from '@playwright/test';
import { PASSWORD, createUser, expectToast, uniq, verifyEmail } from './helpers';

test('a new user signs up, completes onboarding, and lands on home', async ({ page }) => {
  const id = uniq();
  const email = `newcomer.${id}@example.com`;
  const name = `Naomi New ${id}`;
  const username = `naomi_${id}`;

  await page.goto('/');
  await page.getByRole('link', { name: 'Get started' }).click();
  await expect(page).toHaveURL(/\/signin/);
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();

  // Step 1: age and terms. Continue stays disabled until both are attested.
  await expect(page).toHaveURL(/\/welcome/);
  await expect(page.getByRole('heading', { name: 'Before we begin' })).toBeVisible();
  const next = page.getByRole('button', { name: 'Continue' });
  await expect(next).toBeDisabled();
  await page.getByLabel('I am 13 years old or older.').check();
  await expect(next).toBeDisabled();
  await page.getByLabel(/I agree to the/).check();
  await next.click();

  // Step 2: name and username.
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 3: translation, auto-log, reminder.
  await expect(page.getByRole('heading', { name: 'How you read' })).toBeVisible();
  // The BSB is offered first, and is what someone gets who does not choose.
  await expect(page.getByLabel('Bible translation')).toHaveValue('BSB');
  await expect(page.getByLabel('Bible translation').locator('option').first()).toHaveAttribute('value', 'BSB');
  await page.getByLabel('Bible translation').selectOption('WEB');
  await page.getByRole('button', { name: 'Log it automatically' }).click();
  await expect(page.getByRole('button', { name: 'Log it automatically' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('switch', { name: /Daily reminder/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByLabel('Reminder time').fill('06:30');
  await page.getByRole('button', { name: 'Create my account' }).click();

  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();

  // Home.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: `Hello, ${name.split(' ')[0]}` })).toBeVisible();
  await expect(page.getByText('Welcome. Ready when you are.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Verse of the day' })).toBeVisible();

  // The choices made during onboarding were saved to the account.
  await page.goto('/me');
  await expect(page.getByText(name)).toBeVisible();
  await expect(page.getByText(`@${username}`)).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Bible translation')).toHaveValue('WEB');
  await expect(page.getByLabel('When I read in the app')).toHaveValue('always');
  await expect(page.getByRole('switch', { name: /Daily reminder/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByLabel('Reminder time')).toHaveValue('06:30');
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  // The email is not verified yet; once the link is followed the app picks it up.
  await expect(page.getByText('Verify your email to share, join groups, and write plans.')).toBeVisible();
  await verifyEmail(email);
  await page.getByRole('button', { name: 'I have verified' }).click();
  await expectToast(page, 'Thank you. Your email is verified.');
  await expect(page.getByText('Verify your email to share, join groups, and write plans.')).toBeHidden();

  // Signing out returns to the public landing page, and the account can sign back in.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Get started' })).toBeVisible();
  await page.goto('/signin');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('heading', { name: `Hello, ${name.split(' ')[0]}` })).toBeVisible();
});

test('a taken username is refused during onboarding', async ({ page }) => {
  const id = uniq();
  const taken = await createUser('Taken');

  await page.goto('/signin');
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.getByLabel('Email').fill(`second.${id}@example.com`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.getByLabel('I am 13 years old or older.').check();
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Name', { exact: true }).fill(`Second ${id}`);
  await page.getByLabel('Username').fill(taken.username);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page.getByRole('alert')).toContainText(/taken|already|in use/i);

  // Going back and choosing another name works.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByLabel('Username').fill(`second_${id}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page.getByRole('heading', { name: "You're all set" })).toBeVisible();
});
