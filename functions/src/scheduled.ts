/** Scheduled work: reminders, the weekly group bonus, and housekeeping (§14.1, §15.3). */
import { canonicalTimeZone, diffDays, formatRanges, localMinutes, parseRangeId, toLocalDate, verseOfDay, weekdayIndex, withSettingsDefaults, type Enrollment, type Group, type UserSettings, type UserStats, type VerseRange } from '@app/shared';
import { FieldValue, Timestamp, db, deleteQuery, now } from './core';
import { computeMetrics } from './admin';
import { refreshChurchStats } from './churches';
import { awardWeeklyBonus } from './groupProgress';
import { removeOldMeetups } from './meetups';
import { notify } from './notify';
import { planDayFor } from './plans';
import { archiveQuietPrayers } from './prayer';

const SLOT = 15;

/**
 * Trigger body for users/{uid}/private/settings and users/{uid}/prayerList/{id}: keeps the small reminder index in
 * step with the user's choices. It reads the settings as they are now, in a transaction with the write, so events
 * that arrive late or out of order (or while an account is being deleted) cannot leave a stale entry behind.
 */
export async function syncReminderIndex(uid: string) {
  const ref = db.doc(`reminders/${uid}`);
  const timeZone = await db.runTransaction(async (tx) => {
    const raw = (await tx.get(db.doc(`users/${uid}/private/settings`))).data() as UserSettings | undefined;
    if (!raw) return void tx.delete(ref);
    const s = withSettingsDefaults(raw);
    const n = s.notifications;
    let wants = n.dailyReminder || n.verseOfDay || n.planReminder || n.groupDigest || n.partners;
    // Someone whose only reminder is for items on their prayer list is reminded too.
    if (!wants && n.prayer) {
      const items = await tx.get(db.collection(`users/${uid}/prayerList`).where('done', '==', false).limit(200));
      wants = items.docs.some((d) => d.data().remind === 'daily' || d.data().remind === 'weekly');
    }
    if (!wants) return void tx.delete(ref);
    // The zone is the client's word. Only a real IANA zone is indexed, under its one canonical name, so the list of
    // zones the reminder job walks cannot be grown by inventing names. Anything else is treated as UTC, as elsewhere.
    const zone = canonicalTimeZone(s.timeZone) ?? 'UTC';
    // Merged, so `lastSent` survives: saving settings must not earn a second reminder on the same day.
    tx.set(ref, { timeZone: zone, slot: Math.floor(n.reminderMinutes / SLOT) * SLOT, updatedAt: now() }, { merge: true });
    return zone;
  });
  if (timeZone) await db.doc('adminData/timezones').set({ zones: FieldValue.arrayUnion(timeZone) }, { merge: true });
}

const fmt = (ids: string[]) => formatRanges(ids.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null), { short: true });

async function remindUser(uid: string, when: Date) {
  const [settingsSnap, statsSnap] = await Promise.all([db.doc(`users/${uid}/private/settings`).get(), db.doc(`users/${uid}/private/stats`).get()]);
  if (!settingsSnap.exists) return void (await db.doc(`reminders/${uid}`).delete());
  const s = withSettingsDefaults(settingsSnap.data() as UserSettings);
  const n = s.notifications;
  const today = toLocalDate(when, s.timeZone);
  // One reminder run per user per day, even if the job is retried or two runs overlap.
  const index = db.doc(`reminders/${uid}`);
  const first = await db.runTransaction(async (tx) => {
    const cur = await tx.get(index);
    if (!cur.exists || cur.data()!.lastSent === today) return false;
    tx.update(index, { lastSent: today });
    return true;
  });
  if (!first) return;
  const stats = statsSnap.data() as UserStats | undefined;
  const activeToday = stats?.lastActive === today;

  let planSent = false;
  if (n.planReminder) {
    const enrollments = await db.collection(`users/${uid}/enrollments`).where('finishedAt', '==', null).limit(10).get();
    for (const doc of enrollments.docs) {
      const e = doc.data() as Enrollment;
      const day = diffDays(e.startDate, today) + 1;
      if (day < 1 || day > e.dayCount || e.completedDays.includes(day)) continue;
      const d = await planDayFor(e, day);
      await notify(uid, { type: 'plan_reminder', title: `${e.planTitle}: day ${day}`, body: d?.passages.length ? `Today's reading: ${fmt(d.passages)}` : (d?.title || 'Today’s reading is ready when you are.'), link: `/plans/run/${doc.id}`, pref: 'planReminder', optIn: true, tag: `plan_${doc.id}` });
      planSent = true;
    }
  }
  if (n.dailyReminder && !activeToday && !planSent) {
    await notify(uid, { type: 'reminder', title: 'A few minutes in the Word?', body: 'Your Bible is ready whenever you are.', link: '/read', pref: 'dailyReminder', optIn: true, tag: 'daily' });
  }
  if (n.verseOfDay) {
    const r = parseRangeId(verseOfDay(today));
    if (r) await notify(uid, { type: 'votd', title: 'Verse of the day', body: fmt([verseOfDay(today)]), link: '/?votd=1', pref: 'verseOfDay', optIn: true, tag: 'votd' });
  }
  if (n.groupDigest) {
    const since = Timestamp.fromMillis(when.getTime() - 86400_000);
    const recent = await db.collection(`users/${uid}/feed`).where('createdAt', '>', since).limit(50).get();
    const count = recent.docs.filter((d) => d.data().authorUid !== uid && (d.data().groupIds ?? []).length).length;
    if (count > 0) await notify(uid, { type: 'digest', title: 'From your groups', body: count === 1 ? 'There is 1 new post since yesterday.' : `There are ${count} new posts since yesterday.`, link: '/', pref: 'groupDigest', optIn: true, tag: 'digest' });
  }
  // Personal prayer list reminders: daily items every day, weekly items on the weekday they were added.
  if (n.prayer) {
    const items = await db.collection(`users/${uid}/prayerList`).where('done', '==', false).limit(200).get();
    const due = items.docs.filter((d) => {
      const x = d.data();
      if (x.remind === 'daily') return true;
      return x.remind === 'weekly' && x.createdAt && weekdayIndex(toLocalDate((x.createdAt as Timestamp).toDate(), s.timeZone)) === weekdayIndex(today);
    }).length;
    if (due > 0) await notify(uid, { type: 'prayer_reminder', title: 'Time to pray', body: due === 1 ? 'One item on your prayer list is waiting.' : `${due} items on your prayer list are waiting.`, link: '/prayer?tab=list', pref: 'prayer', optIn: true, tag: 'prayer_list' });
  }
}

