import { expect, test } from '@playwright/test';
import { Timestamp } from 'firebase-admin/firestore';
import { adminDb, createGroup, createUser, joinGroup, signedInPage, uniq } from './helpers';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test('a feed keeps its place on Back, and a run of milestones is one line that opens', async ({ browser }) => {
  const ruth = await createUser('Ruth');
  const g = await createGroup(ruth, `Steady ${uniq()}`);
  const audience = { groupIds: [g.id], churchIds: [], friends: false };
  // Thirty posts of Ruth's own, more than one page, with four milestones in a row among the newest.
  const batch = adminDb.batch();
  const add = (i: number, post: Record<string, unknown>) => {
    const ref = adminDb.collection('posts').doc();
    const createdAt = Timestamp.fromMillis(Date.now() - i * 60_000);
    batch.set(ref, { ref: null, planId: null, prayerId: null, sessionId: null, emoji: null, reactionCounts: {}, commentCount: 0, ...audience, createdAt, editedAt: null, ...post });
    batch.set(adminDb.doc(`groups/${g.id}/feed/${ref.id}`), { postId: ref.id, authorUid: post.authorUid, kind: post.kind, createdAt });
  };
  for (let i = 0; i < 30; i++) add(i < 2 ? i + 1 : i + 10, { kind: 'text', text: `Morning note ${i + 1}`, authorUid: ruth.uid, authorName: ruth.name, authorPhoto: null });
  for (let i = 0; i < 4; i++) add(4 + i, { kind: 'group_event', text: `New badge: Badge ${i + 1}. Well read.`, emoji: '🏅', ...(i < 2 ? { milestone: true } : {}), authorUid: 'system', authorName: 'Steady', authorPhoto: null });
  await batch.commit();

  const { page, context } = await signedInPage(browser, ruth, PHONE);
  await page.goto(`/groups/${g.id}?tab=feed`);
  const run = page.getByRole('button', { name: /4 group milestones/ });
  await expect(run).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('New badge: Badge 1.')).toBeHidden();
  await run.click();
  await expect(page.getByText('New badge: Badge 1.')).toBeVisible();
  await run.click();

  // Asking for more keeps what is on screen, and the page does not jump.
  await page.getByRole('button', { name: 'Show more' }).scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(500);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByText('Morning note 28', { exact: true })).toBeAttached();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(60);

  // Open a post from the second page and come back: the same place, with the second page still there.
  const note = page.getByText('Morning note 25', { exact: true });
  await note.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const left = await page.evaluate(() => window.scrollY);
  const card = page.locator('article, [class*="rounded-2xl"]').filter({ has: note }).last();
  await card.getByRole('link', { name: /comment|encourag/i }).first().click();
  await expect(page).toHaveURL(/\/post\//);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.goBack();
  await expect(note).toBeInViewport();
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - left)).toBeLessThan(60);

  // A place belongs to the page it was left on: another address opened in the same tab starts at its own top.
  await page.goto('/read/PSA/119');
  await expect(page.getByRole('article', { name: 'Psalms chapter 119' })).toContainText('Blessed');
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(150);
  await page.goto('/read/PSA/78');
  await expect(page.getByRole('article', { name: 'Psalms chapter 78' })).toContainText('Give ear');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // Going to a screen by its button is a fresh visit and starts at the top.
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Home' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await context.close();
});

test('on a phone: every group tab can be reached, the timer leaves the chapter title clear, and nothing is cut off on Friends', async ({ browser }) => {
  const sam = await createUser('Sam');
  const g = await createGroup(sam, `Phone ${uniq()}`);
  const friend = await createUser('Tess');
  await joinGroup(friend, g.code);
  const { page, context } = await signedInPage(browser, sam, PHONE);

  // A link straight to the last tab shows that tab, not just its content.
  await page.goto(`/groups/${g.id}?tab=settings`);
  const tabs = page.getByRole('tablist');
  const inside = async (name: string) => {
    const [t, l] = [await tabs.getByRole('tab', { name, exact: true }).boundingBox(), await tabs.boundingBox()];
    return t!.x >= l!.x - 1 && t!.x + t!.width <= l!.x + l!.width + 1;
  };
  await expect(tabs.getByRole('tab', { name: 'Settings', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => inside('Settings')).toBe(true);
  // The arrow keys move along them, and there is an edge that says there are more.
  await tabs.getByRole('tab', { name: 'Settings', exact: true }).focus();
  await page.keyboard.press('Home');
  await expect(tabs.getByRole('tab', { name: 'Feed', exact: true })).toBeFocused();
  await expect.poll(() => inside('Feed')).toBe(true);
  expect(await tabs.evaluate((el) => getComputedStyle(el).maskImage)).toContain('gradient');

  // Turn the reading timer on, and it does not sit on the title.
  await page.goto('/read/PSA/119');
  const article = page.getByRole('article', { name: 'Psalms chapter 119' });
  await expect(article).toContainText('Blessed');
  const discard = page.getByRole('button', { name: 'Discard this reading timer' });
  await expect(discard).toBeVisible();
  for (const width of [390, 768, 1100]) {
    await page.setViewportSize({ width, height: 844 });
    const [timer, title] = [await discard.locator('..').boundingBox(), await article.getByRole('heading').first().boundingBox()];
    const text = await article.getByRole('heading').first().evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const b = r.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    });
    const apart = timer!.y + timer!.height <= title!.y || timer!.x >= text.x + text.width || timer!.x + timer!.width <= text.x;
    expect(apart, `timer over the title at ${width}px: ${JSON.stringify({ timer, text })}`).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/friends');
  const share = page.getByRole('button', { name: 'Share my link' });
  const box = (await share.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await share.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height < 48)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await context.close();
});

test('the first missed day of a new streak does not end it', async ({ browser }) => {
  const ada = await createUser('Ada');
  // Read three days ago and yesterday: the day between was missed.
  const day = (n: number) => new Date(Date.now() - n * 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  for (const n of [3, 1]) {
    const at = Timestamp.fromMillis(Date.now() - n * 86400_000);
    await adminDb.collection('sessions').add({ uid: ada.uid, type: 'bible', source: 'physical', passages: ['PSA.23.1-PSA.23.6'], chapters: ['PSA.23'], durationSec: 600, startedAt: null, endedAt: null, localDate: day(n), title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, planRef: null, createdAt: at, updatedAt: at });
  }
  const { page, context } = await signedInPage(browser, ada);
  await page.goto('/me');
  await expect(page.getByRole('main')).toContainText('Every streak starts with a grace day');
  await expect(page.getByRole('main')).toContainText(/Current streak\s*2\s*days/i);
  await context.close();
});
