/** The public-library review pipeline: mechanical checks, then the AI reviewer, failing closed (§13.2). */
import { z } from 'zod';
import { REVIEW_JSON_SCHEMA, REVIEW_SYSTEM_PROMPT, formatRange, idSchema, mechanicalCheck, normalizeReview, parseRangeId, type Plan, type PlanDay, type ReviewFinding, type ReviewResult } from '@app/shared';
import { FieldValue, action, db, ensure, now } from './core';
import { alertAdmins } from './admin';
import { passageText } from './bibleText';
import { notify } from './notify';
import { ModelError, aiConfig, chatJson } from './openrouter';
import { AI_REVIEW_MODEL } from './params';
import { planModeration, planModerationRef, recordRejection, requireHumanReview } from './moderation';
import { loadDays, publishRevision } from './plans';

const MAX_DOC_CHARS = 120_000;
const MAX_PASSAGE_CHARS = 80_000;

/**
 * The text handed to the reviewer: the devotional, then the real text of every cited passage with context. When the
 * devotional or its passages do not fit, `seen.complete` is set to false: a verdict on part of a submission is not a
 * verdict on the submission, so the caller must not treat a "pass" as one.
 */
export function buildReviewInput(meta: { title: string; description: string }, days: PlanDay[], seen: { complete: boolean } = { complete: true }): string {
  const out: string[] = ['<devotional>', `Title: ${meta.title}`, `Description: ${meta.description}`];
  const cited = new Map<string, string>();
  const cite = (ref: string) => {
    const r = parseRangeId(ref);
    if (r && !cited.has(ref)) cited.set(ref, `${formatRange(r)} (KJV, with surrounding verses):\n${passageText(r, { context: 3, maxChars: 3000 })}`);
    return r ? formatRange(r) : ref;
  };
  for (const d of days) {
    out.push(`\n--- Day ${d.n}${d.title ? `: ${d.title}` : ''} ---`);
    if (d.passages.length) out.push(`Reading: ${d.passages.map(cite).join('; ')}`);
    for (const b of d.blocks) {
      if (b.type === 'scripture') out.push(`[Scripture shown to the reader: ${cite(b.ref)}]`);
      else if (b.type === 'heading') out.push(`## ${b.text}`);
      else if (b.type === 'question') out.push(`Question: ${b.text}`);
      else if (b.type === 'prayer') out.push(`Prayer: ${b.text}`);
      else if (b.type === 'quote') out.push(`Quote (not Scripture) from ${b.source || 'unknown'}: ${b.text}`);
      else out.push(b.text);
    }
  }
  out.push('</devotional>');
  let doc = out.join('\n');
  if (doc.length > MAX_DOC_CHARS) {
    seen.complete = false;
    doc = `${doc.slice(0, MAX_DOC_CHARS)}\n[The devotional was cut off here because of its length.]\n</devotional>`;
  }
  let passages = '';
  for (const text of cited.values()) {
    if (passages.length + text.length > MAX_PASSAGE_CHARS) {
      seen.complete = false;
      break;
    }
    passages += `\n\n${text}`;
  }
  return `${doc}\n\n<cited_passages>${passages}\n</cited_passages>\n\nReview the devotional above against the FLAG list and return the JSON verdict.`;
}

export type ReviewOutcome =
  | { stage: 'mechanical'; findings: ReviewFinding[] }
  | { stage: 'ai'; result: ReviewResult; model: string }
  | { stage: 'error'; message: string; model: string }
  /** The reviewer could not be shown all of it. Never a pass: a person reads it instead. */
  | { stage: 'oversize'; message: string };

export const OVERSIZE_MESSAGE = 'It is too long for the automatic reviewer to read in full.';

/** Two attempts at a usable verdict on an input the reviewer sees whole. Anything else is an error, and errors hold the devotional. */
export async function askReviewer(input: string): Promise<Extract<ReviewOutcome, { stage: 'ai' | 'error' }>> {
  const model = AI_REVIEW_MODEL.value();
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chatJson({ model, schemaName: 'review', schema: REVIEW_JSON_SCHEMA, maxTokens: 2000, temperature: 0, timeoutMs: 120_000, messages: [{ role: 'system', content: REVIEW_SYSTEM_PROMPT }, { role: 'user', content: input }] });
      const result = normalizeReview(raw);
      if (result) return { stage: 'ai', result, model };
      lastError = 'The reviewer returned JSON in the wrong shape.';
    } catch (e) {
      lastError = e instanceof ModelError ? e.message : String(e);
    }
  }
  return { stage: 'error', message: lastError, model };
}

/** Runs both stages without writing anything. Used by the pipeline and the eval; the author's check runs the same steps. */
export async function reviewContent(meta: { title: string; description: string }, days: PlanDay[]): Promise<ReviewOutcome> {
  const findings = mechanicalCheck({ ...meta, days });
  if (findings.length) return { stage: 'mechanical', findings };
  const seen = { complete: true };
  const input = buildReviewInput(meta, days, seen);
  // A verdict on a cut-off copy says nothing about the rest, and "pass" would publish all of it.
  if (!seen.complete) return { stage: 'oversize', message: OVERSIZE_MESSAGE };
  return askReviewer(input);
}

