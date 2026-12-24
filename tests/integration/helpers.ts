/**
 * Shared plumbing for the function integration tests. They run inside `firebase emulators:exec`, seed and assert
 * with the admin SDK, and call the callables over plain HTTP exactly as the web client's SDK would.
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore, type DocumentData } from 'firebase-admin/firestore';
import { expect } from 'vitest';
import { addDays, chaptersForPassages, rangeId, toLocalDate, wholeChapters, type BookId, type PlanRef, type SessionInput } from '@app/shared';

export const PROJECT = 'demo-app';
process.env.GCLOUD_PROJECT ??= PROJECT;
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8280';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9199';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FUNCTIONS_HOST = process.env.FUNCTIONS_EMULATOR_HOST ?? `127.0.0.1:${process.env.FUNCTIONS_EMULATOR_PORT ?? '5101'}`;

if (!getApps().length) initializeApp({ projectId: PROJECT });
export const db = getFirestore();
export const auth = getAuth();
export { FieldValue, Timestamp };

export const ADMIN_EMAIL = 'admin@example.com';
const PASSWORD = 'correct-horse-battery';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls until `fn` returns something other than false/null/undefined without throwing. Assertions may be used
 * inside: the last failure is rethrown on timeout, so a timeout reads like a normal failed expectation.
 */
export async function waitFor<T>(fn: () => Promise<T> | T, timeout = 25_000, interval = 120): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  for (;;) {
    let failure: unknown;
    try {
      const v = await fn();
      if (v !== false && v !== null && v !== undefined) return v as NonNullable<T>;
      failure = new Error('waitFor: condition was never met');
    } catch (e) {
      failure = e;
    }
    if (Date.now() >= end) throw failure;
    await sleep(interval);
  }
}

/** Wipes Firestore and Auth in the emulators. Called at the top of every file. */
export async function resetEmulators() {
  // The emulator answers 409 while writes from the previous file's triggers are still landing; wait for them.
  let a = await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  for (let i = 0; i < 20 && a.status === 409; i++) {
    await sleep(500);
    a = await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  }
  if (!a.ok) throw new Error(`Firestore reset failed: ${a.status}`);
  const b = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  if (!b.ok) throw new Error(`Auth reset failed: ${b.status}`);
}

export class CallError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

async function signIn(email: string): Promise<string> {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  const body = (await res.json()) as { idToken?: string; error?: { message: string } };
  if (!body.idToken) throw new Error(`Sign-in failed for ${email}: ${body.error?.message ?? res.status}`);
  return body.idToken;
}

/** Calls an onCall function over HTTP. Throws CallError with the lower-case, dashed status code on failure. */
export async function callFunction<T = any>(fn: string, payload: unknown, token?: string): Promise<T> {
  const res = await fetch(`http://${FUNCTIONS_HOST}/${PROJECT}/us-central1/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data: payload }),
  });
  const text = await res.text();
  let body: { result?: T; error?: { status?: string; message?: string } };
  try {
    body = JSON.parse(text);
  } catch {
    throw new CallError('transport', `${res.status} ${text.slice(0, 300)}`);
  }
  if (body.error) throw new CallError((body.error.status ?? 'UNKNOWN').toLowerCase().replace(/_/g, '-'), body.error.message ?? '');
  return body.result as T;
}

export interface TestUser {
  uid: string;
  email: string;
  name: string;
  username: string;
  token: string;
  /** Signs in again, picking up changed custom claims. */
  refresh(): Promise<string>;
  /** Calls an action of the `api` callable. */
  call<T = any>(action: string, data?: unknown): Promise<T>;
  /** Calls the `aiAssistant` callable. */
  ai<T = any>(data: unknown): Promise<T>;
}

let seq = 0;
const unique = () => `${Date.now().toString(36).slice(-5)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export interface NewUser {
  name?: string;
  email?: string;
  verified?: boolean;
  /** Run completeOnboarding. Default true. */
  onboard?: boolean;
  timeZone?: string;
  onboarding?: Record<string, unknown>;
}

export async function createUser(opts: NewUser = {}): Promise<TestUser> {
  const tag = unique();
  const name = opts.name ?? `User ${tag}`;
  const email = opts.email ?? `u_${tag}@test.example`;
  const username = `u_${tag}`.slice(0, 20);
  const rec = await auth.createUser({ email, password: PASSWORD, emailVerified: opts.verified ?? true, displayName: name });
  const user: TestUser = {
    uid: rec.uid,
    email,
    name,
    username,
    token: await signIn(email),
    async refresh() {
      user.token = await signIn(email);
      return user.token;
    },
    call: (action, data = {}) => callFunction('api', { action, data }, user.token),
    ai: (data) => callFunction('aiAssistant', data, user.token),
  };
  if (opts.onboard !== false) {
    await user.call('completeOnboarding', { displayName: name, username, age13: true, acceptTerms: true, timeZone: opts.timeZone ?? 'UTC', translation: 'KJV', autoLog: 'ask', dailyReminder: false, reminderMinutes: 420, ...opts.onboarding });
  }
  return user;
}

/** The one account listed in ADMIN_EMAILS, with the admin claim granted through syncClaims as in production. */
export async function createAdmin(): Promise<TestUser> {
  const admin = await createUser({ name: 'Admin', email: ADMIN_EMAIL });
  const r = await admin.call<{ changed: boolean }>('syncClaims');
  expect(r.changed).toBe(true);
  await admin.refresh();
  return admin;
}

export async function expectFail(p: Promise<unknown>, code: string): Promise<CallError> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof CallError)) throw e;
    expect(e.code).toBe(code);
    return e;
  }
  throw new Error(`Expected the call to fail with ${code}, but it succeeded.`);
}

// ----- dates and references -----

