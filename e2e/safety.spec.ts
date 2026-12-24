import { expect, test } from '@playwright/test';
import { adminDb, api, createGroup, createUser, ensureAdmin, expectToast, joinGroup, sheet, signedInPage, uniq, waitFor } from './helpers';

test('an unkind note and a troubling meetup can be reported, and an administrator sees what was said', async ({ browser }) => {
  const lea = await createUser('Lea');
  const rude = await createUser('Rude');
  const mia = await createUser('Mia');
  const group = await createGroup(lea, `Safe Group ${uniq()}`);
  await joinGroup(rude, group.code);
  await joinGroup(mia, group.code);
  await api(rude, 'sendNudge', { groupId: group.id, uid: mia.uid, kind: 'cheering', note: 'Nobody likes you.' });
  await api(rude, 'createMeetup', { groupId: group.id, title: 'Come alone', kind: 'in_person', place: 'The old barn', note: '', startsAt: new Date(Date.now() + 2 * 86400_000).toISOString() });

  const m = await signedInPage(browser, mia);
  await m.page.goto('/notifications');
  const row = m.page.getByRole('main').getByRole('listitem').filter({ hasText: 'Nobody likes you.' });
  await row.getByLabel(/^Options for/).click();
  await row.getByRole('button', { name: 'Report this note' }).click();
  await sheet(m.page, 'Report').getByRole('button', { name: 'Send report' }).click();
  await expectToast(m.page, 'Thank you. Someone will take a look.');

  await m.page.goto(`/groups/${group.id}?tab=meetups`);
  const card = m.page.getByRole('list', { name: 'Meetups coming up' }).getByRole('listitem').filter({ hasText: 'Come alone' });
  await card.getByLabel('Options for Come alone').click();
  await expect(card.getByRole('button', { name: 'Cancel meetup' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Report' }).click();
  await sheet(m.page, 'Report').getByRole('button', { name: 'Send report' }).click();
  await expectToast(m.page, 'Thank you. Someone will take a look.');

  // The leader is shown the meetup, and nothing about the private note.
  const l = await signedInPage(browser, lea);
  await l.page.goto(`/groups/${group.id}?tab=reports`);
  await expect(l.page.getByText(/Come alone\s*The old barn/)).toBeVisible();
  await expect(l.page.getByText('Nobody likes you.')).toHaveCount(0);
  await l.page.getByRole('button', { name: 'Remove it' }).click();
  await sheet(l.page, 'Remove this?').getByRole('button', { name: 'Remove' }).click();
  await expectToast(l.page, 'Removed.');
  await expect(card).toHaveCount(0);

  const admin = await ensureAdmin();
  const a = await signedInPage(browser, admin);
  await a.page.goto('/admin?tab=reports');
  const report = a.page.getByRole('listitem').filter({ hasText: 'Nobody likes you.' });
  await expect(report).toContainText(`by ${rude.name}`);
  await report.getByRole('button', { name: 'Remove and resolve' }).click();
  await sheet(a.page, 'Remove this and resolve?').getByRole('button', { name: 'Remove and resolve' }).click();
  await expect(report).toHaveCount(0);
  await m.page.goto('/notifications');
  await expect(m.page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await expect(m.page.getByText('Nobody likes you.')).toHaveCount(0);
  for (const c of [m, l, a]) await c.context.close();
});

test('a licensed translation is reported when shown, compared only on request, and gives way to a built-in one when it runs out', async ({ browser }) => {
  const admin = await ensureAdmin();
  const user = await createUser('Reader');
  await waitFor(() => api(admin, 'adminSetTranslations', { remote: [{ id: 'NIV', name: 'New International Version', copyright: '© Biblica', apiBibleId: 'abc', offlineAllowed: false }] }).then(() => true));
  const { page, context } = await signedInPage(browser, user);
  try {
    const reports: URL[] = [];
    // A build for the emulators reports to its own address, so tests never send made-up reading to API.Bible.
    await context.route('**/__bible-usage?*', async (r) => {
      reports.push(new URL(r.request().url()));
      await r.fulfill({ status: 200, body: '' });
    });
    await page.goto('/read/JHN/3');
    const chapter = page.getByRole('article', { name: 'John chapter 3' });

    // Comparing shows the built-in translations at once and asks for the licensed one only when it is tapped.
    await chapter.getByRole('button', { name: /^Verse 16\. / }).click();
    await page.getByRole('button', { name: 'Compare' }).click();
    const compare = sheet(page, 'John 3:16');
    await expect(compare).toContainText('For God so loved the world');
    await expect(compare).not.toContainText('NIV stand-in text');
    expect(reports).toHaveLength(0);
    await compare.getByRole('button', { name: 'Show the NIV' }).click();
    await expect(compare).toContainText('NIV stand-in text for JHN 3:16.');
    await expect.poll(() => reports.length).toBe(1);
    expect(reports[0]!.searchParams.getAll('t')).toEqual(['stand-in-NIV-JHN.3']);
    // Random ids only: nothing that says who is reading.
    for (const k of ['dId', 'sId']) expect(reports[0]!.searchParams.get(k)).toMatch(/^[0-9a-f-]{36}$/);
    expect([...reports[0]!.searchParams.keys()].sort()).toEqual(['dId', 'sId', 't']);
    expect(reports[0]!.href).not.toContain(user.uid);
    await compare.getByRole('button', { name: 'Close' }).click();

    // Reading in it: each chapter is reported once a visit.
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await page.getByRole('button', { name: /Change translation/ }).click();
    await page.getByRole('dialog').getByText('New International Version').click();
    await expect(chapter).toContainText('NIV stand-in text for JHN 3:1.');
    await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /John 4/ }).click();
    await expect(page.getByRole('article', { name: 'John chapter 4' })).toContainText('NIV stand-in text for JHN 4:1.');
    await expect.poll(() => reports.flatMap((u) => u.searchParams.getAll('t'))).toEqual(['stand-in-NIV-JHN.3', 'stand-in-NIV-JHN.4']);

    // The month runs out: the reader says so and offers the built-in translation; passages elsewhere just use it.
    const month = new Date().toISOString().slice(0, 7);
    await adminDb.doc('adminData/bibleUsage').set({ month, used: 5000, day: new Date().toISOString().slice(0, 10), usedToday: 1, limit: 5000, warned: 0.9 });
    await page.getByRole('navigation', { name: 'Chapters' }).getByRole('button', { name: /John 5/ }).click();
    await expect(page.getByText(/This translation has reached its shared limit for the month/)).toBeVisible();
    await page.goto('/');
    await expect(page.locator('#votd')).toContainText('BSB · NIV is not available just now');
    await page.goto('/read/JHN/5');
    await page.getByRole('button', { name: 'Read in the BSB' }).click();
    await expect(page.getByRole('article', { name: 'John chapter 5' }).getByRole('button', { name: /^Verse 1\. / })).toBeVisible();
  } finally {
    await adminDb.doc('adminData/bibleUsage').delete();
    await api(admin, 'adminSetTranslations', { remote: [] });
    await context.close();
  }
});
