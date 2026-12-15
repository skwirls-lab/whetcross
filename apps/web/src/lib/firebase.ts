import { initializeApp } from 'firebase/app';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

export const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';

function readConfig(): Record<string, string> {
  try {
    return JSON.parse(import.meta.env.VITE_FIREBASE_CONFIG || '{}');
  } catch {
    return {};
  }
}
const config = readConfig();
/** False when the build was made without a Firebase config; the reader still works, accounts do not. */
export const firebaseConfigured = Boolean(config.projectId);

export const app = initializeApp(firebaseConfigured ? config : { projectId: 'demo-app', apiKey: 'demo-key', appId: 'demo' });

/**
 * App Check (§15.2): on only when the build was given a reCAPTCHA Enterprise site key, so a build without one
 * behaves exactly as before. It is set up before any other service so their first requests carry a token.
 * Against the emulators (which do not verify tokens) the SDK's debug provider is used instead of reCAPTCHA; the
 * same applies to `vite dev`, where the debug token printed in the console can be registered in the console.
 */
const appCheckSiteKey = (import.meta.env.VITE_APPCHECK_SITE_KEY ?? '').trim();
export const appCheckEnabled = Boolean(appCheckSiteKey) && firebaseConfigured;
if (appCheckEnabled) {
  try {
    if (useEmulators || import.meta.env.DEV) (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey), isTokenAutoRefreshEnabled: true });
  } catch (e) {
    // The app must still open if App Check cannot start (for example a blocked script).
    console.error('App Check could not start', e);
  }
}

export const auth = getAuth(app);

function makeDb() {
  try {
    return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
  } catch {
    return initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });
  }
}
export const db = makeDb();
export const functions = getFunctions(app, 'us-central1');

if (useEmulators) {
  const host = location.hostname || 'localhost';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(functions, host, 5001);
}

const DIRECT = new Set(['aiAssistant', 'bibleProxy']);

/**
 * Calls the backend and returns its data. Most actions go through the single `api` callable as {action, data};
 * the assistant and the licensed-translation proxy are their own functions. Errors carry a presentable message.
 */
export async function call<Req, Res = unknown>(name: string, data?: Req): Promise<Res> {
  if (DIRECT.has(name)) return (await httpsCallable<Req, Res>(functions, name, { timeout: 300_000 })(data as Req)).data;
  return (await httpsCallable<{ action: string; data: unknown }, Res>(functions, 'api', { timeout: 300_000 })({ action: name, data: data ?? {} })).data;
}

export function errorMessage(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? '';
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('unavailable') || /network|offline/i.test(msg)) return 'You appear to be offline. Try again when you have a connection.';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') return 'That email and password do not match.';
  if (code === 'auth/email-already-in-use') return 'An account with that email already exists.';
  if (code === 'auth/weak-password') return 'Choose a password with at least 6 characters.';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '';
  if (code.includes('permission-denied') && !msg) return 'You do not have permission to do that.';
  return msg.replace(/^Firebase: /, '').replace(/\s*\(.*\)\.?$/, '') || 'Something went wrong. Please try again.';
}
