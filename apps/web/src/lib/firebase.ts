import { initializeApp } from 'firebase/app';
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
