/**
 * What this device remembers in web storage, and what is left of it when someone signs out.
 * No Firebase imports here, so the policy is unit-testable.
 */

/** A random id for this browser's push registration. Says nothing about a person, and reusing it lets a later sign-in replace this device's entry instead of adding a second one. */
export const DEVICE_KEY = 'app.deviceId';
/** Which Bible translations were downloaded for offline reading (the text itself is in Cache Storage). Public text, the same for everyone. */
export const BIBLE_DOWNLOADS_KEY = 'app.bible.downloaded';
/** The last known settings of whoever is signed in, so the app opens with them before the network answers. */
export const SETTINGS_KEY = 'app.settings.v1';
/** The names and copyright notices of licensed translations on offer to the signed-in person (never their text), so the reader opens in the right one. */
export const REMOTE_TRANSLATIONS_KEY = 'app.bible.remote';
/** A message to show once after the page reloads (sign-out reloads the page). */
export const NOTICE_KEY = 'app.notice';
/** An invite link opened in this tab before signing in. It belongs to the tab, not to an account. */
export const PENDING_INVITE_KEY = 'app.pendingInvite';

const KEPT_LOCAL = new Set([DEVICE_KEY, BIBLE_DOWNLOADS_KEY]);
const KEPT_SESSION = new Set([PENDING_INVITE_KEY]);
/** Prefixes this app writes under. Other keys (the auth SDK's own) are left alone. */
const OURS = ['app.', 'claimsSynced:'];

function removeOurs(store: Storage, kept: Set<string>) {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && OURS.some((p) => k.startsWith(p)) && !kept.has(k)) keys.push(k);
  }
  for (const k of keys) store.removeItem(k);
}

/**
 * Removes everything this app stored about the person who was signed in: settings, reading position and
 * history, a running or pending reading, the stopwatch, prayer preferences, the push flag. It removes by
 * prefix, so a key added later is cleared unless it is deliberately listed as kept.
 *
 * Kept: the device id and the list of downloaded translations (see above), and only the reading appearance
 * (theme, font, size) out of the settings, so a dark screen does not flash white for the next person at
 * night. Appearance is a property of how this screen is read; the next account's own settings replace it as
 * soon as they load. Notification choices, default groups, and the time zone go.
 */
export function purgePersonalStorage(local: Storage, session: Storage) {
  let reader: unknown;
  try {
    reader = (JSON.parse(local.getItem(SETTINGS_KEY) || '{}') as { reader?: unknown }).reader;
  } catch {
    reader = undefined;
  }
  removeOurs(local, KEPT_LOCAL);
  removeOurs(session, KEPT_SESSION);
  if (reader && typeof reader === 'object') local.setItem(SETTINGS_KEY, JSON.stringify({ reader }));
}
