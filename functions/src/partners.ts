/**
 * News between accountability partners: "Ruth read John 14" when someone reads, and one look in the evening at who
 * has and has not. Only ever about groups with open accountability on, whose members agreed to see exactly this.
 * A passage is named only when that reading was shared with the group being told; otherwise the news is just what the
 * group's Accountability section shows (that they read, minutes, chapters). One preference, `partners`, covers both.
 */
import { formatRanges, localMinutes, parseRangeId, toLocalDate, withSettingsDefaults, type Group, type GroupMember, type LocalDate, type UserSettings, type VerseRange } from '@app/shared';
import { Timestamp, auth, db, getMemberIndex, isBlockedEitherWay, now } from './core';
import { isOpen, type DayNews } from './accountability';
import { notify } from './notify';

/**
 * In a group larger than this nobody is told about each reading as it happens: that would be a dozen notifications
 * a day. They still get the evening look, and Home shows everyone.
 */
export const PARTNER_NEWS_MAX_MEMBERS = 6;
/** 7:30 in the evening, by each person's own clock: late enough to mean something, early enough to still read. */
export const EVENING_MINUTES = 19 * 60 + 30;
const SLOT = 15;

const readTag = (reader: string) => `read_${reader}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "Ruth", "Ruth and Sam", "Ruth, Sam and 3 others". */
export function namesOf(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  const rest = names.length - 2;
  return `${names[0]}, ${names[1]} and ${rest === 1 ? '1 other' : `${rest} others`}`;
}

/**
 * Called after a member's days were recomputed. Tells the partners of someone who has just read for the first time
 * today: each partner once, however many groups they share, and once a day at most, however often the day is edited
 * or the trigger retried. If the day turns out not to have been read after all (an undone entry), the news is taken back.
 */
export async function tellPartners(uid: string, date: LocalDate, readerToday: LocalDate, news: DayNews[]): Promise<void> {
  // Logging yesterday's reading is not news.
  if (date !== readerToday || !news.length) return;
  const near = news.filter((n) => n.memberCount > 1 && n.memberCount <= PARTNER_NEWS_MAX_MEMBERS);

  const undone = near.filter((n) => n.change === 'unread');
  for (const n of undone) {
    for (const other of await partnersIn(n.gid, uid)) await db.doc(`users/${other}/notifications/${readTag(uid)}`).delete();
  }

  const told = new Map<string, DayNews>();
  let passagesAllowed: boolean | null = null;
  for (const n of near.filter((x) => x.change === 'read')) {
    // The marker is made first, so a second run for the same day finds it and says nothing.
    const first = await db
      .doc(`nudges/read_${uid}_${date}_${n.gid}`)
      .create({ from: uid, at: now(), expiresAt: Timestamp.fromMillis(Date.now() + 3 * 86400_000) })
      .then(() => true, () => false);
    if (!first) continue;
    for (const other of await partnersIn(n.gid, uid)) {
      // Someone in two groups with the reader hears once, with the passage if either group was given it.
      const had = told.get(other);
      if (!had || (!had.passages.length && n.passages.length)) told.set(other, n);
    }
  }
  if (!told.size) return;
  const name = ((await db.doc(`users/${uid}`).get()).data()?.displayName as string | undefined) ?? 'Your partner';
  for (const [other, n] of told) {
    if (await isBlockedEitherWay(uid, other)) continue;
    // Sharing needs a verified email; without one the reading was not posted, so its passage is not told either.
    if (n.passages.length) passagesAllowed ??= await auth.getUser(uid).then((u) => u.emailVerified, () => false);
    const ranges = n.passages.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null);
    const title = ranges.length && passagesAllowed ? `${name} read ${formatRanges(ranges, { short: true })}` : `${name} has been in the Word today`;
    const amount = [n.minutes > 0 ? `${n.minutes} min` : '', n.chapters > 0 ? plural(n.chapters, 'chapter') : ''].filter(Boolean).join(' · ');
    await notify(other, { type: 'partner_read', title, body: amount || 'Send a word of encouragement?', link: `/groups/${n.gid}?tab=progress`, pref: 'partners', optIn: true, tag: readTag(uid) });
  }
}

const partnersIn = async (gid: string, uid: string) => (await db.collection(`groups/${gid}/members`).select().get()).docs.map((d) => d.id).filter((u) => u !== uid);

// ----- the evening look -----

interface GroupDayView {
  members: Map<string, string>;
  read: Set<string>;
}

/**
 * Every 15 minutes: for people whose own clock has just reached the evening, one line about their partners. Someone
 * who has not read hears who has; someone who has read hears who has not. If neither has anything to say, nothing is sent.
 */
export async function sendEveningLook(when = new Date()) {
  const zones = ((await db.doc('adminData/timezones').get()).data()?.zones as string[] | undefined) ?? [];
  // Several members of a group are looked at in the same run, so each group's day is read once.
  const seen = new Map<string, Promise<GroupDayView>>();
  const view = (gid: string, date: LocalDate) => {
    const key = `${gid}|${date}`;
    let v = seen.get(key);
    if (!v) {
      v = (async () => {
        const [members, days] = await Promise.all([db.collection(`groups/${gid}/members`).get(), db.collection(`groups/${gid}/memberDays`).where('date', '==', date).get()]);
        return {
          members: new Map(members.docs.map((m) => [m.id, (m.data() as GroupMember).displayName])),
          read: new Set(days.docs.filter((d) => d.data().read === true).map((d) => d.data().uid as string)),
        };
      })();
      seen.set(key, v);
    }
    return v;
  };

  for (const tz of new Set(zones)) {
    let minutes: number;
    try {
      minutes = localMinutes(when, tz);
    } catch {
      continue; // not a real zone
    }
    if (Math.floor(minutes / SLOT) * SLOT !== EVENING_MINUTES) continue;
    const today = toLocalDate(when, tz);
    let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
      let q = db.collection('reminders').where('timeZone', '==', tz).orderBy('__name__').limit(300);
      if (last) q = q.startAfter(last);
      const page = await q.get();
      const todo = page.docs.filter((d) => d.data().lastEvening !== today);
      for (let i = 0; i < todo.length; i += 20) await Promise.all(todo.slice(i, i + 20).map((d) => eveningLook(d.id, today, view).catch((e) => console.error('evening look', d.id, e))));
      last = page.docs.at(-1);
      if (page.size < 300) break;
    }
  }
}

async function eveningLook(uid: string, today: LocalDate, view: (gid: string, date: LocalDate) => Promise<GroupDayView>) {
  const { groupIds } = await getMemberIndex(uid);
  if (!groupIds.length) return;
  const settings = withSettingsDefaults((await db.doc(`users/${uid}/private/settings`).get()).data() as UserSettings | undefined);
  if (!settings.notifications.partners) return;
  const groups = await db.getAll(...groupIds.map((g) => db.doc(`groups/${g}`)));
  const open = groups.filter((g) => g.exists && isOpen(g.data() as Group) && (g.data() as Group).memberCount > 1).map((g) => g.id);
  if (!open.length) return;

  const names = new Map<string, string>();
  const read = new Set<string>();
  for (const v of await Promise.all(open.map((g) => view(g, today)))) {
    for (const [id, name] of v.members) names.set(id, name);
    for (const id of v.read) read.add(id);
  }
  names.delete(uid);
  const others = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  const iRead = read.has(uid);
  let about = others.filter(([id]) => read.has(id) !== iRead);
  if (!about.length) return;
  const [blocking, blockedBy] = await Promise.all([db.collection('blocks').where('blocker', '==', uid).get(), db.collection('blocks').where('blocked', '==', uid).get()]);
  const hidden = new Set([...blocking.docs.map((d) => d.data().blocked as string), ...blockedBy.docs.map((d) => d.data().blocker as string)]);
  about = about.filter(([id]) => !hidden.has(id));
  if (!about.length) return;

  // Once an evening, even if the job is retried or two runs overlap.
  const index = db.doc(`reminders/${uid}`);
  const first = await db.runTransaction(async (tx) => {
    const cur = await tx.get(index);
    if (!cur.exists || cur.data()!.lastEvening === today) return false;
    tx.update(index, { lastEvening: today });
    return true;
  });
  if (!first) return;
  const who = namesOf(about.map(([, name]) => name));
  const have = about.length === 1 ? 'has' : 'have';
  await notify(
    uid,
    iRead
      ? { type: 'partner_evening', title: `${who} ${have} not logged anything yet today`, body: 'A word from you might help.', link: '/', pref: 'partners', optIn: true, tag: 'evening' }
      : { type: 'partner_evening', title: `${who} ${have} been in the Word today`, body: 'There is still time to join them.', link: '/read', pref: 'partners', optIn: true, tag: 'evening' },
  );
}

