/**
 * What moderation remembers about a devotional and its author. None of it is on the plan document (which readers can
 * open) and none of it depends on the plan's current status, which the author can change by resubmitting or
 * withdrawing. `plans/{id}/internal/moderation` and `users/{uid}/private/publishing` are written by Functions only
 * and no client can read them.
 */
import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, db } from './core';

export interface PlanModeration {
  /** A person rejected it or asked for changes, or it was taken down. From then on only a person publishes it. */
  needsHuman?: boolean;
  /** The newest revision a person rejected or sent back. The author must submit a newer one. */
  decidedRevision?: number;
  /** The revision waiting for a person, while one is. */
  heldRevision?: number | null;
}

export const planModerationRef = (planId: string) => db.doc(`plans/${planId}/internal/moderation`);

export async function planModeration(planId: string): Promise<PlanModeration> {
  return ((await planModerationRef(planId).get()).data() as PlanModeration | undefined) ?? {};
}

/** Marks a devotional so that no later submission of it is published without a person. */
export async function requireHumanReview(planId: string, why: 'rejected' | 'changes' | 'reports' | 'admin') {
  await planModerationRef(planId).set({ needsHuman: true, reasons: FieldValue.arrayUnion(why) }, { merge: true });
}

const REJECTION_WINDOW_MS = 30 * 86400_000;
const publishingRef = (uid: string) => db.doc(`users/${uid}/private/publishing`);

/** Adds one rejection by a site reviewer to the author's record. */
export async function recordRejection(uid: string, planId: string) {
  await db.runTransaction(async (tx) => {
    const log = (((await tx.get(publishingRef(uid))).data()?.rejections as { planId: string; at: Timestamp }[] | undefined) ?? []).slice(-49);
    tx.set(publishingRef(uid), { rejections: [...log, { planId, at: Timestamp.now() }] }, { merge: true });
  });
}

/** How many of the author's public submissions a reviewer rejected in the last 30 days. */
export async function recentRejections(uid: string): Promise<number> {
  const log = ((await publishingRef(uid).get()).data()?.rejections as { at?: Timestamp }[] | undefined) ?? [];
  return log.filter((r) => (r.at?.toMillis?.() ?? 0) > Date.now() - REJECTION_WINDOW_MS).length;
}

const canonical = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
};

/** A fingerprint of what a reviewer is shown for one revision: its title, description and every day. */
export function contentHash(meta: unknown, days: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(canonical({ meta: meta ?? null, days }))).digest('hex');
}

/** The fingerprint of a stored revision, read inside a transaction when one is given. */
export async function revisionHash(planId: string, revision: number, tx?: FirebaseFirestore.Transaction): Promise<string> {
  const rev = db.doc(`plans/${planId}/revisions/${revision}`);
  const [r, d] = tx ? await Promise.all([tx.get(rev), tx.get(rev.collection('days'))]) : await Promise.all([rev.get(), rev.collection('days').get()]);
  const days = d.docs.map((x) => x.data()).sort((a, b) => (a.n as number) - (b.n as number));
  return contentHash(r.data()?.meta, days);
}
