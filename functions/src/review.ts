/** The public-library review pipeline: mechanical checks, then the AI reviewer, failing closed (§13.2). */
import { z } from 'zod';
import { REVIEW_JSON_SCHEMA, REVIEW_SYSTEM_PROMPT, formatRange, idSchema, mechanicalCheck, normalizeReview, parseRangeId, type Plan, type PlanDay, type ReviewFinding, type ReviewResult } from '@app/shared';
import { action, db, ensure, now } from './core';
import { alertAdmins } from './admin';
import { passageText } from './bibleText';
import { notify } from './notify';
import { ModelError, aiConfig, chatJson } from './openrouter';
import { AI_REVIEW_MODEL } from './params';
import { loadDays, publishRevision } from './plans';

const MAX_DOC_CHARS = 120_000;

/** The text handed to the reviewer: the devotional, then the real text of every cited passage with context. */
export function buildReviewInput(meta: { title: string; description: string }, days: PlanDay[]): string {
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
  if (doc.length > MAX_DOC_CHARS) doc = `${doc.slice(0, MAX_DOC_CHARS)}\n[The devotional was cut off here because of its length.]\n</devotional>`;
  let passages = '';
  for (const text of cited.values()) {
    if (passages.length + text.length > 80_000) break;
    passages += `\n\n${text}`;
  }
  return `${doc}\n\n<cited_passages>${passages}\n</cited_passages>\n\nReview the devotional above against the FLAG list and return the JSON verdict.`;
}

export type ReviewOutcome = { stage: 'mechanical'; findings: ReviewFinding[] } | { stage: 'ai'; result: ReviewResult; model: string } | { stage: 'error'; message: string; model: string };

/** Runs both stages without writing anything. Used by the pipeline, the author's pre-submit check, and the eval. */
export async function reviewContent(meta: { title: string; description: string }, days: PlanDay[]): Promise<ReviewOutcome> {
  const findings = mechanicalCheck({ ...meta, days });
  if (findings.length) return { stage: 'mechanical', findings };
  const model = AI_REVIEW_MODEL.value();
  const input = buildReviewInput(meta, days);
  let lastError = 'unknown error';
  // Two attempts at a usable verdict. Anything else is an error, and errors hold the devotional.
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

type QueuedPlan = Plan & { review?: { state: string; revision: number } };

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
  const hold = async (summary: string, report: Record<string, unknown>) => {
    await reports.add({ revision, ...report, createdAt: now() });
    await ref.update({ status: 'held', 'review.state': 'done', updatedAt: now() });
    await alertAdmins('A devotional needs your review', `“${meta.title}” by ${claimed.authorName}: ${summary}`, `review_${planId}_${revision}`, { kind: 'review', planId, path: `plans/${planId}`, link: '/admin?tab=review' });
    if (author) await notify(author, { type: 'plan_review', title: 'Your devotional is under review', body: `“${meta.title}” is being looked at by a person. You will hear back soon.`, link, tag: `rv_${planId}` });
  };

  try {
    const cfg = await aiConfig();
    const days = await loadDays(planId, revision);
    const mechanical = mechanicalCheck({ ...meta, days });
    if (mechanical.length) {
      await reports.add({ revision, stage: 'mechanical', verdict: 'flag', categories: [], findings: mechanical, summary: 'Some things need fixing before this can be reviewed.', model: null, createdAt: now() });
      await ref.update({ status: 'changes_requested', rejectionReason: 'Some things need fixing before this can be published. See the notes on each day.', 'review.state': 'done', updatedAt: now() });
      if (author) await notify(author, { type: 'plan_review', title: 'Your devotional needs a few fixes', body: mechanical[0]!.issue, link, tag: `rv_${planId}` });
      return;
    }
    if (!cfg.enabled || cfg.spentUsd >= cfg.monthlyBudgetUsd) return void (await hold('AI review is unavailable (switched off or over budget), so it was held for you.', { stage: 'error', verdict: 'error', categories: [], findings: [], summary: 'AI review unavailable.', model: null }));
    const outcome = await reviewContent(meta, days);
    if (outcome.stage === 'ai' && outcome.result.verdict === 'pass') {
      await reports.add({ revision, stage: 'ai', ...outcome.result, model: outcome.model, createdAt: now() });
      await publishRevision(planId, revision, { listed: true, 'review.state': 'done' });
      if (author) await notify(author, { type: 'plan_review', title: 'Your devotional is published', body: `“${meta.title}” is now in the public library.`, link, tag: `rv_${planId}` });
    } else if (outcome.stage === 'ai') {
      await hold(outcome.result.summary || 'The reviewer flagged it.', { stage: 'ai', ...outcome.result, model: outcome.model });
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
  const link = `/plans/${d.planId}`;
  if (d.decision === 'approve') {
    // Publish what was actually reviewed, never a later edit that nobody has looked at.
    const reviewed = plan.status === 'unpublished' && plan.liveRevision !== null ? plan.liveRevision : (plan.review?.revision ?? plan.latestRevision);
    await publishRevision(d.planId, reviewed, { listed: true, reportCount: 0 });
    if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: 'Your devotional is published', body: `“${plan.title}” is now in the public library.`, link, tag: `rv_${d.planId}` });
  } else {
    // A rejected new revision leaves any earlier approved revision in place, unless the item was pulled after reports.
    const pulled = plan.status === 'unpublished';
    await ref.update({ status: d.decision === 'reject' ? 'rejected' : 'changes_requested', rejectionReason: d.reason, updatedAt: now(), ...(pulled ? { listed: false, liveRevision: null, featured: false } : {}) });
    if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: d.decision === 'reject' ? 'Your devotional was not accepted' : 'Changes requested on your devotional', body: d.reason.slice(0, 160), link, tag: `rv_${d.planId}` });
  }
  await ref.collection('reviews').add({ revision: plan.review?.revision ?? plan.latestRevision, stage: 'human', verdict: d.decision, categories: [], findings: [], summary: d.reason, model: null, by: ctx.uid, createdAt: now() });
  // The decision answers the reports that led here, so they stop counting toward the unpublish threshold.
  const reported = await db.collection('reports').where('targetPath', '==', `plans/${d.planId}`).where('status', '==', 'open').get();
  await Promise.all(reported.docs.map((r) => r.ref.update({ status: 'resolved', resolvedBy: ctx.uid, resolvedAt: now() })));
  const open = await db.collection('adminQueue').where('planId', '==', d.planId).where('status', '==', 'open').get();
  await Promise.all(open.docs.map((q) => q.ref.update({ status: 'done' })));
});
