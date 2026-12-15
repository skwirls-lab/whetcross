/** The one way to sign out on this device. Every sign-out path goes through `signOutHere`. */
import { signOut } from 'firebase/auth';
import { clearIndexedDbPersistence, terminate } from 'firebase/firestore';
import { toast } from '@/components/ui';
import { tracker } from '@/features/reader/trackerStore';
import { stopwatch } from '@/features/sessions/stopwatch';
import { auth, db } from './firebase';
import { NOTICE_KEY, purgePersonalStorage } from './localData';
import { releasePush } from './push';

/** Written last, so other tabs of this browser notice (via the `storage` event) and start afresh too. */
const SIGNAL_KEY = 'app.signedOutAt';

const within = <T>(p: Promise<T>, ms: number): Promise<T | void> => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);

/** Stops in-memory trackers so nothing of the previous person is written back to storage as the page unloads. */
function stopTrackers() {
  tracker.discard();
  stopwatch.reset();
}

let leaving: Promise<void> | null = null;

interface SignOutOptions {
  /** Shown as a toast after the reload. */
  notice?: string;
  /** False when the account no longer exists (its device entries went with it). */
  deviceEntry?: boolean;
}

/**
 * Signs out and leaves nothing of the person behind on this device:
 * 1. while still signed in, stops push for this device (best effort: offline or a failure never blocks sign-out);
 * 2. signs out;
 * 3. clears personal web storage (see `purgePersonalStorage`) and the Firestore offline cache;
 * 4. reloads to the landing page. The reload is required: clearing the cache needs the Firestore instance
 *    terminated, and a terminated instance cannot be used again. It also resets every in-memory store.
 */
export function signOutHere(opts: SignOutOptions = {}): Promise<void> {
  leaving ??= (async () => {
    const uid = auth.currentUser?.uid;
    if (uid) await within(releasePush(uid, opts.deviceEntry !== false), 4000);
    stopTrackers();
    await signOut(auth);
    stopTrackers();
    purgePersonalStorage(localStorage, sessionStorage);
    // Other open tabs are terminated by the SDK when the cache is deleted; if one holds it open anyway,
    // do not wait for ever.
    await within(terminate(db).then(() => clearIndexedDbPersistence(db)).catch(() => {}), 4000);
    if (opts.notice) sessionStorage.setItem(NOTICE_KEY, opts.notice);
    localStorage.setItem(SIGNAL_KEY, String(Date.now()));
    location.assign('/');
  })().catch((e) => {
    // Still signed in (sign-out itself failed): let the caller report it and allow another try.
    leaving = null;
    throw e;
  });
  return leaving;
}

/** Call once at startup: shows a notice carried over a sign-out reload, and follows a sign-out made in another tab. */
export function startSignOutSync() {
  const notice = sessionStorage.getItem(NOTICE_KEY);
  if (notice) {
    sessionStorage.removeItem(NOTICE_KEY);
    toast(notice, { ms: 5000 });
  }
  window.addEventListener('storage', (e) => {
    if (e.storageArea !== localStorage || e.key !== SIGNAL_KEY || !e.newValue || leaving) return;
    // This tab's Firestore was terminated with the shared cache and its memory still holds the other
    // person's data; drop what would be written back on unload, then start clean.
    stopTrackers();
    purgePersonalStorage(localStorage, sessionStorage);
    location.reload();
  });
}
