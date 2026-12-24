/**
 * §14.1, §11.2, §15.3: the scheduled jobs. The emulator cannot fire schedules, so the job bodies are imported and
 * run in this process against the emulators, sharing the admin app that helpers.ts initialises. Reminders and the
 * weekly bonus take the moment they run as an argument, so every date here is fixed. The messaging SDK is replaced
 * by a recorder: nothing is ever sent, and the sends that would have happened can be inspected.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NOTIFICATIONS, canonicalTimeZone, defaultSettings, localMinutes, type NotificationPrefs } from '@app/shared';
import { Timestamp, createUser, db, docsOf, exists, get, ids, makeGroup, notifications, resetEmulators, waitFor, type TestUser } from './helpers';
import { pushToDevices } from '../../functions/src/notify';
import { dailyMaintenance, resetAiBudget, sendReminders, weeklyBonuses } from '../../functions/src/scheduled';

const fcm = vi.hoisted(() => ({ sends: [] as { tokens: string[]; data: Record<string, string>; webpush?: { fcmOptions?: { link?: string } } }[], dead: new Set<string>(), refused: new Map<string, string>() }));
vi.mock('firebase-admin/messaging', () => ({
  getMessaging: () => ({
    sendEachForMulticast: async (m: (typeof fcm.sends)[number]) => {
      fcm.sends.push(m);
      // As the real service does: a link that is not a full https address makes the whole message invalid.
      const link = m.webpush?.fcmOptions?.link;
      const badLink = link !== undefined && !link.startsWith('https://');
      return {
        responses: m.tokens.map((t) => {
          const code = badLink ? 'messaging/invalid-argument' : fcm.dead.has(t) ? 'messaging/registration-token-not-registered' : fcm.refused.get(t);
          return code ? { success: false, error: { code } } : { success: true };
        }),
      };
    },
  }),
}));

// The functions code skips push altogether under the emulator. One test below lifts this to reach the recorder.
process.env.FUNCTIONS_EMULATOR = 'true';

const DAY = 86400_000;
const at = (iso: string) => new Date(iso);
const ago = (days: number) => Timestamp.fromMillis(Date.now() - days * DAY);
const types = async (uid: string) => (await notifications(uid)).map((n) => n.type).sort();
const note = (uid: string, id: string) => get(`users/${uid}/notifications/${id}`);

let seq = 0;
/**
 * A person known only by their settings document. The settings trigger (running in the emulator) builds the
 * reminder index from it, exactly as for a real account; this waits until it has.
 */
async function person(timeZone: string, reminderMinutes: number, prefs: Partial<NotificationPrefs> = {}): Promise<string> {
  const uid = `sched_${seq++}`;
  await db.doc(`users/${uid}/private/settings`).set({ ...defaultSettings(timeZone), notifications: { ...DEFAULT_NOTIFICATIONS, reminderMinutes, ...prefs } });
  // The index holds the zone's one canonical name (a zone has several spellings), so the list of zones stays small.
  const zone = canonicalTimeZone(timeZone)!;
  await waitFor(async () => expect(await get(`reminders/${uid}`)).toMatchObject({ timeZone: zone, slot: Math.floor(reminderMinutes / 15) * 15 }));
  await waitFor(async () => expect((await get('adminData/timezones'))?.zones).toContain(zone));
  return uid;
}

beforeAll(async () => {
  await resetEmulators();
});

