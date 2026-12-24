import { devices, expect, test, type Page } from '@playwright/test';
import { adminAuth, adminDb, api, createGroup, createUser, expectToast, joinGroup, signedInPage, uniq, waitFor } from './helpers';

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' }).first();
const { defaultBrowserType: _browser, ...IPHONE } = devices['iPhone 13'];

test.describe('a screen that cannot be shown', () => {
  test('a part of the app that is gone after an update is fetched again without a word; if that fails there is a way out', async ({ browser }) => {
    const user = await createUser('Mended');
    const { page, context } = await signedInPage(browser, user);
    // What the hosting answers for a file of an earlier version: the front page, not an error.
    let missing = 1;
    let asked = 0;
    await page.route('**/assets/MePage-*.js', (r) => (asked++ < missing ? r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>x</title>' }) : r.continue()));
    await main(page).getByRole('link', { name: 'Me', exact: true }).click();
    await expect(page.getByText(`@${user.username}`)).toBeVisible();
    await expect(page.getByText('This screen could not be shown')).toBeHidden();
    expect(asked).toBeGreaterThan(1);

    // Still gone after the reload: say so, keep the rest of the app within reach, and do not loop.
    await main(page).getByRole('link', { name: 'Home', exact: true }).click();
    missing = Infinity;
    await page.reload();
    await main(page).getByRole('link', { name: 'Me', exact: true }).click();
    await expect(page.getByRole('alert').getByRole('heading', { name: 'This screen could not be shown' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Everything you have logged is safe.');
    const soFar = asked;
    await page.waitForTimeout(1000);
    expect(asked).toBe(soFar);
    await main(page).getByRole('link', { name: 'Read', exact: true }).click();
    await expect(page.getByRole('article')).toBeVisible();

    // Back there, the button brings it back once it can be had.
    await main(page).getByRole('link', { name: 'Me', exact: true }).click();
    missing = 0;
    asked = 0;
    await page.getByRole('button', { name: 'Load again' }).click();
    await expect(page.getByText(`@${user.username}`)).toBeVisible();
    await context.close();
  });

  test('a fault in one screen leaves the others working', async ({ browser }) => {
    const user = await createUser('Faulty');
    const { page, context } = await signedInPage(browser, user);
    // A record no version of the app would write, for a moment: the screen comes back by itself, and nothing is said.
    const hello = page.getByRole('heading', { name: /^Hello, Faulty/ });
    const broken = page.getByRole('heading', { name: 'This screen could not be shown' });
    await expect(hello).toBeVisible();
    await adminDb.doc(`users/${user.uid}`).update({ displayName: null });
    await expect(hello).toBeHidden();
    await adminDb.doc(`users/${user.uid}`).update({ displayName: user.name });
    await expect(hello).toBeVisible();
    // And for good.
    await main(page).getByRole('link', { name: 'Home', exact: true }).click();
    await adminDb.doc(`users/${user.uid}`).update({ displayName: null });
    await expect(broken).toBeVisible();
    await main(page).getByRole('link', { name: 'Read', exact: true }).click();
    await expect(page.getByRole('article')).toBeVisible();
    await expect(broken).toBeHidden();
    // Once it is put right, going there again is all it takes.
    await adminDb.doc(`users/${user.uid}`).update({ displayName: user.name });
    await expect(async () => {
      await main(page).getByRole('link', { name: 'Home', exact: true }).click();
      await expect(hello).toBeVisible({ timeout: 2500 });
    }).toPass();
    await context.close();
  });

  test('if the app never starts, the page says so instead of staying blank', async ({ page }) => {
    await page.route('**/assets/index-*.js', (r) => r.abort());
    await page.goto('/');
    await expect(page.getByText('is taking longer than usual to open')).toBeHidden();
    await expect(page.getByText('is taking longer than usual to open')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('link', { name: 'Try again' })).toBeVisible();
  });
});

test.describe('on a phone', () => {
  test('the app opens without waiting for Google', async ({ browser }) => {
    const user = await createUser('Prompt');
    const context = await browser.newContext(IPHONE);
    const page = await context.newPage();
    // Google never answers, as on a very poor connection.
    const google: string[] = [];
    await context.route(/https:\/\/(apis|accounts|www)\.google\.com\//, (r) => void google.push(r.request().url()));
    // A visitor.
    await page.goto('/');
    await expect(page.getByRole('link', { name: /get started/i }).first()).toBeVisible({ timeout: 10_000 });
    expect(google).toEqual([]);
    // The sign-in screen gets Google ready before it is asked for, and email works meanwhile.
    await page.goto('/signin');
    await expect.poll(() => google.length).toBeGreaterThan(0);
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill(user.password);
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole('region', { name: 'Your people today' })).toBeVisible();
    // Someone who is signed in, opening it again.
    google.length = 0;
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Your people today' })).toBeVisible({ timeout: 10_000 });
    expect(google).toEqual([]);
    await context.close();
  });

  test('signing in with Google opens its window from the tap and ends signed in', async ({ browser }) => {
    const context = await browser.newContext(IPHONE);
    const page = await context.newPage();
    // Google's script is stood in for, at the few points where the SDK uses it; the SDK itself and the Auth emulator are real.
    await context.route('https://apis.google.com/**', (r) =>
      r.fulfill({
        contentType: 'text/javascript',
        body: `(() => {
          const frame = { restyle: async () => {}, ping: (f) => { setTimeout(f, 0); return new Promise(() => {}); }, register: (_n, h) => { window.answer = h; }, send: (_t, _m, cb) => void setTimeout(() => cb([{ webStorageSupport: true }]), 0) };
          window.gapi = { load: (_n, o) => { gapi.iframes = { CROSS_ORIGIN_IFRAMES_FILTER: {}, Iframe: function () {}, getContext: () => ({ open: (_o, ready) => ready(frame) }) }; o.callback(); } };
          window[new URL(document.currentScript.src).searchParams.get('onload')]();
        })()`,
      }),
    );
    await page.goto('/signin');
    await page.waitForFunction(() => 'answer' in window);
    const opened = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Continue with Google' }).tap();
    const popup = await opened;
    await popup.waitForURL(/emulator\/auth\/handler/);
    const eventId = new URL(popup.url()).searchParams.get('eventId');
    const email = `google.${uniq()}@example.com`;
    await page.evaluate(
      ([id, mail]) => {
        const token = encodeURIComponent(JSON.stringify({ sub: `g-${mail}`, email: mail, email_verified: true, name: 'Gail Google' }));
        const w = window as unknown as { answer: (e: unknown) => unknown };
        w.answer({ authEvent: { type: 'signInViaPopup', eventId: id, sessionId: 'session', urlResponse: `http://localhost/?providerId=google.com&id_token=${token}`, postBody: null, tenantId: null } });
      },
      [eventId, email] as const,
    );
    // A new account: it goes on to setting up.
    await expect(page).toHaveURL(/\/welcome/);
    const made = await adminAuth.getUserByEmail(email);
    expect(made.providerData.map((p) => p.providerId)).toEqual(['google.com']);
    await context.close();
  });
});

test('the person a comment was left for can remove it, and a bystander cannot', async ({ browser }) => {
  const [amy, rob, bea] = [await createUser('Amy'), await createUser('Rob'), await createUser('Bea')];
  const g = await createGroup(rob, `Kind ${uniq()}`);
  for (const u of [amy, bea]) await joinGroup(u, g.code);
  const { id } = await api<{ id: string }>(amy, 'createPost', { kind: 'text', text: 'A hard week.', audience: { groupIds: [g.id], churchIds: [], friends: false } });
  await adminDb.collection(`posts/${id}/comments`).add({ authorUid: bea.uid, authorName: bea.name, authorPhoto: null, text: 'Not a kind thing to say.', createdAt: new Date(), editedAt: null });
  const sam = await createUser('Sam');
  await joinGroup(sam, g.code);
  const bystander = await signedInPage(browser, sam);
  await bystander.page.goto(`/post/${id}`);
  const seen = bystander.page.getByRole('region', { name: 'Comments' });
  await seen.getByLabel('Comment options').click();
  await expect(bystander.page.getByRole('button', { name: 'Report', exact: true })).toBeVisible();
  await expect(bystander.page.getByRole('button', { name: 'Remove', exact: true })).toBeHidden();

  // Rob leads the group, and Amy wrote the post: each may remove it.
  const leader = await signedInPage(browser, rob);
  await leader.page.goto(`/post/${id}`);
  await leader.page.getByRole('region', { name: 'Comments' }).getByLabel('Comment options').click();
  await expect(leader.page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  const author = await signedInPage(browser, amy);
  await author.page.goto(`/post/${id}`);
  await author.page.getByRole('region', { name: 'Comments' }).getByLabel('Comment options').click();
  await author.page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expectToast(author.page, 'Comment removed.');
  for (const p of [author.page, bystander.page]) await expect(p.getByText('Not a kind thing to say.')).toBeHidden();
  for (const c of [bystander, leader, author]) await c.context.close();
});

test('an invitation to a group of a church says so, and joining it joins both', async ({ browser }) => {
  const pia = await createUser('Pia');
  const joe = await createUser('Joe');
  const name = `Hope Chapel ${uniq()}`;
  const church = await api<{ id: string }>(pia, 'createChurch', { name });
  const g = await createGroup(pia, `Men ${uniq()}`);
  await api(pia, 'requestChurchLink', { groupId: g.id, churchId: church.id });
  const { page, context } = await signedInPage(browser, joe);
  await page.goto(`/join/${g.code}`);
  await expect(page.getByRole('note')).toContainText(`This group is part of ${name}, so joining adds you to the church as well.`);
  await page.getByRole('button', { name: /^Join / }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${g.id}`));
  await waitFor(async () => (await adminDb.doc(`churches/${church.id}/members/${joe.uid}`).get()).exists);
  // Already in the church: another of its groups has nothing new to say.
  const other = await createGroup(pia, `Early ${uniq()}`);
  await api(pia, 'requestChurchLink', { groupId: other.id, churchId: church.id });
  await page.goto(`/join/${other.code}`);
  await expect(page.getByRole('button', { name: /^Join / })).toBeVisible();
  await expect(page.getByRole('note')).toBeHidden();
  await context.close();
});

test('deleting an account says what is happening, and is done even if the answer is lost', async ({ browser }) => {
  const user = await createUser('Gone');
  const { page, context } = await signedInPage(browser, user);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('DELETE');
  // The request reaches the server; its answer does not come back.
  await page.route('**/us-central1/api', async (r) => {
    if (!r.request().postData()?.includes('deleteAccount')) return r.continue();
    await r.fetch();
    await r.abort();
  });
  await dialog.getByRole('button', { name: /^Delete/ }).click();
  await expect(page.getByText('Deleting your account. This can take a minute.')).toBeVisible();
  await expect(page.getByText('Your account has been deleted.')).toBeVisible();
  await expect(page.getByRole('link', { name: /get started/i }).first()).toBeVisible();
  await expect(adminAuth.getUserByEmail(user.email)).rejects.toMatchObject({ code: 'auth/user-not-found' });
  await context.close();
});
