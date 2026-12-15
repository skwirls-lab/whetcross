import { expect, test } from '@playwright/test';
import { adminDb, createUser, signIn } from './helpers';

test('support screen: reachable from Settings and Me, explains the tiers, shows my tier, and offers nothing to buy', async ({ page }) => {
  const user = await createUser('Patron');
  await signIn(page, user);

  await page.goto('/settings');
  await page.getByRole('link', { name: /^Support / }).click();
  await expect(page).toHaveURL(/\/support$/);
  await expect(page.getByRole('heading', { level: 1, name: /^Support / })).toBeVisible();
  await expect(page.getByText('Paid support is not available yet')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What supporting will fund' })).toBeVisible();
  await expect(page.getByTestId('current-tier')).toHaveText('Free');

  // The two tiers differ only in the assistant's daily allowance.
  const plans = page.getByRole('list', { name: 'Plans' });
  const free = plans.getByRole('listitem', { name: /^Free plan/ });
  const supporter = plans.getByRole('listitem', { name: /^Supporter plan/ });
  await expect(free).toContainText('10 Bible assistant questions a day');
  await expect(free).toContainText('Your plan');
  await expect(supporter).toContainText('100 Bible assistant questions a day');
  await expect(supporter).toContainText('Not available yet');

  // No payment: nothing to press, nothing to fill in, and no link that leaves the app.
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: /pay|buy|subscribe|upgrade|donate|give|checkout/i })).toHaveCount(0);
  await expect(main.locator('input, select, textarea, form, iframe')).toHaveCount(0);
  await expect(main.locator('a[href^="http"]')).toHaveCount(0);

  // The tier shown is the account's entitlement (set by an admin or, later, a payment webhook).
  await adminDb.doc(`users/${user.uid}/private/entitlement`).set({ tier: 'supporter', source: 'admin', expiresAt: null });
  await expect(page.getByTestId('current-tier')).toHaveText('Supporter');
  await expect(supporter).toContainText('Your plan');
  await expect(supporter).not.toContainText('Not available yet');

  await page.goto('/me');
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Support' }).click();
  await expect(page).toHaveURL(/\/support$/);
  await expect(page.getByTestId('current-tier')).toHaveText('Supporter');
});