/** Tests keep every user and group in UTC so "today" is the same everywhere. */
export const today = () => toLocalDate(new Date(), 'UTC');
export const daysAgo = (n: number) => addDays(today(), -n);
/** Range id for whole chapters, e.g. ch('JHN', 3) -> "JHN.3.1-JHN.3.36". */
export const ch = (book: BookId, c1: number, c2 = c1) => rangeId(wholeChapters(book, c1, c2));

// ----- sessions, written the way the web client writes them (apps/web/src/features/sessions/api.ts) -----

export function sessionInput(over: Partial<SessionInput> = {}): SessionInput {
  return { type: 'bible', source: 'physical', passages: [], durationSec: 600, localDate: today(), title: '', takeaway: '', groupIds: [], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, ...over };
}

export interface SessionExtras {
  id?: string;
  planRef?: PlanRef | null;
  startedAt?: Date | null;
  note?: string;
  /**
   * Stamp the session as logged on its own date (noon UTC) instead of now. Sessions for past dates are otherwise
   * late backfills, which count as active days but do not hold a streak or earn group XP.
   */
  onTime?: boolean;
}

const clientShape = (uid: string, input: SessionInput, extra: SessionExtras) => ({
  ...input,
  uid,
  chapters: chaptersForPassages(input.passages),
  startedAt: extra.startedAt ? Timestamp.fromDate(extra.startedAt) : null,
  endedAt: extra.startedAt && input.durationSec ? Timestamp.fromMillis(extra.startedAt.getTime() + input.durationSec * 1000) : null,
  planRef: extra.planRef ?? null,
  updatedAt: FieldValue.serverTimestamp(),
});

export async function createSession(uid: string, over: Partial<SessionInput> = {}, extra: SessionExtras = {}): Promise<string> {
  const ref = extra.id ? db.doc(`sessions/${extra.id}`) : db.collection('sessions').doc();
  const batch = db.batch();
  const input = sessionInput(over);
  batch.set(ref, { ...clientShape(uid, input, extra), createdAt: extra.onTime ? Timestamp.fromDate(new Date(`${input.localDate}T12:00:00Z`)) : FieldValue.serverTimestamp() });
  if (extra.note) batch.set(ref.collection('private').doc('note'), { uid, text: extra.note, updatedAt: FieldValue.serverTimestamp() });
  await batch.commit();
  return ref.id;
}

/** Client-style edit: the whole input is rewritten with update(), keeping createdAt. */
export async function editSession(uid: string, id: string, over: Partial<SessionInput> = {}, extra: SessionExtras = {}) {
  await db.doc(`sessions/${id}`).update(clientShape(uid, sessionInput(over), extra));
}

export async function deleteSession(id: string) {
  await db.doc(`sessions/${id}/private/note`).delete();
  await db.doc(`sessions/${id}`).delete();
}

// ----- reading state -----

export async function get<T = DocumentData>(path: string): Promise<T | undefined> {
  return (await db.doc(path).get()).data() as T | undefined;
}
export const exists = async (path: string) => (await db.doc(path).get()).exists;
export const ids = async (path: string) => (await db.collection(path).get()).docs.map((d) => d.id).sort();
export const docsOf = async (path: string) => (await db.collection(path).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as DocumentData & { id: string });
export const stats = (uid: string) => get(`users/${uid}/private/stats`);
export const coverage = (uid: string) => get(`users/${uid}/private/coverage`);
export const notifications = (uid: string) => docsOf(`users/${uid}/notifications`);

/** Waits for a notification of the given type and returns it. */
export const waitForNotification = (uid: string, type: string) => waitFor(async () => (await notifications(uid)).find((n) => n.type === type));

/** Removes server timestamps so two snapshots of derived data can be compared. */
export function stable<T>(v: T): T {
  if (v instanceof Timestamp) return '<ts>' as T;
  if (Array.isArray(v)) return v.map(stable) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'updatedAt').map(([k, x]) => [k, stable(x)])) as T;
  return v;
}

/** Everything Functions derive from a user's sessions. */
export async function progressSnapshot(uid: string) {
  return stable({ stats: await stats(uid), coverage: await coverage(uid), days: Object.fromEntries((await docsOf(`users/${uid}/days`)).map((d) => [d.id, d])) });
}

/** Creates a group owned by `owner` and joins the others through the invite link. */
export async function makeGroup(owner: TestUser, members: TestUser[] = [], over: Record<string, unknown> = {}): Promise<{ id: string; inviteCode: string }> {
  const g = await owner.call<{ id: string; inviteCode: string }>('createGroup', { name: `Group ${unique()}`, timeZone: 'UTC', ...over });
  // As the invitation screen does: it says whether it showed the open accountability notice.
  for (const m of members) expect((await m.call('joinByInvite', { code: g.inviteCode, toldOpenAccountability: over.openAccountability === true })).status).toBe('joined');
  return g;
}

export const friendshipId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

export async function makeFriends(a: TestUser, b: TestUser) {
  await a.call('sendFriendRequest', { uid: b.uid });
  await b.call('respondFriendRequest', { from: a.uid, accept: true });
}

/** Every document in the database, for "nothing is left behind" checks. */
export async function dumpAll(): Promise<{ path: string; data: DocumentData }[]> {
  const out: { path: string; data: DocumentData }[] = [];
  const walk = async (cols: FirebaseFirestore.CollectionReference[]) => {
    for (const col of cols) {
      // listDocuments also returns "missing" parents that only have subcollections.
      for (const ref of await col.listDocuments()) {
        const snap = await ref.get();
        if (snap.exists) out.push({ path: ref.path, data: snap.data()! });
        await walk(await ref.listCollections());
      }
    }
  };
  await walk(await db.listCollections());
  return out;
}