describe('sendReminders', () => {
  it('reminds the people whose own local reminder time falls in this 15-minute window, and nobody else', async () => {
    // 12:00 UTC on Tuesday 10 March 2026 is 07:00 in Chicago (daylight time) and 17:30 in Kolkata.
    const when = at('2026-03-10T12:00:00Z');
    const chicago700 = await person('America/Chicago', 7 * 60);
    const chicago710 = await person('America/Chicago', 7 * 60 + 10);
    const chicago715 = await person('America/Chicago', 7 * 60 + 15);
    const kolkata1730 = await person('Asia/Kolkata', 17 * 60 + 30);
    const utc700 = await person('UTC', 7 * 60);
    const utcNoon = await person('UTC', 12 * 60);
    await db.doc(`users/${chicago700}/devices/d1`).set({ token: 'tok-emulator', platform: 'test', updatedAt: Timestamp.now() });
    // A zone nobody can be in must not stop the run.
    await db.doc('adminData/timezones').update({ zones: ['Nowhere/Nothing', ...((await get('adminData/timezones'))!.zones as string[])] });

    await sendReminders(when);
    for (const uid of [chicago700, chicago710, kolkata1730, utcNoon]) expect(await types(uid)).toEqual(['reminder']);
    for (const uid of [chicago715, utc700]) expect(await types(uid)).toEqual([]);

    // The in-app record: one document under a fixed id, unread, pointing at the reader, in words that invite.
    const [n] = await notifications(chicago700);
    expect(Object.keys(n!).sort()).toEqual(['body', 'createdAt', 'id', 'link', 'read', 'title', 'type']);
    expect(n).toMatchObject({ id: 'daily', type: 'reminder', link: '/read', read: false });
    expect(n!.createdAt).toBeInstanceOf(Timestamp);
    expect(n!.title.length).toBeGreaterThan(0);
    expect(`${n!.title} ${n!.body}`).not.toMatch(/streak|miss|broke|behind|forgot|haven.t/i);
    // The day is the person's own: still the 10th in Chicago.
    expect(await get(`reminders/${chicago700}`)).toMatchObject({ lastSent: '2026-03-10', slot: 420, timeZone: 'America/Chicago' });
    expect((await get(`reminders/${chicago715}`))!.lastSent).toBeUndefined();

    // Later in the same window nothing new happens; the next window picks up 07:15.
    await sendReminders(at('2026-03-10T12:14:59Z'));
    expect(await types(chicago715)).toEqual([]);
    await sendReminders(at('2026-03-10T12:15:00Z'));
    expect(await types(chicago715)).toEqual(['reminder']);
    expect(await types(utc700)).toEqual([]);
    // Under the emulator a registered device changes nothing: no push is attempted.
    expect(fcm.sends).toEqual([]);
  });

  it('reminds a person once a day, however often the job runs', async () => {
    const uid = await person('UTC', 3 * 60);
    await sendReminders(at('2026-03-11T03:00:00Z'));
    expect(await types(uid)).toEqual(['reminder']);
    expect((await get(`reminders/${uid}`))!.lastSent).toBe('2026-03-11');
    await db.doc(`users/${uid}/notifications/daily`).update({ read: true });
    const first = (await note(uid, 'daily'))!.createdAt as Timestamp;

    // A retry, and a second run inside the window: the record is not written again.
    await sendReminders(at('2026-03-11T03:00:00Z'));
    await sendReminders(at('2026-03-11T03:07:00Z'));
    expect(await note(uid, 'daily')).toMatchObject({ read: true });
    expect(((await note(uid, 'daily'))!.createdAt as Timestamp).isEqual(first)).toBe(true);

    // The next day there is a new reminder, in the same place in the list rather than a second entry.
    await sendReminders(at('2026-03-12T03:00:00Z'));
    expect(await ids(`users/${uid}/notifications`)).toEqual(['daily']);
    expect(await note(uid, 'daily')).toMatchObject({ read: false });
    expect((await get(`reminders/${uid}`))!.lastSent).toBe('2026-03-12');
  });

  it('a settings change after today’s reminder does not earn a second one', async () => {
    const uid = await person('UTC', 4 * 60);
    await sendReminders(at('2026-03-13T04:00:00Z'));
    expect((await get(`reminders/${uid}`))!.lastSent).toBe('2026-03-13');
    await db.doc(`users/${uid}/notifications/daily`).update({ read: true });
    // They move their reminder to a later slot the same day. The index entry is updated, not started afresh.
    await db.doc(`users/${uid}/private/settings`).update({ 'notifications.reminderMinutes': 5 * 60 });
    await waitFor(async () => expect(await get(`reminders/${uid}`)).toMatchObject({ slot: 300 }));
    expect((await get(`reminders/${uid}`))!.lastSent).toBe('2026-03-13');
    await sendReminders(at('2026-03-13T05:00:00Z'));
    expect(await note(uid, 'daily')).toMatchObject({ read: true });
    // The next day, at the new time, they are reminded as usual.
    await sendReminders(at('2026-03-14T05:00:00Z'));
    expect(await note(uid, 'daily')).toMatchObject({ read: false });
  });

  it('walks only real zones under their own names, whatever the list holds', async () => {
    const uid = await person('UTC', 6 * 60);
    // Entries as older data or a made-up setting could have left them: another spelling of a zone, and no zone at all.
    await db.doc('reminders/spelled').set({ timeZone: 'utc', slot: 360, updatedAt: Timestamp.now() });
    await db.doc('reminders/invented').set({ timeZone: 'Mars/Olympus_Mons', slot: 360, updatedAt: Timestamp.now() });
    for (const id of ['spelled', 'invented']) await db.doc(`users/${id}/private/settings`).set({ ...defaultSettings('UTC'), notifications: { ...DEFAULT_NOTIFICATIONS, reminderMinutes: 360 } });
    // The settings trigger puts both back under UTC; set them wrong again once it has, so the job is what is tested.
    await waitFor(async () => expect(await get('reminders/invented')).toMatchObject({ timeZone: 'UTC' }));
    await waitFor(async () => expect(await get('reminders/spelled')).toMatchObject({ timeZone: 'UTC' }));
    await db.doc('reminders/spelled').update({ timeZone: 'utc' });
    await db.doc('reminders/invented').update({ timeZone: 'Mars/Olympus_Mons' });
    const zones = (await get('adminData/timezones'))!.zones as string[];
    await db.doc('adminData/timezones').update({ zones: ['utc', 'Mars/Olympus_Mons', '+06:00', ...zones] });
    await sendReminders(at('2026-03-15T06:00:00Z'));
    expect(await types(uid)).toEqual(['reminder']);
    expect(await types('spelled')).toEqual([]);
    expect(await types('invented')).toEqual([]);
    await db.doc('adminData/timezones').update({ zones });
    for (const id of ['spelled', 'invented']) await db.recursiveDelete(db.doc(`users/${id}`)).then(() => db.doc(`reminders/${id}`).delete());
  });

  it('skips the daily reminder for someone who has already read today, by their own calendar', async () => {
    // 12:00 UTC on the 10th is 01:00 on the 11th in Auckland.
    const when = at('2026-03-10T12:00:00Z');
    const readToday = await person('Pacific/Auckland', 60);
    const readYesterday = await person('Pacific/Auckland', 60);
    const neverRead = await person('Pacific/Auckland', 60);
    await db.doc(`users/${readToday}/private/stats`).set({ lastActive: '2026-03-11' });
    await db.doc(`users/${readYesterday}/private/stats`).set({ lastActive: '2026-03-10' });
    await sendReminders(when);
    expect(await types(readToday)).toEqual([]);
    expect(await types(readYesterday)).toEqual(['reminder']);
    expect(await types(neverRead)).toEqual(['reminder']);
    expect((await get(`reminders/${readYesterday}`))!.lastSent).toBe('2026-03-11');
  });

  it('sends only what the person switched on', async () => {
    const when = at('2026-03-13T04:30:00Z');
    const verseOnly = await person('UTC', 4 * 60 + 30, { dailyReminder: false, planReminder: false, verseOfDay: true });
    const both = await person('UTC', 4 * 60 + 30, { verseOfDay: true });
    const nothing = await person('UTC', 4 * 60 + 30);
    await db.doc(`users/${nothing}/private/settings`).update({ 'notifications.dailyReminder': false, 'notifications.planReminder': false, 'notifications.partners': false });
    await waitFor(async () => !(await exists(`reminders/${nothing}`)));
    // An index entry left behind for someone with no settings is cleared instead of being retried forever.
    await db.doc('reminders/sched_ghost').set({ timeZone: 'UTC', slot: 4 * 60 + 30 });

    await sendReminders(when);
    expect(await types(verseOnly)).toEqual(['votd']);
    expect(await types(both)).toEqual(['reminder', 'votd']);
    expect(await types(nothing)).toEqual([]);
    expect(await exists('reminders/sched_ghost')).toBe(false);
    // The verse of the day is a reference to open, never the text itself.
    const votd = (await note(verseOnly, 'votd'))!;
    expect(votd).toMatchObject({ type: 'votd', title: 'Verse of the day', read: false });
    expect(votd.body).toMatch(/^[1-3]? ?[A-Z][A-Za-z. ]+ \d+:\d+(-\d+)?$/);
  });

  it('reminds about today’s plan reading in place of the general reminder, until that day is done', async () => {
    const when = at('2026-03-14T05:00:00Z');
    const enrol = (uid: string, id: string, over: Record<string, unknown> = {}) =>
      db.doc(`users/${uid}/enrollments/${id}`).set({ planId: 'b_gospels-30', planTitle: 'The Gospels in 30 Days', planEmoji: '👣', revision: null, dayCount: 30, startDate: '2026-03-12', groupId: null, runId: null, completedDays: [1, 2], finishedAt: null, createdAt: Timestamp.now(), ...over });
    const [open, done, doneAndRead, finished, notStarted, over, planOff] = await Promise.all(Array.from({ length: 7 }, (_, i) => person('UTC', 5 * 60, i === 6 ? { planReminder: false } : {})));
    await enrol(open!, 'e1');
    await enrol(done!, 'e1', { completedDays: [1, 2, 3] });
    await enrol(doneAndRead!, 'e1', { completedDays: [1, 2, 3] });
    await db.doc(`users/${doneAndRead}/private/stats`).set({ lastActive: '2026-03-14' });
    await enrol(finished!, 'e1', { completedDays: [1, 2], finishedAt: Timestamp.now() });
    await enrol(notStarted!, 'e1', { startDate: '2026-03-15', completedDays: [] });
    await enrol(over!, 'e1', { startDate: '2026-01-01', completedDays: [] });
    await enrol(planOff!, 'e1');

    await sendReminders(when);
    expect(await types(open!)).toEqual(['plan_reminder']);
    const n = (await note(open!, 'plan_e1'))!;
    expect(n).toMatchObject({ type: 'plan_reminder', title: 'The Gospels in 30 Days: day 3', link: '/plans/run/e1', read: false });
    expect(n.body).toMatch(/^Today's reading: [1-3]? ?[A-Z][a-z]+\.? \d+/);
    // Today's reading is done: nothing more about the plan, and the general reminder only if they have not read.
    expect(await types(done!)).toEqual(['reminder']);
    expect(await types(doneAndRead!)).toEqual([]);
    for (const uid of [finished!, notStarted!, over!, planOff!]) expect(await types(uid)).toEqual(['reminder']);
  });

  it('adds the group digest and prayer list reminders for those who want them', async () => {
    const when = at('2026-03-17T06:00:00Z'); // a Tuesday
    const digest = await person('UTC', 6 * 60, { dailyReminder: false, planReminder: false, groupDigest: true });
    const quiet = await person('UTC', 6 * 60, { dailyReminder: false, planReminder: false, groupDigest: true });
    const single = await person('UTC', 6 * 60, { dailyReminder: false, planReminder: false, groupDigest: true, prayer: false });
    const entry = (uid: string, id: string, authorUid: string, hoursBefore: number, groupIds: string[]) => db.doc(`users/${uid}/feed/${id}`).set({ postId: id, authorUid, createdAt: Timestamp.fromMillis(when.getTime() - hoursBefore * 3600_000), groupIds, churchIds: [], friends: false });
    await entry(digest, 'p1', 'someone', 2, ['g1']);
    await entry(digest, 'p2', 'another', 23, ['g1', 'g2']);
    await entry(digest, 'own', digest, 1, ['g1']); // their own post
    await entry(digest, 'friend', 'someone', 1, []); // shared with friends, not a group
    await entry(digest, 'old', 'someone', 25, ['g1']); // before yesterday's digest
    await entry(quiet, 'old', 'someone', 30, ['g1']);
    await entry(single, 'p1', 'someone', 5, ['g1']);

    const item = (uid: string, id: string, remind: string, created: string, done = false) => db.doc(`users/${uid}/prayerList/${id}`).set({ text: 'For my neighbour', requestId: null, remind, done, createdAt: Timestamp.fromDate(at(created)) });
    for (const uid of [digest, single]) {
      await item(uid, 'daily', 'daily', '2026-03-01T10:00:00Z');
      await item(uid, 'weeklyDue', 'weekly', '2026-03-03T10:00:00Z'); // added on a Tuesday
      await item(uid, 'weeklyOther', 'weekly', '2026-03-04T10:00:00Z'); // added on a Wednesday
      await item(uid, 'done', 'daily', '2026-03-01T10:00:00Z', true);
      await item(uid, 'none', 'none', '2026-03-03T10:00:00Z');
    }
    await item(quiet, 'weeklyOther', 'weekly', '2026-03-04T10:00:00Z');

    await sendReminders(when);
    expect(await types(digest)).toEqual(['digest', 'prayer_reminder']);
    // Counts only: the digest never says who posted.
    expect(await note(digest, 'digest')).toMatchObject({ title: 'From your groups', body: 'There are 2 new posts since yesterday.', link: '/', read: false });
    expect(await note(digest, 'prayer_list')).toMatchObject({ type: 'prayer_reminder', body: '2 items on your prayer list are waiting.', link: '/prayer?tab=list' });
    expect(await types(quiet)).toEqual([]);
    expect(await types(single)).toEqual(['digest']);
    expect(await note(single, 'digest')).toMatchObject({ body: 'There is 1 new post since yesterday.' });
  });

  it('pushes to the person’s devices, prunes tokens the service rejects, and keeps quiet hours', async () => {
    const when = at('2026-03-18T02:00:00Z');
    // Quiet hours are judged by the clock at the moment of sending, so these windows are built around now.
    const m = localMinutes(new Date(), 'UTC');
    const wrap = (x: number) => ((x % 1440) + 1440) % 1440;
    const awake = await person('UTC', 2 * 60, { quietStart: wrap(m + 600), quietEnd: wrap(m + 720) });
    const resting = await person('UTC', 2 * 60, { quietStart: wrap(m - 120), quietEnd: wrap(m + 120) });
    const noDevice = await person('UTC', 2 * 60);
    const device = (uid: string, id: string, token: string) => db.doc(`users/${uid}/devices/${id}`).set({ token, platform: 'test', updatedAt: Timestamp.now() });
    await device(awake, 'phone', 'tok-live');
    await device(awake, 'oldLaptop', 'tok-dead');
    await device(resting, 'phone', 'tok-resting');
    fcm.dead.add('tok-dead');
    fcm.sends.length = 0;

    process.env.FUNCTIONS_EMULATOR = '';
    try {
      await sendReminders(when);
    } finally {
      process.env.FUNCTIONS_EMULATOR = 'true';
    }
    // One message to both of the person's devices, carrying the same words as the in-app record.
    expect(fcm.sends).toHaveLength(1);
    const record = (await note(awake, 'daily'))!;
    expect([...fcm.sends[0]!.tokens].sort()).toEqual(['tok-dead', 'tok-live']);
    expect(fcm.sends[0]!.data).toEqual({ title: record.title, body: record.body, link: '/read', tag: 'daily' });
    // The rejected token is gone; the working one stays.
    expect(await ids(`users/${awake}/devices`)).toEqual(['phone']);
    // In quiet hours the reminder waits in the list without a push. With no device there is only the list.
    expect(await types(resting)).toEqual(['reminder']);
    expect(await ids(`users/${resting}/devices`)).toEqual(['phone']);
    expect(await types(noDevice)).toEqual(['reminder']);
  });
});

describe('weeklyBonuses', () => {
  const MONDAY = at('2026-03-09T12:05:00Z');
  const WEEK = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08'];
  let members: TestUser[];

  const active = async (gid: string, days: Record<string, TestUser[]>) => {
    for (const [date, who] of Object.entries(days)) await db.doc(`groups/${gid}/internal/${date}`).set({ members: Object.fromEntries(who.map((u) => [u.uid, { active: true, seconds: 600, chapters: 1, sessions: 1, nt: [] }])) });
  };
  const bonusPosts = async (gid: string) => (await db.collection('posts').where('groupIds', 'array-contains', gid).get()).docs.map((d) => d.data()).filter((p) => String(p.text).startsWith('Weekly bonus'));

  beforeAll(async () => {
    members = await Promise.all(['Ada Steady', 'Ben Daily', 'Cy Sometimes', 'Di Away'].map((name) => createUser({ name })));
  });

  it('awards last week’s bonus on Monday in the group’s time zone, once', async () => {
    const [ada, ben, cy, di] = members as [TestUser, TestUser, TestUser, TestUser];
    const g = await makeGroup(ada, [ben, cy, di]);
    // Ada read on four days and Ben on all seven. Cy read on three days of the week, plus one day either side of it.
    await active(g.id, {
      '2026-03-01': [cy],
      [WEEK[0]!]: [ada, ben, cy],
      [WEEK[1]!]: [ada, ben, cy],
      [WEEK[2]!]: [ada, ben, cy],
      [WEEK[3]!]: [ada, ben],
      [WEEK[4]!]: [ben],
      [WEEK[5]!]: [ben],
      [WEEK[6]!]: [ben],
      '2026-03-09': [cy],
    });
    const before = (await get(`groups/${g.id}`))!;
    expect(before).toMatchObject({ xp: 0, level: 1, memberCount: 4 });

    // Sunday night and Tuesday are not the day.
    await weeklyBonuses(at('2026-03-08T23:55:00Z'));
    await weeklyBonuses(at('2026-03-10T00:05:00Z'));
    expect(await exists(`groups/${g.id}/internal/week_2026-03-02`)).toBe(false);
    expect((await get(`groups/${g.id}`))!.xp).toBe(0);

    await weeklyBonuses(MONDAY);
    // Two of four members were steady: round(200 * 2 / 4).
    expect(await get(`groups/${g.id}/internal/week_2026-03-02`)).toMatchObject({ steady: 2, bonus: 100 });
    expect(await get(`groups/${g.id}`)).toMatchObject({ xp: 100, level: 1 });
    const posts = await bonusPosts(g.id);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ kind: 'group_event', authorUid: 'system', groupIds: [g.id] });
    expect(posts[0]!.text).toContain('2 of 4 members');
    expect(posts[0]!.text).toContain('+100 XP');
    // A count, never who.
    for (const u of members) expect(posts[0]!.text).not.toContain(u.name.split(' ')[0]);

    // The job runs every hour of that Monday, and may be retried: nothing is added twice.
    const marker = await get(`groups/${g.id}/internal/week_2026-03-02`);
    await weeklyBonuses(MONDAY);
    await weeklyBonuses(at('2026-03-09T13:05:00Z'));
    await weeklyBonuses(at('2026-03-09T23:05:00Z'));
    expect((await get(`groups/${g.id}`))!.xp).toBe(100);
    expect(await bonusPosts(g.id)).toHaveLength(1);
    expect(await get(`groups/${g.id}/internal/week_2026-03-02`)).toEqual(marker);

    // The Monday after a week in which nobody was steady: the week is closed with nothing added.
    await weeklyBonuses(at('2026-03-16T00:05:00Z'));
    expect(await get(`groups/${g.id}/internal/week_2026-03-09`)).toMatchObject({ steady: 0, bonus: 0 });
    expect((await get(`groups/${g.id}`))!.xp).toBe(100);
    expect(await bonusPosts(g.id)).toHaveLength(1);
  });

  it('goes by each group’s own Monday, and gives nothing to a group of one', async () => {
    const [ada, ben] = members as [TestUser, TestUser, TestUser, TestUser];
    const auckland = await makeGroup(ada, [ben], { timeZone: 'Pacific/Auckland' });
    const utc = await makeGroup(ada, [ben]);
    const solo = await makeGroup(ben);
    const everyDay = (who: TestUser[]) => Object.fromEntries(WEEK.map((d) => [d, who]));
    await active(auckland.id, everyDay([ada, ben]));
    await active(utc.id, everyDay([ada, ben]));
    await active(solo.id, everyDay([ben]));

    // 12:00 UTC on Sunday the 8th is already 01:00 on Monday the 9th in Auckland.
    await weeklyBonuses(at('2026-03-08T12:00:00Z'));
    expect(await get(`groups/${auckland.id}`)).toMatchObject({ xp: 200 });
    expect(await get(`groups/${auckland.id}/internal/week_2026-03-02`)).toMatchObject({ steady: 2, bonus: 200 });
    expect((await get(`groups/${utc.id}`))!.xp).toBe(0);
    expect(await exists(`groups/${utc.id}/internal/week_2026-03-02`)).toBe(false);

    await weeklyBonuses(MONDAY);
    expect((await get(`groups/${utc.id}`))!.xp).toBe(200);
    // By then it is Tuesday in Auckland, and the week there is already closed: no second award.
    expect((await get(`groups/${auckland.id}`))!.xp).toBe(200);
    expect(await bonusPosts(auckland.id)).toHaveLength(1);
    // Groups need two members to earn XP.
    expect((await get(`groups/${solo.id}`))!.xp).toBe(0);
    expect(await bonusPosts(solo.id)).toEqual([]);
  });
});

