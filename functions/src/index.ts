/**
 * Cloud Functions entry point. Most client actions go through one callable, `api`, which dispatches to handlers
 * registered by the modules imported below. Triggers and schedules are thin wrappers around module functions.
 */
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Post, Session } from '@app/shared';
import { assertActiveAccount, checkRate, fail, runAction } from './core';
import { API_BIBLE_KEY, OPENROUTER_API_KEY, RESEND_API_KEY, RUNTIME_SA_EMAIL } from './params';

// Registering handlers is a side effect of importing these modules.
import './users';
import './social';
import './groups';
import './meetups';
import './churches';
import './prayer';
import './plans';
import './admin';
import './feedback';
import { aiRequestSchema, authorCheckSchema, runAssistant, runAuthorCheck } from './ai';
import { BIBLE_RATE, bibleProxySchema, fetchRemoteChapter, validChapter } from './bibleProxy';
import { runQueuedReview } from './review';
import { dailyMaintenance, resetAiBudget, sendReminders, syncReminderIndex, weeklyBonuses } from './scheduled';
import { onSessionWritten } from './sessions';
import { sendMeetupReminders } from './meetups';
import { sendEveningLook } from './partners';
import { resumeDeletions } from './deletion';
import { onCommentWritten, onPostWritten, onReactionWritten } from './social';

// Every function runs as the dedicated, keyless runtime service account, with a low instance cap to bound cost.
// The full account email, from the deploy settings. (A short form like 'name@' is not understood when the deploy
// checks who may read each secret.)
setGlobalOptions({ region: 'us-central1', maxInstances: 10, serviceAccount: RUNTIME_SA_EMAIL, memory: '512MiB', timeoutSeconds: 120 });

/** Turn on after App Check is registered in the console (see docs/SETUP_CLOUD_SHELL.md). */
const enforceAppCheck = process.env.ENFORCE_APP_CHECK === 'true';
const authOf = (req: { auth?: { uid: string; token: Record<string, unknown> } }) => (req.auth ? { uid: req.auth.uid, token: req.auth.token as Record<string, any> } : undefined);

// The three callables are reached from the browser, and each checks who is signed in itself. They are deployed without a
// public "allUsers" grant, which organizations with domain-restricted sharing forbid; the deploy workflow instead switches
// off Cloud Run's invoker check for these three services.
export const api = onCall({ enforceAppCheck, invoker: 'private', secrets: [RESEND_API_KEY], maxInstances: 20, timeoutSeconds: 300 }, async (req) => {
  const { action, data } = (req.data ?? {}) as { action?: unknown; data?: unknown };
  if (typeof action !== 'string') fail('invalid-argument', 'Missing action.');
  return runAction(action, data, authOf(req), req.rawRequest?.ip);
});

export const aiAssistant = onCall({ enforceAppCheck, invoker: 'private', secrets: [OPENROUTER_API_KEY, RESEND_API_KEY], maxInstances: 5, timeoutSeconds: 300 }, async (req) => {
  if (!req.auth) fail('unauthenticated', 'Sign in to continue.');
  // The assistant costs money per request: it is for people with a finished, unsuspended account, like `api`.
  await assertActiveAccount(req.auth.uid, req.auth.token.admin === true);
  // A verified address keeps one person from opening any number of accounts, each with its own daily allowance.
  if (req.auth.token.email_verified !== true) fail('failed-precondition', 'Verify your email address first. Check your inbox for the verification link.');
  await checkRate(req.auth.uid, 'ai', [30, 600]);
  const body = (req.data ?? {}) as { kind?: string };
  if (body.kind === 'check') {
    const parsed = authorCheckSchema.safeParse(req.data);
    if (!parsed.success) fail('invalid-argument', parsed.error.issues[0]?.message ?? 'Invalid request.');
    return runAuthorCheck(req.auth.uid, parsed.data);
  }
  const parsed = aiRequestSchema.safeParse(req.data);
  if (!parsed.success) fail('invalid-argument', parsed.error.issues[0]?.message ?? 'Invalid request.');
  return runAssistant(req.auth.uid, parsed.data);
});

export const bibleProxy = onCall({ enforceAppCheck, invoker: 'private', secrets: [API_BIBLE_KEY, RESEND_API_KEY], maxInstances: 5 }, async (req) => {
  if (!req.auth) fail('unauthenticated', 'Sign in to continue.');
  // Licensed text is for people with a finished, unsuspended account, like `api`.
  await assertActiveAccount(req.auth.uid, req.auth.token.admin === true);
  const parsed = bibleProxySchema.safeParse(req.data);
  if (!parsed.success) fail('invalid-argument', 'Unknown book, chapter or translation.');
  const { translation, book, chapter } = parsed.data;
  if (validChapter(book, chapter) === null) fail('invalid-argument', 'That book has no such chapter.');
  await checkRate(req.auth.uid, 'bible', BIBLE_RATE);
  return fetchRemoteChapter(translation, book, chapter, req.auth.uid);
});