type QueuedPlan = Plan & { review?: { state: string; revision: number; hash?: string } };

/** Trigger body for plans/{id}: picks up a queued public submission, reviews it, and applies the outcome. */
export async function runQueuedReview(planId: string): Promise<void> {
  const ref = db.doc(`plans/${planId}`);
  // Claim the job so a retried or duplicate event does not review twice.
  const claimed = await db.runTransaction(async (tx) => {
    const plan = (await tx.get(ref)).data() as QueuedPlan | undefined;
    if (!plan || plan.scope !== 'public' || plan.status !== 'in_review' || plan.review?.state !== 'queued') return null;
    tx.update(ref, { 'review.state': 'running', 'review.startedAt': now() });
    return plan;
  });
  if (!claimed) return;
  const revision = claimed.review!.revision;
  const revDoc = (await ref.collection('revisions').doc(String(revision)).get()).data();
  const meta = { title: (revDoc?.meta?.title as string | undefined) ?? claimed.title, description: (revDoc?.meta?.description as string | undefined) ?? claimed.description };
  const author = claimed.authorUid;
  const link = `/plans/${planId}`;
  const reports = ref.collection('reviews');
  /** Applies an outcome only while this submission is still the one waiting: the author may have withdrawn it meanwhile. */
  const settle = (patch: Record<string, unknown>) =>
    db.runTransaction(async (tx) => {
      const plan = (await tx.get(ref)).data() as QueuedPlan | undefined;
      if (!plan || plan.scope !== 'public' || plan.status !== 'in_review' || plan.review?.state !== 'running' || plan.review.revision !== revision) return false;
      tx.update(ref, { ...patch, 'review.state': 'done', updatedAt: now() });
      return true;
    });
  const hold = async (summary: string, report: Record<string, unknown>) => {
    await reports.add({ revision, ...report, createdAt: now() });
    if (!(await settle({ status: 'held' }))) return;
    await planModerationRef(planId).set({ heldRevision: revision }, { merge: true });
    await alertAdmins('A devotional needs your review', `“${meta.title}” by ${claimed.authorName}: ${summary}`, `review_${planId}_${revision}`, { kind: 'review', planId, path: `plans/${planId}`, link: '/admin?tab=review' });
    if (author) await notify(author, { type: 'plan_review', title: 'Your devotional is under review', body: `“${meta.title}” is being looked at by a person. You will hear back soon.`, link, tag: `rv_${planId}` });
  };

  try {
    const cfg = await aiConfig();
    const days = await loadDays(planId, revision);
    const mechanical = mechanicalCheck({ ...meta, days });
    if (mechanical.length) {
      await reports.add({ revision, stage: 'mechanical', verdict: 'flag', categories: [], findings: mechanical, summary: 'Some things need fixing before this can be reviewed.', model: null, createdAt: now() });
      if (!(await settle({ status: 'changes_requested', rejectionReason: 'Some things need fixing before this can be published. See the notes on each day.' }))) return;
      if (author) await notify(author, { type: 'plan_review', title: 'Your devotional needs a few fixes', body: mechanical[0]!.issue, link, tag: `rv_${planId}` });
      return;
    }
    // Once a person has rejected it, sent it back, or it was taken down, a person decides every later submission;
    // so does a submission of the very revision a person was already asked to look at.
    const mod = await planModeration(planId);
    const human = mod.needsHuman === true || mod.heldRevision === revision;
    if (!cfg.enabled || cfg.spentUsd >= cfg.monthlyBudgetUsd) return void (await hold('AI review is unavailable (switched off or over budget), so it was held for you.', { stage: 'error', verdict: 'error', categories: [], findings: [], summary: 'AI review unavailable.', model: null }));
    const outcome = await reviewContent(meta, days);
    if (outcome.stage === 'ai' && outcome.result.verdict === 'pass' && !human) {
      await reports.add({ revision, stage: 'ai', ...outcome.result, model: outcome.model, createdAt: now() });
      // Publish only what was reviewed: the revision must still be the one submitted, unchanged, and still waiting.
      const problem = await publishRevision(planId, revision, { listed: true, 'review.state': 'done' }, (plan: QueuedPlan, hash) => {
        if (plan.scope !== 'public' || plan.status !== 'in_review' || plan.review?.state !== 'running' || plan.review.revision !== revision) return 'withdrawn';
        return claimed.review!.hash && plan.review.hash === claimed.review!.hash && hash === claimed.review!.hash ? null : 'changed';
      });
      if (problem === 'changed') return void (await hold('It changed while it was being reviewed, so what was reviewed is not what would be published. It was held for you.', { stage: 'error', verdict: 'error', categories: [], findings: [], summary: 'The revision changed during review.', model: null }));
      if (problem) return;
      if (author) await notify(author, { type: 'plan_review', title: 'Your devotional is published', body: `“${meta.title}” is now in the public library.`, link, tag: `rv_${planId}` });
    } else if (outcome.stage === 'ai') {
      const passed = outcome.result.verdict === 'pass';
      await hold(passed ? 'It was rejected, sent back or taken down before, so it needs your decision. The automatic reviewer found nothing this time.' : outcome.result.summary || 'The reviewer flagged it.', { stage: 'ai', ...outcome.result, model: outcome.model });
    } else if (outcome.stage === 'oversize') {
      await hold(`${outcome.message} It was held for you.`, { stage: 'error', verdict: 'error', categories: [], findings: [], summary: outcome.message, model: null });
    } else if (outcome.stage === 'error') {
      await hold(`The automatic review failed (${outcome.message}), so it was held for you.`, { stage: 'error', verdict: 'error', categories: [], findings: [], summary: outcome.message, model: outcome.model });
    }
  } catch (e) {
    console.error('review failed', planId, e);
    await hold('The automatic review crashed, so it was held for you.', { stage: 'error', verdict: 'error', categories: [], findings: [], summary: String(e), model: null }).catch((x) => console.error('hold failed', x));
  }
}

