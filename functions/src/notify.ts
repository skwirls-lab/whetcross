import { getMessaging } from 'firebase-admin/messaging';
import { BRAND, localMinutes, withSettingsDefaults, type NotificationPrefs, type UserSettings } from '@app/shared';
import { db, now } from './core';
import { isEmulator } from './params';

export interface Notice {
  type: string;
  title: string;
  body: string;
  link: string;
  /** Which preference switch governs the push. In-app notifications are recorded either way, unless `optIn`. */
  pref?: keyof NotificationPrefs;
  /** Replaces an earlier notification with the same tag on the device, and the same id in the list. */
  tag?: string;
  /**
   * Reminders and other things a person switches on for themselves: with the preference off there is nothing to
   * tell them at all. With it on, the in-app record is written like any other, so every push has one (§14.1).
   */
  optIn?: boolean;
  /** The comment it repeats, so that it can go if the comment is removed. */
  about?: string;
  /** Kept in the list as usual, but without a push. */
  silent?: boolean;
  /** The record behind it, where the recipient may need to report it (an encouragement's note). */
  ref?: string;
}

function inQuietHours(p: NotificationPrefs, tz: string): boolean {
  if (p.quietStart == null || p.quietEnd == null || p.quietStart === p.quietEnd) return false;
  const m = localMinutes(new Date(), tz);
  return p.quietStart < p.quietEnd ? m >= p.quietStart && m < p.quietEnd : m >= p.quietStart || m < p.quietEnd;
}

/** The only answers that mean a device's token is dead. Anything else may be our mistake or a passing fault, and must not cost someone their registration. */
const DEAD_TOKEN = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

export interface PushResult {
  /** Devices with notifications turned on. */
  devices: number;
  delivered: number;
}

/**
 * Sends one push to every device a person has turned on. The message carries data only: the service worker shows it
 * and opens `link` itself, so no `fcmOptions.link` is set (that field must be a full https address, and a message
 * with anything else in it is refused whole).
 */
export async function pushToDevices(uid: string, n: Pick<Notice, 'type' | 'title' | 'body' | 'link' | 'tag'>): Promise<PushResult> {
  const devices = (await db.collection(`users/${uid}/devices`).get()).docs.filter((d) => typeof d.data().token === 'string' && d.data().token);
  if (!devices.length || isEmulator()) return { devices: devices.length, delivered: 0 };
  const res = await getMessaging().sendEachForMulticast({
    tokens: devices.map((d) => d.data().token as string),
    data: { title: n.title, body: n.body, link: n.link, tag: n.tag ?? '' },
    webpush: { headers: { Urgency: 'normal', TTL: '86400' } },
  });
  const failed: Record<string, number> = {};
  const dead: FirebaseFirestore.DocumentReference[] = [];
  res.responses.forEach((r, i) => {
    if (r.success) return;
    const code = r.error?.code ?? 'unknown';
    failed[code] = (failed[code] ?? 0) + 1;
    if (DEAD_TOKEN.has(code)) dead.push(devices[i]!.ref);
  });
  // A refused push is invisible to everyone involved, so it is logged (codes and counts only).
  if (Object.keys(failed).length) console.warn(JSON.stringify({ event: 'push_failed', type: n.type, devices: devices.length, failed }));
  await Promise.all(dead.map((ref) => ref.delete()));
  return { devices: devices.length, delivered: res.responses.filter((r) => r.success).length };
}

/** Records an in-app notification and, if the user's preferences allow, sends a push to their devices. */
export async function notify(uid: string, n: Notice): Promise<void> {
  try {
    const settings = withSettingsDefaults((await db.doc(`users/${uid}/private/settings`).get()).data() as UserSettings | undefined);
    const prefs = settings.notifications;
    const allowed = !n.pref || prefs[n.pref] !== false;
    if (n.optIn && !allowed) return;
    // The same tag replaces the earlier record instead of piling up.
    const ref = n.tag ? db.doc(`users/${uid}/notifications/${n.tag.replace(/[^\w-]/g, '_')}`) : db.collection(`users/${uid}/notifications`).doc();
    await ref.set({ type: n.type, title: n.title, body: n.body, link: n.link, read: false, createdAt: now(), ...(n.ref ? { ref: n.ref } : {}), ...(n.about ? { about: n.about } : {}) });
    if (!allowed || n.silent) return;
    if (inQuietHours(prefs, settings.timeZone)) return;
    await pushToDevices(uid, n);
  } catch (e) {
    console.error('notify failed', uid, n.type, e);
  }
}

export async function notifyMany(uids: string[], n: Notice) {
  await Promise.all([...new Set(uids)].map((u) => notify(u, n)));
}

export const appName = BRAND.name;