// ----- Firestore triggers. Each body is idempotent: it recomputes from current data rather than applying deltas. -----

export const sessionWritten = onDocumentWritten({ document: 'sessions/{id}', retry: true }, async (e) => {
  await onSessionWritten(e.params.id, e.data?.before.data() as Session | undefined, e.data?.after.data() as Session | undefined);
});

export const postWritten = onDocumentWritten('posts/{id}', async (e) => {
  await onPostWritten(e.params.id, e.data?.before.data() as Post | undefined, e.data?.after.data() as Post | undefined);
});

const created = (e: { data?: { before: { exists: boolean }; after: { exists: boolean; data(): any } } }) => (e.data && !e.data.before.exists && e.data.after.exists ? e.data.after.data() : null);

const commentOf = (e: { document: string; data?: { before: { exists: boolean }; after: { exists: boolean; data(): any } } }) => ({ path: e.document, data: e.data?.after.exists ? e.data.after.data() : undefined, removed: Boolean(e.data?.before.exists && !e.data.after.exists) });

export const postCommentWritten = onDocumentWritten('posts/{id}/comments/{cid}', async (e) => {
  await onCommentWritten(`posts/${e.params.id}`, created(e), commentOf(e));
});

export const prayerCommentWritten = onDocumentWritten('prayerRequests/{id}/comments/{cid}', async (e) => {
  await onCommentWritten(`prayerRequests/${e.params.id}`, created(e), commentOf(e));
});

export const announcementCommentWritten = onDocumentWritten('churches/{cid}/announcements/{id}/comments/{mid}', async (e) => {
  await onCommentWritten(`churches/${e.params.cid}/announcements/${e.params.id}`, created(e), commentOf(e));
});

// Plan discussion comments have no counter to keep; this corrects the author's name and photo and tells the others in it.
export const planCommentWritten = onDocumentWritten('groups/{gid}/planRuns/{rid}/days/{n}/comments/{cid}', async (e) => {
  await onCommentWritten(`groups/${e.params.gid}/planRuns/${e.params.rid}/days/${e.params.n}`, created(e), commentOf(e));
});

export const reactionWritten = onDocumentWritten('posts/{id}/reactions/{uid}', async (e) => {
  const c = created(e);
  await onReactionWritten(`posts/${e.params.id}`, c ? { uid: e.params.uid, type: c.type } : null, { uid: e.params.uid, exists: Boolean(e.data?.after.exists) });
});

export const announcementReactionWritten = onDocumentWritten('churches/{cid}/announcements/{id}/reactions/{uid}', async (e) => {
  const c = created(e);
  await onReactionWritten(`churches/${e.params.cid}/announcements/${e.params.id}`, c ? { uid: e.params.uid, type: c.type } : null, { uid: e.params.uid, exists: Boolean(e.data?.after.exists) });
});

export const planWritten = onDocumentWritten({ document: 'plans/{id}', secrets: [OPENROUTER_API_KEY, RESEND_API_KEY], timeoutSeconds: 540, maxInstances: 3 }, async (e) => {
  const after = e.data?.after.data();
  if (after?.status === 'in_review' && after.scope === 'public' && after.review?.state === 'queued') await runQueuedReview(e.params.id);
});

export const settingsWritten = onDocumentWritten('users/{uid}/private/settings', async (e) => {
  await syncReminderIndex(e.params.uid);
});

// A reminder on a prayer-list item is a reason to be in the reminder index even with every other reminder off.
export const prayerListWritten = onDocumentWritten('users/{uid}/prayerList/{id}', async (e) => {
  const remind = (d: { data(): any } | undefined) => (d?.data()?.done === false ? (d.data().remind as string) : 'none');
  if (remind(e.data?.before) !== remind(e.data?.after)) await syncReminderIndex(e.params.uid);
});

// ----- schedules -----

export const reminders = onSchedule({ schedule: 'every 15 minutes', timeoutSeconds: 300, maxInstances: 1 }, async () => {
  // Each on its own: a fault in one must not cost everyone the others.
  await sendReminders().catch((e) => console.error('reminders', e));
  await sendMeetupReminders().catch((e) => console.error('meetup reminders', e));
  await sendEveningLook().catch((e) => console.error('evening look', e));
});

// Hourly: the week ends at a different hour in each time zone. Unfinished account deletions are picked up here as well.
export const weekly = onSchedule({ schedule: '5 * * * *', timeoutSeconds: 540, maxInstances: 1, secrets: [RESEND_API_KEY] }, async () => {
  await weeklyBonuses().catch((e) => console.error('weekly bonuses', e));
  await resumeDeletions();
});

export const maintenance = onSchedule({ schedule: '20 9 * * *', timeZone: 'Etc/UTC', timeoutSeconds: 540, maxInstances: 1, secrets: [RESEND_API_KEY] }, async () => {
  await dailyMaintenance();
});

export const monthly = onSchedule({ schedule: '0 0 1 * *', timeZone: 'Etc/UTC', maxInstances: 1 }, async () => {
  await resetAiBudget();
});
