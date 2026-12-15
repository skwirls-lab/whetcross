/** Push notifications for this device (FCM web). Permission is requested only when the user turns something on. */
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { app, db } from './firebase';
import { isIOS, isStandalone } from '@/features/pwa/install';
import { DEVICE_KEY } from './localData';

const ENABLED_KEY = 'app.pushEnabled';
const VAPID = import.meta.env.VITE_FCM_VAPID_KEY as string | undefined;

function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export type PushState = 'on' | 'off' | 'denied' | 'unsupported' | 'needs-install' | 'not-configured';

export function pushState(): PushState {
  if (isIOS() && !isStandalone()) return 'needs-install';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  if (!VAPID) return 'not-configured';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && localStorage.getItem(ENABLED_KEY) === '1' ? 'on' : 'off';
}

export const PUSH_HELP: Record<Exclude<PushState, 'on' | 'off'>, string> = {
  'needs-install': 'On iPhone and iPad, notifications work only after you add the app to your home screen and open it from there.',
  unsupported: 'This browser does not support notifications.',
  denied: 'Notifications are blocked for this site. Allow them in your browser or device settings, then try again.',
  'not-configured': 'Notifications are not set up on this server yet.',
};

/** Asks for permission if needed and registers this device. Returns the resulting state. */
export async function enablePush(uid: string): Promise<PushState> {
  const state = pushState();
  if (state !== 'off' && state !== 'on') return state;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) return 'unsupported';
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: registration });
  if (!token) return 'off';
  await setDoc(doc(db, 'users', uid, 'devices', deviceId()), { token, platform: navigator.userAgent.slice(0, 200), updatedAt: serverTimestamp() });
  localStorage.setItem(ENABLED_KEY, '1');
  return 'on';
}

export async function disablePush(uid: string): Promise<void> {
  localStorage.removeItem(ENABLED_KEY);
  await deleteDoc(doc(db, 'users', uid, 'devices', deviceId())).catch(() => {});
}

/**
 * Sign-out: stops pushes for whoever was signed in from reaching this device. Must run while still signed in.
 * Removes the account's entry for this device and invalidates the push token itself, so even if the entry
 * could not be removed (offline), messages sent to the old token are not delivered here. Never throws.
 */
export async function releasePush(uid: string, deviceEntry = true): Promise<void> {
  const wasOn = localStorage.getItem(ENABLED_KEY) === '1';
  localStorage.removeItem(ENABLED_KEY);
  const jobs: Promise<unknown>[] = [];
  if (deviceEntry) jobs.push(deleteDoc(doc(db, 'users', uid, 'devices', deviceId())));
  if (wasOn && VAPID) {
    jobs.push(
      (async () => {
        const { deleteToken, getMessaging, isSupported } = await import('firebase/messaging');
        if (await isSupported()) await deleteToken(getMessaging(app));
      })(),
    );
  }
  await Promise.allSettled(jobs);
}

/** Keeps the stored token fresh when the app opens on a device that already has push on. */
export async function refreshPush(uid: string): Promise<void> {
  if (pushState() === 'on') await enablePush(uid).catch(() => {});
}