describe('dailyMaintenance', () => {
  let author: TestUser, mate: TestUser;
  let gid: string;
  let code: string;
  const ask = async (text: string) => (await author.call<{ id: string }>('createPrayer', { text, audience: { groupIds: [gid], churchIds: [], friends: false }, anonymous: false })).id;
  const req = (id: string) => get(`prayerRequests/${id}`);

  beforeAll(async () => {
    [author, mate] = await Promise.all([createUser({ name: 'Priya Author' }), createUser({ name: 'Mate' })]);
    const g = await makeGroup(author, [mate]);
    gid = g.id;
    code = g.inviteCode;
  });

  it('asks before archiving a quiet prayer request, and archives only after the author has had their week', async () => {
    const [fresh, quiet, warned, overdue, answered, renewed] = await Promise.all(['Fresh', 'Quiet for 54 days', 'Warned a week ago', 'Never warned', 'Answered long ago', 'To be renewed'].map(ask));
    await db.doc(`prayerRequests/${fresh}`).update({ lastActivityAt: ago(10) });
    await db.doc(`prayerRequests/${quiet}`).update({ lastActivityAt: ago(54) });
    await db.doc(`prayerRequests/${warned}`).update({ lastActivityAt: ago(61), archiveWarnedAt: ago(7.5) });
    await db.doc(`prayerRequests/${overdue}`).update({ lastActivityAt: ago(75) });
    await author.call('markPrayerAnswered', { id: answered!, note: '', celebrate: false });
    await db.doc(`prayerRequests/${answered}`).update({ lastActivityAt: ago(90) });
    await db.doc(`prayerRequests/${renewed}`).update({ lastActivityAt: ago(55) });

    await dailyMaintenance();
    expect((await req(fresh!))!.status).toBe('active');
    expect((await req(fresh!))!.archiveWarnedAt).toBeUndefined();
    expect(await exists(`users/${author.uid}/notifications/arch_${fresh}`)).toBe(false);

    // Seven days to go: the author is asked, and nothing else changes.
    expect((await req(quiet!))!.status).toBe('active');
    expect((await req(quiet!))!.archiveWarnedAt).toBeInstanceOf(Timestamp);
    expect(await note(author.uid, `arch_${quiet}`)).toMatchObject({ type: 'prayer_archive', title: 'Still praying about this?', link: `/prayer/${quiet}`, read: false });
    expect(await exists(`users/${mate.uid}/notifications/arch_${quiet}`)).toBe(false);

    // Asked a week ago and not renewed: archived, in every list that shows it.
    expect((await req(warned!))!.status).toBe('archived');
    expect(await get(`groups/${gid}/prayers/${warned}`)).toMatchObject({ status: 'archived' });
    expect(await get(`users/${mate.uid}/prayerFeed/${warned}`)).toMatchObject({ status: 'archived' });
    expect(await get(`users/${author.uid}/prayerFeed/${warned}`)).toMatchObject({ status: 'archived', mine: true });

    // Long overdue but never asked (the job was not running): asked first, not archived.
    expect((await req(overdue!))!.status).toBe('active');
    expect(await note(author.uid, `arch_${overdue}`)).toMatchObject({ type: 'prayer_archive' });
    expect((await req(answered!))!.status).toBe('answered');
    expect(await exists(`users/${author.uid}/notifications/arch_${answered}`)).toBe(false);

    // The next run does not ask again, and does not archive what it asked about only yesterday.
    await db.doc(`users/${author.uid}/notifications/arch_${quiet}`).update({ read: true });
    await author.call('updatePrayer', { id: renewed!, renew: true });
    await dailyMaintenance();
    expect(await note(author.uid, `arch_${quiet}`)).toMatchObject({ read: true });
    expect((await req(quiet!))!.status).toBe('active');
    expect((await req(overdue!))!.status).toBe('active');
    expect(await get(`groups/${gid}/prayers/${overdue}`)).toMatchObject({ status: 'active' });
    // Renewing keeps a request open and clears the question.
    expect((await req(renewed!))!.status).toBe('active');
    expect((await req(renewed!))!.archiveWarnedAt).toBeUndefined();

    // Once the week is up, the long-overdue request goes too.
    await db.doc(`prayerRequests/${overdue}`).update({ archiveWarnedAt: ago(7.5) });
    await dailyMaintenance();
    expect((await req(overdue!))!.status).toBe('archived');
    expect((await req(renewed!))!.status).toBe('active');
  });

  it('prunes device tokens, notifications, rate limits and nudges that are past their time', async () => {
    const u = author.uid;
    const device = (id: string, days: number) => db.doc(`users/${u}/devices/${id}`).set({ token: `tok-${id}`, platform: 'test', updatedAt: ago(days) });
    await device('stale', 271);
    await device('ageing', 269);
    await device('current', 0);
    await db.doc(`users/${mate.uid}/devices/stale`).set({ token: 'tok-mate', platform: 'test', updatedAt: ago(400) });
    const notice = (id: string, days: number) => db.doc(`users/${u}/notifications/${id}`).set({ type: 'reminder', title: 't', body: 'b', link: '/', read: true, createdAt: ago(days) });
    await notice('ancient', 91);
    await notice('recent', 89);
    const later = Timestamp.fromMillis(Date.now() + 3600_000);
    const earlier = Timestamp.fromMillis(Date.now() - 3600_000);
    await db.doc('rateLimits/sched_expired').set({ n: 3, expiresAt: earlier });
    await db.doc('rateLimits/sched_live').set({ n: 3, expiresAt: later });
    await db.doc('nudges/sched_expired').set({ from: u, to: mate.uid, expiresAt: earlier });
    await db.doc('nudges/sched_live').set({ from: u, to: mate.uid, expiresAt: later });

    await dailyMaintenance();
    expect(await ids(`users/${u}/devices`)).toEqual(['ageing', 'current']);
    expect(await ids(`users/${mate.uid}/devices`)).toEqual([]);
    expect(await exists(`users/${u}/notifications/ancient`)).toBe(false);
    expect(await exists(`users/${u}/notifications/recent`)).toBe(true);
    expect(await exists('rateLimits/sched_expired')).toBe(false);
    expect(await exists('rateLimits/sched_live')).toBe(true);
    expect(await exists('nudges/sched_expired')).toBe(false);
    expect(await exists('nudges/sched_live')).toBe(true);
  });

  it('removes invites that lead nowhere and records the day’s numbers for the admin page', async () => {
    const live = `invites/${code.toLowerCase()}`;
    expect(await get(live)).toMatchObject({ kind: 'group', id: gid });
    await db.doc('invites/schedgonegroup').set({ kind: 'group', id: 'no_such_group', createdAt: Timestamp.now() });
    await db.doc('invites/schedgonechurch').set({ kind: 'church', id: 'no_such_church', createdAt: Timestamp.now() });

    await dailyMaintenance();
    expect(await exists(live)).toBe(true);
    expect(await exists('invites/schedgonegroup')).toBe(false);
    expect(await exists('invites/schedgonechurch')).toBe(false);

    const day = new Date().toISOString().slice(0, 10);
    const groups = (await db.collection('groups').count().get()).data().count;
    const users = (await db.collection('users').count().get()).data().count;
    const metrics = (await get('adminData/metrics'))!;
    expect(metrics.latest).toMatchObject({ day, groups, users, churches: 0 });
    expect(await get(`adminData/metrics/days/${day}`)).toMatchObject({ day, groups, users });
    // Running it again the same day replaces the row instead of adding one.
    await dailyMaintenance();
    expect((await docsOf('adminData/metrics/days')).filter((d) => d.id === day)).toHaveLength(1);
  });
});

