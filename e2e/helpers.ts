/**
 * Shared plumbing for the end-to-end tests. The suite runs inside `firebase emulators:exec`; accounts that a
 * test merely needs (rather than tests) are created through the Auth emulator and the real `api` callable, so
 * everything the backend derives is produced the same way as in production. Everything a test asserts goes
 * through the UI.
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export const PROJECT = 'demo-app';
process.env.GCLOUD_PROJECT ??= PROJECT;
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FUNCTIONS_HOST = process.env.FUNCTIONS_EMULATOR_HOST ?? '127.0.0.1:5001';

if (!getApps().length) initializeApp({ projectId: PROJECT });
export const adminAuth = getAuth();
export const adminDb = getFirestore();

export const PASSWORD = 'correct-horse-battery';
export const ADMIN_EMAIL = 'admin@example.com';
export const TZ = 'America/Chicago';

/** A short suffix that is unique per call, safe in emails and usernames. */
export function uniq(): string {
  return `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface TestUser {
  uid: string;
  email: string;
  password: string;
  name: string;
  username: string;
}

async function idToken(email: string, password = PASSWORD): Promise<string> {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const json = (await res.json()) as { idToken?: string; error?: { message: string } };
  if (!json.idToken) throw new Error(`sign-in failed for ${email}: ${json.error?.message ?? res.status}`);
  return json.idToken;
}

/** Calls an action of the `api` callable as the given user, over plain HTTP like the web SDK does. */
export async function api<T = unknown>(user: Pick<TestUser, 'email' | 'password'>, action: string, data: unknown = {}): Promise<T> {
  const token = await idToken(user.email, user.password);
  const res = await fetch(`http://${FUNCTIONS_HOST}/${PROJECT}/us-central1/api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { action, data } }),
  });
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(`${action}: ${json.error.message}`);
  return json.result as T;
}

/**
 * An onboarded account with a verified email, made through the backend. `name` should be distinctive: tests
 * find people by it.
 */
export async function createUser(name: string, opts: { email?: string; verified?: boolean } = {}): Promise<TestUser> {
  const id = uniq();
  const email = opts.email ?? `${name.toLowerCase().replace(/[^a-z]/g, '')}.${id}@example.com`;
  const username = `${name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8)}_${id}`.slice(0, 20);
  const fullName = `${name} ${id}`;
  const rec = await adminAuth.createUser({ email, password: PASSWORD, displayName: fullName, emailVerified: opts.verified ?? true });
  const user: TestUser = { uid: rec.uid, email, password: PASSWORD, name: fullName, username };
  await api(user, 'completeOnboarding', { displayName: fullName, username, age13: true, acceptTerms: true, timeZone: TZ, translation: 'KJV', autoLog: 'ask', dailyReminder: false, reminderMinutes: 420 });
  return user;
}

/**
 * The site admin (ADMIN_EMAILS in functions/.env.local). There is one such address, so the account is created
 * once and reused by every spec that needs it. The app asks for its admin claim on sign-in; it is asked for here too,
 * so that a spec can act as the admin without another spec having signed in first.
 */
export async function ensureAdmin(): Promise<TestUser> {
  const admin = await adminAccount();
  await api(admin, 'syncClaims');
  return admin;
}

async function adminAccount(): Promise<TestUser> {
  const existing = await adminAuth.getUserByEmail(ADMIN_EMAIL).catch(() => null);
  if (existing) {
    await adminAuth.updateUser(existing.uid, { password: PASSWORD, emailVerified: true });
    const profile = await adminDb.doc(`users/${existing.uid}`).get();
    const user: TestUser = { uid: existing.uid, email: ADMIN_EMAIL, password: PASSWORD, name: (profile.data()?.displayName as string) ?? 'Avery Admin', username: (profile.data()?.username as string) ?? '' };
    if (!profile.exists) {
      const id = uniq();
      user.name = `Avery Admin ${id}`;
      user.username = `admin_${id}`;
      await api(user, 'completeOnboarding', { displayName: user.name, username: user.username, age13: true, acceptTerms: true, timeZone: TZ, translation: 'KJV', autoLog: 'ask', dailyReminder: false, reminderMinutes: 420 });
    }
    return user;
  }
  return createUser('Avery Admin', { email: ADMIN_EMAIL });
}

/** Marks an account's email as verified, as following the emailed link would. */
export async function verifyEmail(email: string) {
  const rec = await adminAuth.getUserByEmail(email);
  await adminAuth.updateUser(rec.uid, { emailVerified: true });
}

/** Signs in through the sign-in screen and waits until the app has left it. */
export async function signIn(page: Page, user: Pick<TestUser, 'email' | 'password'>, opts: { goto?: boolean } = {}) {
  if (opts.goto !== false) await page.goto('/signin');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/signin/);
}

/** A fresh browser context (its own storage, so its own account) with a signed-in page. */
export async function signedInPage(browser: Browser, user: TestUser, contextOptions: Parameters<Browser['newContext']>[0] = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await signIn(page, user);
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
  return { context, page };
}

/** The open dialog (bottom sheet) with this title. */
export function sheet(page: Page, title: string | RegExp) {
  return page.getByRole('dialog', { name: title });
}

/** Closes the private milestone celebration if it is showing or shows up shortly. */
export async function dismissMilestones(page: Page, waitMs = 0) {
  const dialog = sheet(page, 'A milestone');
  if (waitMs) await dialog.waitFor({ state: 'visible', timeout: waitMs }).catch(() => {});
  for (let i = 0; i < 6 && (await dialog.isVisible()); i++) {
    await dialog.getByRole('button', { name: 'Thanks be to God' }).click();
    await page.waitForTimeout(300);
  }
}

/** A toast with this text has appeared. */
export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator('[aria-live="polite"]').getByText(text).first()).toBeVisible();
}

/** Makes a group owned by `owner` through the backend and returns its id and invite code. */
export async function createGroup(owner: TestUser, name: string): Promise<{ id: string; code: string }> {
  // The action returns the invite code; it is not on the group document (leaders read it from private/invite).
  const g = await api<{ id: string; inviteCode: string }>(owner, 'createGroup', { name, description: 'An e2e test group.', emoji: '📖', color: 'amber', timeZone: TZ });
  return { id: g.id, code: g.inviteCode };
}

export async function joinGroup(user: TestUser, code: string) {
  await api(user, 'joinByInvite', { code });
}

/** Polls until `fn` returns a truthy value without throwing. */
export async function waitFor<T>(fn: () => Promise<T> | T, timeout = 20_000, interval = 200): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  let last: unknown = new Error('waitFor: condition was never met');
  for (;;) {
    try {
      const v = await fn();
      if (v) return v as NonNullable<T>;
    } catch (e) {
      last = e;
    }
    if (Date.now() >= end) throw last;
    await new Promise((r) => setTimeout(r, interval));
  }
}
