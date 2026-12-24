import { createHash } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { z } from 'zod';
import type { AccountStanding, MemberIndex, UserProfile, UserSettings } from '@app/shared';
import { withSettingsDefaults } from '@app/shared';

if (!getApps().length) initializeApp();

export const db: Firestore = getFirestore();
db.settings({ ignoreUndefinedProperties: true });
export const auth = getAuth();
export { FieldValue, Timestamp, HttpsError };
export const now = () => FieldValue.serverTimestamp();

export interface Ctx {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  admin: boolean;
}

export interface HandlerOptions {
  /** Requires a completed profile. Default true. */
  onboarded?: boolean;
  /** Requires a verified email (Google accounts are verified). Default false. */
  verified?: boolean;
  admin?: boolean;
  /** May be called without signing in; `ctx.uid` is then empty and calls are counted per network address. */
  public?: boolean;
  /** Max calls per window, e.g. [20, 3600] = 20 per hour. */
  rate?: [number, number];
}

type Handler = { schema: z.ZodType; fn: (ctx: Ctx, data: any) => Promise<unknown>; opts: HandlerOptions };
export const handlers = new Map<string, Handler>();

/** Registers an action for the `api` callable. Input is validated with the schema before the handler runs. */
export function action<S extends z.ZodType>(name: string, schema: S, opts: HandlerOptions, fn: (ctx: Ctx, data: z.infer<S>) => Promise<unknown>) {
  handlers.set(name, { schema, fn, opts });
}

export function fail(code: 'invalid-argument' | 'permission-denied' | 'not-found' | 'failed-precondition' | 'already-exists' | 'resource-exhausted' | 'unauthenticated' | 'internal', message: string): never {
  throw new HttpsError(code, message);
}

export function ensure(cond: unknown, code: Parameters<typeof fail>[0], message: string): asserts cond {
  if (!cond) fail(code, message);
}

export async function checkRate(uid: string, name: string, [max, seconds]: [number, number]) {
  const window = Math.floor(Date.now() / (seconds * 1000));
  const ref = db.doc(`rateLimits/${uid}_${name}_${window}`);
  const count = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const n = ((snap.data()?.n as number) ?? 0) + 1;
    tx.set(ref, { n, expiresAt: Timestamp.fromMillis((window + 2) * seconds * 1000) });
    return n;
  });
  if (count > max) fail('resource-exhausted', 'You are doing that too often. Please wait a little and try again.');
}

/** Requires a completed profile and an account that is not suspended. Shared by every callable that needs one. */
export async function assertActiveAccount(uid: string, admin = false): Promise<void> {
  const [p, e] = await Promise.all([db.doc(`users/${uid}`).get(), db.doc(`users/${uid}/private/standing`).get()]);
  if (!p.exists) fail('failed-precondition', 'Finish setting up your account first.');
  if ((e.data() as AccountStanding | undefined)?.suspended && !admin) fail('permission-denied', 'This account has been suspended. Contact support if you think this is a mistake.');
}

export async function runAction(name: string, data: unknown, authCtx: { uid: string; token: Record<string, any> } | undefined, ip?: string): Promise<unknown> {
  const h = handlers.get(name);
  if (!h) fail('not-found', `Unknown action: ${name}`);
  if (!authCtx) {
    if (!h.opts.public) fail('unauthenticated', 'Sign in to continue.');
    const parsed = h.schema.safeParse(data ?? {});
    if (!parsed.success) fail('invalid-argument', parsed.error.issues[0]?.message ?? 'Invalid request.');
    // Many people can share one address (a church's wifi on a Sunday), so the allowance is a multiple of one person's.
    // The address itself is not kept: only a short fingerprint, in a counter that is cleared daily.
    if (h.opts.rate) await checkRate(`ip_${createHash('sha256').update(ip ?? 'unknown').digest('hex').slice(0, 16)}`, name, [h.opts.rate[0] * 10, h.opts.rate[1]]);
    return (await h.fn({ uid: '', email: null, emailVerified: false, admin: false }, parsed.data)) ?? { ok: true };
  }
  const ctx: Ctx = { uid: authCtx.uid, email: authCtx.token.email ?? null, emailVerified: authCtx.token.email_verified === true, admin: authCtx.token.admin === true };
  if (h.opts.admin && !ctx.admin) fail('permission-denied', 'Administrators only.');
  if (h.opts.verified && !ctx.emailVerified) fail('failed-precondition', 'Verify your email address first. Check your inbox for the verification link.');
  if (h.opts.onboarded !== false) await assertActiveAccount(ctx.uid, ctx.admin);
  const parsed = h.schema.safeParse(data ?? {});
  if (!parsed.success) fail('invalid-argument', parsed.error.issues[0]?.message ?? 'Invalid request.');
  if (h.opts.rate) await checkRate(ctx.uid, name, h.opts.rate);
  return (await h.fn(ctx, parsed.data)) ?? { ok: true };
}

// ----- small data helpers -----

export async function getProfile(uid: string): Promise<UserProfile | null> {
  const s = await db.doc(`users/${uid}`).get();
  return s.exists ? (s.data() as UserProfile) : null;
}

export async function getSettings(uid: string): Promise<UserSettings> {
  const s = await db.doc(`users/${uid}/private/settings`).get();
  return withSettingsDefaults(s.data() as UserSettings | undefined);
}

export async function getMemberIndex(uid: string): Promise<MemberIndex> {
  const s = await db.doc(`users/${uid}/private/memberIndex`).get();
  return { groupIds: [], churchIds: [], friendCount: 0, ...(s.data() as MemberIndex | undefined) };
}

export const friendshipId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

export async function areFriends(a: string, b: string): Promise<boolean> {
  return (await db.doc(`friendships/${friendshipId(a, b)}`).get()).exists;
}

export async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([db.doc(`blocks/${a}_${b}`).get(), db.doc(`blocks/${b}_${a}`).get()]);
  return x.exists || y.exists;
}

export async function friendUids(uid: string): Promise<string[]> {
  const snap = await db.collection('friendships').where('uids', 'array-contains', uid).get();
  return snap.docs.map((d) => (d.data().uids as string[]).find((u) => u !== uid)!).filter(Boolean);
}

/** Deletes every document a query returns, in batches. Returns how many were deleted. */
export async function deleteQuery(q: FirebaseFirestore.Query, batchSize = 300): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await q.limit(batchSize).get();
    if (snap.empty) return total;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < batchSize) return total;
  }
}

/** Deletes a document and everything beneath it. */
export async function deleteTree(ref: DocumentReference) {
  await db.recursiveDelete(ref);
}

export async function commitInChunks(ops: ((b: FirebaseFirestore.WriteBatch) => void)[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

export function randomCode(len = 10): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}

export const publicUser = (uid: string, p: UserProfile) => ({ uid, displayName: p.displayName, username: p.username, photoURL: p.photoURL });
