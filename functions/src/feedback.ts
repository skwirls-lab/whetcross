/** What people write to those who look after the app, and screens that broke for them. Administrators read both. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { FEEDBACK_KINDS, AREAS, brokenScreenSchema, cleanFault, feedbackSchema, idSchema, type BrokenScreen, type Feedback } from '@app/shared';
import { FieldValue, Timestamp, action, db, deleteQuery, ensure, getProfile, now } from './core';
import { adminUids, emailSupport } from './admin';
import { notifyMany } from './notify';

const LINK = '/admin?tab=feedback';
const DAY_MS = 86400_000;

action('sendFeedback', feedbackSchema, { rate: [20, 86400] }, async (ctx, { mayReply, ...d }) => {
  const me = (await getProfile(ctx.uid))!;
  const doc: Omit<Feedback, 'createdAt'> = { ...d, uid: ctx.uid, name: me.displayName, replyTo: mayReply ? ctx.email : null, status: 'open' };
  const ref = await db.collection('feedback').add({ ...doc, createdAt: now() });
  await notifyMany(
    (await adminUids()).filter((u) => u !== ctx.uid),
    { type: 'admin', title: `${me.displayName}: ${FEEDBACK_KINDS[d.kind].toLowerCase()} (${AREAS[d.area]})`, body: d.text.slice(0, 160), link: LINK, tag: `fb_${ref.id}` },
  );
  // Their words stay in the app; the email only says that there are some.
  await emailSupport('New feedback', 'Someone has written to you. Open the Feedback tab of the admin page to read it.');
});

/** Unhandled ones that are kept at a time, and new ones that are told about in a day: this can be called without an account. */
const OPEN_MAX = 100;
const NEWS_PER_DAY = 10;

/**
 * A screen that could not be shown. Nothing says whose it was: the caller's id is used for the allowance and then
 * dropped. The same fault on the same screen is one entry with a count, told about when it is new and when it comes
 * back in a later version after having been marked as fixed.
 */
action('reportBrokenScreen', brokenScreenSchema, { onboarded: false, public: true, rate: [20, 86400] }, async (_ctx, d) => {
  const message = cleanFault(d.message) || 'Unknown error';
  const all = db.collection('brokenScreens');
  const ref = all.doc(createHash('sha256').update(`${d.screen}|${message}`).digest('hex').slice(0, 20));
  const room = (await all.where('status', '==', 'open').count().get()).data().count < OPEN_MAX;
  const news = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as BrokenScreen | undefined;
    if (!cur) {
      if (!room) return null;
      const fresh: Omit<BrokenScreen, 'firstAt' | 'lastAt'> = { screen: d.screen, message, frames: d.frames, version: d.version, versions: [d.version], devices: [d.device], count: 1, status: 'open' };
      tx.set(ref, { ...fresh, firstAt: now(), lastAt: now() });
      return 'new' as const;
    }
    // Someone who has not loaded the fixed version yet will still run into it. That is not news.
    const back = cur.status === 'done' && !cur.versions.includes(d.version);
    tx.update(ref, {
      count: FieldValue.increment(1),
      lastAt: now(),
      devices: [...new Set([d.device, ...cur.devices])].slice(0, 6),
      versions: [...new Set([d.version, ...cur.versions])].slice(0, 20),
      ...(cur.versions.includes(d.version) ? {} : { version: d.version, frames: d.frames }),
      ...(back ? { status: 'open', settledAt: null } : {}),
    });
    return back ? ('back' as const) : null;
  });
  if (!news) return;
  const today = (await all.where('firstAt', '>', Timestamp.fromMillis(Date.now() - DAY_MS)).count().get()).data().count;
  if (today > NEWS_PER_DAY) return;
  await notifyMany(await adminUids(), { type: 'admin', title: news === 'new' ? 'A screen broke for someone' : 'A screen that was fixed broke again', body: `${d.screen} · ${message}`.slice(0, 160), link: LINK, tag: `broken_${ref.id}` });
  await emailSupport('A screen broke for someone', `${d.screen}\n${message}\n${d.device}\nVersion ${d.version}`);
});

action('adminSettleFeedback', z.object({ kind: z.enum(['feedback', 'broken']), id: idSchema, done: z.boolean() }), { admin: true }, async (_ctx, d) => {
  const ref = db.doc(`${d.kind === 'feedback' ? 'feedback' : 'brokenScreens'}/${d.id}`);
  ensure((await ref.get()).exists, 'not-found', 'That is no longer there.');
  await ref.update({ status: d.done ? 'done' : 'open', settledAt: d.done ? now() : null });
});

/** Kept for ninety days after it was dealt with, like reports. */
export async function clearOldFeedback(at = Date.now()) {
  const before = Timestamp.fromMillis(at - 90 * DAY_MS);
  await deleteQuery(db.collection('feedback').where('settledAt', '<', before));
  await deleteQuery(db.collection('brokenScreens').where('settledAt', '<', before));
}
