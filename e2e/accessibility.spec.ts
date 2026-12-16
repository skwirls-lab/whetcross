import { expect, test, type Page } from '@playwright/test';
import { adminDb, api, createGroup, createUser, dismissMilestones, joinGroup, signIn, TZ, uniq, waitFor, type TestUser } from './helpers';

/**
 * A smoke check, written with plain DOM inspection (no axe): one main landmark, an accessible name on every
 * control, and no sideways scrolling on a small phone.
 */
interface Audit {
  mains: number;
  unnamed: string[];
  scrollWidth: number;
  clientWidth: number;
  overflowing: string[];
}

async function audit(page: Page): Promise<Audit> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const hidden = (el: Element) => Boolean(el.closest('[aria-hidden="true"], [hidden], [inert]'));
    /** Text a screen reader would read for an element's content: text nodes and image alt text, skipping aria-hidden parts. */
    const textOf = (el: Element): string => {
      let out = '';
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? '';
        else if (node instanceof Element) {
          if (node.getAttribute('aria-hidden') === 'true') continue;
          const label = node.getAttribute('aria-label');
          if (label) out += ` ${label} `;
          else if (node instanceof HTMLImageElement) out += ` ${node.alt} `;
          else if (node.tagName.toLowerCase() === 'title') out += ` ${node.textContent ?? ''} `;
          else out += ` ${textOf(node)} `;
        }
      }
      return out.replace(/\s+/g, ' ').trim();
    };
    const nameOf = (el: Element): string => {
      const labelledby = el.getAttribute('aria-labelledby');
      if (labelledby) {
        const text = labelledby.split(/\s+/).map((id) => document.getElementById(id)).filter((x): x is HTMLElement => Boolean(x)).map(textOf).join(' ').trim();
        if (text) return text;
      }
      const aria = el.getAttribute('aria-label')?.trim();
      if (aria) return aria;
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLButtonElement && el.id)) {
        const labels = [...((el as HTMLInputElement).labels ?? [])].map(textOf).join(' ').trim();
        if (labels) return labels;
        if (el instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(el.type) && el.value) return el.value;
      }
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
        const text = textOf(el);
        if (text) return text;
      }
      return el.getAttribute('title')?.trim() ?? '';
    };
    const describe = (el: Element) => {
      const html = el.outerHTML.replace(/\s+/g, ' ');
      return html.length > 160 ? `${html.slice(0, 160)}…` : html;
    };

    const controls = [...document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="switch"], [role="tab"], [role="checkbox"], [role="radio"]')];
    // Verses in the reader are one control each, named on their first segment; continuation segments are not separate stops.
    const unnamed = controls.filter((el) => visible(el) && !hidden(el) && !(el.hasAttribute('data-verse') && el.getAttribute('tabindex') === '-1') && !nameOf(el)).map(describe);

    const width = document.documentElement.clientWidth;
    const overflowing = [...document.querySelectorAll('body *')]
      .filter((el) => {
        if (!visible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.right <= width + 1 && r.left >= -1) return false;
        // Content inside a horizontally scrolling strip (chips, tabs) may extend past the edge by design.
        for (let p = el.parentElement; p; p = p.parentElement) {
          const o = getComputedStyle(p).overflowX;
          if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return false;
        }
        return true;
      })
      .map(describe)
      .slice(0, 5);

    return {
      mains: document.querySelectorAll('main, [role="main"]').length,
      unnamed,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: width,
      overflowing,
    };
  });
}

async function expectAccessible(page: Page, where: string) {
  const result = await audit(page);
  expect(result.mains, `${where}: exactly one <main> landmark`).toBe(1);
  expect(result.unnamed, `${where}: controls without an accessible name`).toEqual([]);
  expect(result.scrollWidth, `${where}: no horizontal overflow at ${result.clientWidth}px`).toBeLessThanOrEqual(result.clientWidth);
  expect(result.overflowing, `${where}: elements wider than the screen`).toEqual([]);
}