/** Every 15 minutes: remind the users whose chosen local time falls in this window. */
export async function sendReminders(when = new Date()) {
  const zones = ((await db.doc('adminData/timezones').get()).data()?.zones as string[] | undefined) ?? [];
  // Only real zones, each once: an entry that is not an IANA zone (older data, or a made-up name) is skipped.
  for (const tz of new Set(zones.filter((z) => canonicalTimeZone(z) === z))) {
    const slot = Math.floor(localMinutes(when, tz) / SLOT) * SLOT;
    const today = toLocalDate(when, tz);
    // In pages, so that however many people share a zone and a time, nobody is always the one left out.
    let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
      let q = db.collection('reminders').where('timeZone', '==', tz).where('slot', '==', slot).orderBy('__name__').limit(300);
      if (last) q = q.startAfter(last);
      const page = await q.get();
      const todo = page.docs.filter((d) => d.data().lastSent !== today);
      for (let i = 0; i < todo.length; i += 20) await Promise.all(todo.slice(i, i + 20).map((d) => remindUser(d.id, when).catch((e) => console.error('reminder', d.id, e))));
      last = page.docs.at(-1);
      if (page.size < 300) break;
    }
  }
}

/** Hourly: for every group where it is Monday, award last week's bonus. The award itself runs once per week. */
export async function weeklyBonuses(when = new Date()) {
  let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  for (;;) {
    let q = db.collection('groups').orderBy('__name__').limit(300);
    if (last) q = q.startAfter(last);
    const page = await q.get();
    if (page.empty) break;
    for (const g of page.docs) {
      const group = g.data() as Group;
      const today = toLocalDate(when, group.timeZone || 'UTC');
      // weekdayIndex counts from Monday = 0.
      if (weekdayIndex(today) !== 0) continue;
      await awardWeeklyBonus(g.id, group, today).catch((e) => console.error('weekly bonus', g.id, e));
    }
    last = page.docs[page.docs.length - 1];
    if (page.size < 300) break;
  }
}

/** Daily housekeeping. Each step is independent so one failure does not stop the rest. */
export async function dailyMaintenance() {
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      console.error(`maintenance step failed: ${name}`, e);
    }
  };
  const nowTs = Timestamp.now();
  await step('prayers', archiveQuietPrayers);
  await step('metrics', computeMetrics);
  await step('rate limits', () => deleteQuery(db.collection('rateLimits').where('expiresAt', '<', nowTs)));
  await step('friend asks', () => deleteQuery(db.collection('friendAsks').where('expiresAt', '<', nowTs)));
  await step('nudges', () => deleteQuery(db.collection('nudges').where('expiresAt', '<', nowTs)));
  // A decided report, and the copy of what was reported in it, is kept for a while and then goes.
  await step('old reports', () => deleteQuery(db.collection('reports').where('resolvedAt', '<', Timestamp.fromMillis(Date.now() - 90 * 86400_000))));
  await step('old feedback', async () => (await import('./feedback')).clearOldFeedback());
  await step('stale devices', () => deleteQuery(db.collectionGroup('devices').where('updatedAt', '<', Timestamp.fromMillis(Date.now() - 270 * 86400_000))));
  await step('old notifications', () => deleteQuery(db.collectionGroup('notifications').where('createdAt', '<', Timestamp.fromMillis(Date.now() - 90 * 86400_000))));
  await step('old meetups', removeOldMeetups);
  await step('churches', async () => {
    const churches = await db.collection('churches').select().get();
    const weekStartDate = toLocalDate(new Date(Date.now() - 6 * 86400_000), 'UTC');
    for (const c of churches.docs) await refreshChurchStats(c.id, weekStartDate);
  });
  // Invites whose group or church is gone.
  await step('orphan invites', async () => {
    const invites = await db.collection('invites').limit(2000).get();
    for (const i of invites.docs) {
      const x = i.data();
      if (!(await db.doc(`${x.kind === 'church' ? 'churches' : 'groups'}/${x.id}`).get()).exists) await i.ref.delete();
    }
  });
}

/** First of the month: start the AI spend count again. */
export async function resetAiBudget() {
  await db.doc('config/ai').set({ month: new Date().toISOString().slice(0, 7), spentUsd: 0 }, { merge: true });
}