/** The human decision on a held or unpublished devotional. */
action('adminReviewDecision', z.object({ planId: idSchema, decision: z.enum(['approve', 'reject', 'changes']), reason: z.string().trim().max(2000).default('') }), { admin: true }, async (ctx, d) => {
  const ref = db.doc(`plans/${d.planId}`);
  const plan = (await ref.get()).data() as QueuedPlan | undefined;
  ensure(plan, 'not-found', 'That devotional could not be found.');
  ensure(d.decision === 'approve' || d.reason, 'invalid-argument', 'Give the author a reason.');
  // Only something submitted to the library and not withdrawn since: a decision must not publish what its author took back.
  ensure(plan.scope === 'public' && plan.status !== 'in_review', 'failed-precondition', 'This is not waiting for a decision. The author may have withdrawn it.');
  const link = `/plans/${d.planId}`;
  const pulled = plan.status === 'unpublished';
  const decided = plan.review?.revision ?? plan.latestRevision;
  if (d.decision === 'approve') {
    // Publish what was actually reviewed, never a later edit that nobody has looked at.
    const reviewed = pulled && plan.liveRevision !== null ? plan.liveRevision : decided;
    const expected = !pulled ? plan.review?.hash : undefined;
    const problem = await publishRevision(d.planId, reviewed, { listed: true, reportCount: 0 }, (_p, hash) => (expected && hash !== expected ? 'changed' : null));
    ensure(!problem, 'failed-precondition', 'This changed after it was submitted. Ask the author to submit it again.');
    if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: 'Your devotional is published', body: `“${plan.title}” is now in the public library.`, link, tag: `rv_${d.planId}` });
  } else {
    // A rejected new revision leaves any earlier approved revision in place, unless the item was pulled after reports.
    await ref.update({ status: d.decision === 'reject' ? 'rejected' : 'changes_requested', rejectionReason: d.reason, updatedAt: now(), ...(pulled ? { listed: false, liveRevision: null, featured: false } : {}) });
    // What was taken down is no longer an approved revision for anyone still holding a link to it.
    if (pulled && plan.liveRevision !== null) await ref.collection('revisions').doc(String(plan.liveRevision)).set({ published: false }, { merge: true });
    // Remembered apart from the status, which the author changes by submitting again.
    await requireHumanReview(d.planId, d.decision === 'reject' ? 'rejected' : 'changes');
    await planModerationRef(d.planId).set({ decidedRevision: Math.max(decided, pulled ? (plan.liveRevision ?? 0) : 0) }, { merge: true });
    if (d.decision === 'reject' && plan.authorUid) await recordRejection(plan.authorUid, d.planId);
    if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: d.decision === 'reject' ? 'Your devotional was not accepted' : 'Changes requested on your devotional', body: d.reason.slice(0, 160), link, tag: `rv_${d.planId}` });
  }
  await planModerationRef(d.planId).set({ heldRevision: FieldValue.delete() }, { merge: true });
  await ref.collection('reviews').add({ revision: decided, stage: 'human', verdict: d.decision, categories: [], findings: [], summary: d.reason, model: null, by: ctx.uid, createdAt: now() });
  // The decision answers the reports that led here, so they stop counting toward the unpublish threshold.
  const reported = await db.collection('reports').where('targetPath', '==', `plans/${d.planId}`).where('status', '==', 'open').get();
  await Promise.all(reported.docs.map((r) => r.ref.update({ status: 'resolved', resolvedBy: ctx.uid, resolvedAt: now() })));
  const open = await db.collection('adminQueue').where('planId', '==', d.planId).where('status', '==', 'open').get();
  await Promise.all(open.docs.map((q) => q.ref.update({ status: 'done' })));
});