describe('resetAiBudget', () => {
  it('starts the month’s spend again and leaves the switch and the budget alone', async () => {
    await db.doc('config/ai').set({ enabled: false, monthlyBudgetUsd: 40, month: '2026-01', spentUsd: 39.5 });
    await resetAiBudget();
    const month = new Date().toISOString().slice(0, 7);
    expect(await get('config/ai')).toEqual({ enabled: false, monthlyBudgetUsd: 40, month, spentUsd: 0 });
    await resetAiBudget();
    expect(await get('config/ai')).toEqual({ enabled: false, monthlyBudgetUsd: 40, month, spentUsd: 0 });

    // With no settings yet it writes only the count, so the defaults for the switch and the budget still apply.
    await db.doc('config/ai').delete();
    await resetAiBudget();
    expect(await get('config/ai')).toEqual({ month, spentUsd: 0 });
  });

  it('a refusal that is not about the token never costs someone their registration', async () => {
    const uid = await person('UTC', 3 * 60);
    const device = (id: string, token: unknown) => db.doc(`users/${uid}/devices/${id}`).set({ token, platform: 'test', updatedAt: Timestamp.now() });
    await device('a-empty', ''); // no token stored: skipped, and must not shift which device an answer belongs to
    await device('b-badRequest', 'tok-bad-request');
    await device('c-busy', 'tok-busy');
    await device('d-gone', 'tok-gone');
    await device('e-fine', 'tok-fine');
    fcm.refused.set('tok-bad-request', 'messaging/invalid-argument');
    fcm.refused.set('tok-busy', 'messaging/server-unavailable');
    fcm.dead.add('tok-gone');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.FUNCTIONS_EMULATOR = '';
    let result;
    let logged: string;
    try {
      result = await pushToDevices(uid, { type: 'nudge', title: 'Ruth is cheering you on', body: 'Keep going.', link: '/groups/g1', tag: 't' });
      logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    } finally {
      process.env.FUNCTIONS_EMULATOR = 'true';
      warn.mockRestore();
    }
    expect(result).toEqual({ devices: 4, delivered: 1 });
    expect(await ids(`users/${uid}/devices`)).toEqual(['a-empty', 'b-badRequest', 'c-busy', 'e-fine']);
    // The failure is on record, without the words of the message or the tokens.
    expect(JSON.parse(logged)).toEqual({ event: 'push_failed', type: 'nudge', devices: 4, failed: { 'messaging/invalid-argument': 1, 'messaging/server-unavailable': 1, 'messaging/registration-token-not-registered': 1 } });
    // Where to go is carried as data for the service worker, never as a web link the service would refuse.
    expect(fcm.sends.at(-1)!.data.link).toBe('/groups/g1');
    expect(fcm.sends.at(-1)!.webpush?.fcmOptions).toBeUndefined();
  });
});