test.describe('accessibility smoke, signed in, on a 360px-wide phone', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  let user: TestUser;
  let groupId: string;

  test.beforeAll(async () => {
    // Someone with a little of everything, so the screens are not just empty states.
    user = await createUser('Accessibility Annabelle');
    const friend = await createUser('Bartholomew Featherstonehaugh');
    const group = await createGroup(user, `Wednesday Evening Fellowship and Bible Study ${uniq()}`);
    groupId = group.id;
    await joinGroup(friend, group.code);
    await api(friend, 'createPrayer', { text: 'Please pray for wisdom and patience as we care for my mother this month. https://example.com/a-very-long-unbroken-address-that-should-wrap-rather-than-overflow', audience: { groupIds: [group.id], churchIds: [], friends: false }, anonymous: false });
    await api(friend, 'createPost', { kind: 'text', text: 'Supercalifragilisticexpialidocious-encouragement: keep going, everyone! Romans 15:13', ref: null, milestoneId: null, audience: { groupIds: [group.id], churchIds: [], friends: false } });
    await api(user, 'startPlan', { planId: 'b_gospels-30' });
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, user);
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await dismissMilestones(page, 500);
  });

  test('Home', async ({ page }) => {
    await expect(page.getByRole('main').getByText(/Supercalifragilistic/)).toBeVisible();
    await expect(page.getByRole('figure').first()).toContainText(/\w+/);
    await expectAccessible(page, 'Home');
  });

  test('Reader, with the verse toolbar open', async ({ page }) => {
    await page.goto('/read/PSA/119');
    await expect(page.getByRole('article', { name: 'Psalms chapter 119' })).toContainText('Blessed are the undefiled');
    await expectAccessible(page, 'Reader');
    await page.getByRole('button', { name: /^Verse 1\. / }).click();
    await expect(page.getByRole('toolbar', { name: 'Verse actions' })).toBeVisible();
    await expectAccessible(page, 'Reader with a verse selected');
  });

  test('Groups and a group', async ({ page }) => {
    await page.goto('/groups');
    await expect(page.getByRole('link', { name: /Wednesday Evening Fellowship/ })).toBeVisible();
    await expectAccessible(page, 'Groups');
    await page.goto(`/groups/${groupId}`);
    await expect(page.getByRole('main').getByText(/Supercalifragilistic/)).toBeVisible();
    await expectAccessible(page, 'Group feed');
    for (const tab of ['Progress', 'Members', 'Settings']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await expectAccessible(page, `Group ${tab}`);
    }
  });

  test('A group with open accountability on', async ({ page }) => {
    // Its own group, with a long-named member who has read today, so the member rows and day marks are filled in.
    const partner = await createUser('Maximiliana Featherstonehaugh-Cholmondeley');
    const open = await api<{ id: string; inviteCode: string }>(user, 'createGroup', { name: `Thursday Accountability Partners ${uniq()}`, description: '', emoji: '🤝', color: 'sky', timeZone: TZ, openAccountability: true });
    await api(partner, 'joinByInvite', { code: open.inviteCode, toldOpenAccountability: true });
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    await adminDb.collection('sessions').add({ uid: partner.uid, type: 'bible', source: 'physical', passages: ['PSA.119.1-PSA.119.176'], chapters: ['PSA.119'], durationSec: 2700, startedAt: null, endedAt: null, localDate: date, title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, planRef: null, createdAt: new Date(), updatedAt: new Date() });
    await waitFor(async () => (await adminDb.doc(`groups/${open.id}/memberDays/${partner.uid}_${date}`).get()).exists);

    await page.goto(`/groups/${open.id}`);
    await expect(page.getByRole('note').filter({ hasText: 'Open accountability is on.' })).toBeVisible();
    await expectAccessible(page, 'Open group feed');
    await page.getByRole('tab', { name: 'Progress' }).click();
    const section = page.getByRole('region', { name: 'Accountability' });
    await expect(section.getByRole('button', { name: /Maximiliana/ })).toContainText('Read today · 45 min · 1 chapter');
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    // Every day mark says what it means in words, not by colour alone.
    await expect(section.getByRole('listitem', { name: /: (read|nothing logged|not shown)$/ })).toHaveCount(14);
    await expectAccessible(page, 'Open group Progress');
    await section.getByRole('button', { name: /Maximiliana/ }).click();
    await expect(page.getByRole('dialog', { name: /daily reading/ }).getByRole('columnheader', { name: 'Chapters' })).toBeVisible();
    await expectAccessible(page, 'Open group member days');
    await page.getByRole('dialog', { name: /daily reading/ }).getByRole('button', { name: 'Close' }).click();
    for (const tab of ['Members', 'Settings']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await expectAccessible(page, `Open group ${tab}`);
    }
    await page.getByRole('switch', { name: /^Open accountability/ }).click();
    await expect(page.getByRole('note').filter({ hasText: 'Open accountability is on.' })).toHaveCount(0);
    await expectAccessible(page, 'Group Settings after turning it off');
  });

  test('Prayer', async ({ page }) => {
    await page.goto('/prayer');
    await expect(page.getByRole('main').getByText(/Please pray for wisdom and patience/)).toBeVisible();
    await expectAccessible(page, 'Prayer requests');
    for (const tab of ['My list', 'Prayer time']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await expectAccessible(page, `Prayer ${tab}`);
    }
  });

  test('Plans', async ({ page }) => {
    await page.goto('/plans');
    await expect(page.getByRole('link', { name: /The Gospels in 30 Days/ })).toBeVisible();
    await expectAccessible(page, 'My plans');
    await page.getByRole('tab', { name: 'Browse' }).click();
    await expect(page.getByRole('link', { name: /The Bible in a Year/ }).first()).toBeVisible();
    await expectAccessible(page, 'Browse plans');
    await page.getByRole('link', { name: /The Gospels in 30 Days/ }).first().click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Today is day 1')).toBeVisible();
    await expectAccessible(page, 'Plan day');
  });

  test('Settings', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expectAccessible(page, 'Settings');
  });

  test('the log sheet and Me', async ({ page }) => {
    await page.getByRole('button', { name: 'Log time' }).first().click();
    await expect(page.getByRole('dialog', { name: 'Log time' })).toBeVisible();
    await expectAccessible(page, 'Log sheet');
    await page.getByRole('dialog', { name: 'Log time' }).getByRole('button', { name: 'Close' }).click();
    await page.goto('/me');
    await expect(page.getByRole('heading', { name: 'Bible map' })).toBeVisible();
    await expectAccessible(page, 'Me');
  });
});
