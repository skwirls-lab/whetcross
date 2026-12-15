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
}

function inQuietHours(p: NotificationPrefs, tz: string): boolean {
  if (p.quietStart == null || p.quietEnd == null || p.quietStart === p.quietEnd) return false;
  const m = localMinutes(new Date(), tz);
  return p.quietStart < p.quietEnd ? m >= p.quietStart && m < p.quietEnd : m >= p.quietStart || m < p.quietEnd;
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
    await ref.set({ type: n.type, title: n.title, body: n.body, link: n.link, read: false, createdAt: now() });
    if (!allowed) return;
    if (inQuietHours(prefs, settings.timeZone)) return;
    const devices = await db.collection(`users/${uid}/devices`).get();
    if (devices.empty || isEmulator()) return;
    const tokens = devices.docs.map((d) => d.data().token as string).filter(Boolean);
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      data: { title: n.title, body: n.body, link: n.link, tag: n.tag ?? '' },
      webpush: { headers: { Urgency: 'normal', TTL: '86400' }, fcmOptions: { link: n.link } },
    });
    const dead = res.responses
      .map((r, i) => (!r.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'].includes(r.error?.code ?? '') ? devices.docs[i]!.ref : null))
      .filter((r) => r !== null);
    await Promise.all(dead.map((r) => r.delete()));
  } catch (e) {
    console.error('notify failed', uid, n.type, e);
  }
}

export async function notifyMany(uids: string[], n: Notice) {
  await Promise.all([...new Set(uids)].map((u) => notify(u, n)));
}

export const appName = BRAND.name;
