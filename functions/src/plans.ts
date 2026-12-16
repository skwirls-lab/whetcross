/** Plans and devotionals: authoring, scopes, enrollment, group runs, and day completion (§12A). */
import { z } from 'zod';
import { LIMITS, XP, addDays, builtinPlan, idSchema, isBuiltinPlanId, localDateSchema, planDaySchema, planMetaSchema, planTextSize, toLocalDate, type Enrollment, type AccountStanding, type Group, type Plan, type PlanDay, type PlanRun, type PlanScope } from '@app/shared';
import { FieldValue, action, commitInChunks, db, ensure, fail, getMemberIndex, getProfile, getSettings, now, type Ctx } from './core';
import { addGroupXp, postGroupEvent } from './groupProgress';
import { notify, notifyMany } from './notify';
import { isChurchAdmin } from './churches';
import { contentHash, planModeration, recentRejections, requireHumanReview, revisionHash } from './moderation';

type Op = (b: FirebaseFirestore.WriteBatch) => void;

const planRef = (id: string) => db.doc(`plans/${id}`);

async function ownPlan(ctx: Ctx, id: string) {
  const snap = await planRef(id).get();
  ensure(snap.exists, 'not-found', 'That plan could not be found.');
  const plan = snap.data() as Plan;
  ensure(plan.authorUid === ctx.uid || ctx.admin, 'permission-denied', 'Only the author can change this plan.');
  return plan;
}

export async function loadDays(planId: string, revision: number): Promise<PlanDay[]> {
  const snap = await planRef(planId).collection('revisions').doc(String(revision)).collection('days').get();
  return snap.docs.map((d) => d.data() as PlanDay).sort((a, b) => a.n - b.n);
}

/** Saves the author's working copy. Editing something already live or in review starts a new revision. */
action(
  'savePlan',
  z.object({ planId: idSchema.optional(), meta: planMetaSchema, days: z.array(planDaySchema).min(1).max(LIMITS.planDaysMax) }),
  { verified: true, rate: [120, 3600] },
  async (ctx, d) => {
    const days = d.days.map((x, i) => ({ ...x, n: i + 1 }));
    ensure(planTextSize({ ...d.meta, days }) <= LIMITS.planTotalCharsMax, 'invalid-argument', 'This is too long to save as one plan. Please split it into more than one.');
    const hasContent = days.some((x) => x.blocks.length > 0);
    const profile = (await getProfile(ctx.uid))!;
    let id = d.planId;
    let revision = 1;
    if (id) {
      const plan = await ownPlan(ctx, id);
      // A revision that is live, or that a reviewer has already looked at, is never edited in place: the edit starts
      // the next revision, so a decision about the reviewed one can only ever publish what was reviewed.
      const reviewed = (plan as Plan & { review?: { revision?: number } }).review?.revision === plan.latestRevision;
      const locked = plan.latestRevision === plan.liveRevision || reviewed || plan.status === 'in_review' || plan.status === 'held';
      ensure(plan.status !== 'in_review', 'failed-precondition', 'This is being reviewed right now. You can edit it again in a moment.');
      // Held for a person: what they are reading must not change under them. The author edits again after the decision.
      ensure(plan.status !== 'held', 'failed-precondition', 'This is waiting for a reviewer. You can edit it again once they have decided.');
      revision = locked ? plan.latestRevision + 1 : plan.latestRevision;
      // While a revision is live, readers keep seeing its title and length. The edit waits in the new revision (which
      // only the author can read) until that revision is published: unreviewed words never sit on the plan document.
      const shown = plan.liveRevision === null ? { ...d.meta, dayCount: days.length, hasContent } : {};
      await planRef(id).update({ ...shown, pendingMeta: FieldValue.delete(), latestRevision: revision, status: plan.latestRevision === plan.liveRevision ? plan.status : 'draft', updatedAt: now() });
    } else {
      const mine = await db.collection('plans').where('authorUid', '==', ctx.uid).count().get();
      ensure(mine.data().count < 200, 'resource-exhausted', 'You have reached the limit of 200 plans.');
      const ref = db.collection('plans').doc();
      id = ref.id;
      const plan: Omit<Plan, 'createdAt' | 'updatedAt'> = { ...d.meta, authorUid: ctx.uid, authorName: profile.displayName, churchId: null, churchName: null, groupId: null, scope: 'private', status: 'draft', dayCount: days.length, hasContent, liveRevision: null, latestRevision: 1, listed: false, featured: false, usedBy: 0, reportCount: 0, rejectionReason: '' };
      await ref.set({ ...plan, createdAt: now(), updatedAt: now() });
    }
    const col = planRef(id).collection('revisions').doc(String(revision)).collection('days');
    const existing = await col.select().get();
    const ops: Op[] = days.map((day) => (b: FirebaseFirestore.WriteBatch) => b.set(col.doc(String(day.n)), day));
    for (const e of existing.docs) if (Number(e.id) > days.length) ops.push((b) => b.delete(e.ref));
    ops.push((b) => b.set(planRef(id).collection('revisions').doc(String(revision)), { n: revision, meta: d.meta, dayCount: days.length, hasContent, savedAt: now() }));
    await commitInChunks(ops);
    return { planId: id, revision };
  },
);

/**
 * Makes a revision the one readers see, in one transaction. `guard` is shown the plan as it is now and the fingerprint
 * of the revision's content; if it returns a reason, nothing is published and the reason is returned.
 */
export async function publishRevision(planId: string, revision: number, extra: Record<string, unknown> = {}, guard?: (plan: any, hash: string) => string | null): Promise<string | null> {
  const revRef = planRef(planId).collection('revisions').doc(String(revision));
  return db.runTransaction(async (tx) => {
    const [p, r, d] = await Promise.all([tx.get(planRef(planId)), tx.get(revRef), tx.get(revRef.collection('days'))]);
    if (!p.exists) return 'gone';
    const rev = r.data();
    const problem = guard?.(p.data(), contentHash(rev?.meta, d.docs.map((x) => x.data()).sort((a, b) => (a.n as number) - (b.n as number)))) ?? null;
    if (problem) return problem;
    tx.update(planRef(planId), { ...(rev?.meta ?? {}), dayCount: rev?.dayCount ?? FieldValue.delete(), ...(typeof rev?.hasContent === 'boolean' ? { hasContent: rev.hasContent } : {}), liveRevision: revision, status: 'published', rejectionReason: '', pendingMeta: FieldValue.delete(), updatedAt: now(), ...extra });
    // Readers may open a revision once it has been published; the rules read this flag.
    tx.set(revRef, { published: true }, { merge: true });
    return null;
  });
}

action(
  'submitPlan',
  z.object({ planId: idSchema, scope: z.enum(['private', 'group', 'church', 'public']), groupId: idSchema.optional(), churchId: idSchema.optional() }),
  { verified: true, rate: [20, 86400] },
  async (ctx, d) => {
    const plan = await ownPlan(ctx, d.planId);
    ensure(plan.status !== 'in_review', 'failed-precondition', 'This is already being reviewed.');
    // A person has been asked to look at it. Submitting again, to any audience, would take the decision out of their hands.
    ensure(plan.status !== 'held', 'failed-precondition', 'This is waiting for a reviewer. You will hear back once they have decided.');
    const idx = await getMemberIndex(ctx.uid);
    const base = { scope: d.scope as PlanScope, groupId: null as string | null, churchId: null as string | null, churchName: null as string | null };
    if (d.scope === 'private') return void (await publishRevision(d.planId, plan.latestRevision, { ...base, listed: false }));
    if (d.scope === 'group') {
      ensure(d.groupId && idx.groupIds.includes(d.groupId), 'permission-denied', 'Choose one of your groups.');
      return void (await publishRevision(d.planId, plan.latestRevision, { ...base, groupId: d.groupId, listed: false }));
    }
    if (d.scope === 'church') {
      ensure(d.churchId && (idx.churchIds ?? []).includes(d.churchId), 'permission-denied', 'Choose your church.');
      const church = (await db.doc(`churches/${d.churchId}`).get()).data();
      ensure(church, 'not-found', 'Church not found.');
      const scope = { ...base, churchId: d.churchId, churchName: church.name as string, listed: false };
      if (await isChurchAdmin(ctx, d.churchId)) return void (await publishRevision(d.planId, plan.latestRevision, scope));
      await planRef(d.planId).update({ ...scope, status: 'in_review', reviewKind: 'church', updatedAt: now() });
      const admins = await db.collection(`churches/${d.churchId}/members`).where('role', '==', 'admin').get();
      await notifyMany(admins.docs.map((a) => a.id), { type: 'plan_review', title: church.name, body: `“${plan.title}” is waiting for your approval.`, link: `/churches/${d.churchId}?tab=plans`, tag: `cp_${d.planId}` });
      return;
    }
    // Public library: AI-first review, run by the trigger on this document.
    const standing = (await db.doc(`users/${ctx.uid}/private/standing`).get()).data() as AccountStanding | undefined;
    ensure(!standing?.suspendedFromPublishing, 'permission-denied', 'Publishing to the public library is turned off for this account. Contact support if you think this is a mistake.');
    // Taken out of the library by reports or by an administrator: only an administrator puts it back.
    ensure(!(plan.status === 'unpublished' && plan.scope === 'public'), 'failed-precondition', 'This was taken out of the library. An administrator needs to look at it before it can be listed again.');
    // After a person rejects it or asks for changes, the same revision cannot simply be sent again.
    const mod = await planModeration(d.planId);
    ensure(!(typeof mod.decidedRevision === 'number' && plan.latestRevision <= mod.decidedRevision), 'failed-precondition', 'A reviewer has already decided on this version. Edit it before submitting again.');
    // Authors with several recent rejections must wait before submitting again. The count is the reviewers' own
    // record, not the plans' current status, which the author can change.
    ensure((await recentRejections(ctx.uid)) < 3, 'resource-exhausted', 'Several of your recent submissions were not accepted. Please wait a while before submitting again.');
    const church = plan.churchId ?? (idx.churchIds ?? [])[0] ?? null;
    const churchName = church ? (((await db.doc(`churches/${church}`).get()).data()?.name as string | undefined) ?? null) : null;
    // The fingerprint of what is being submitted: only content that still matches it is ever published.
    const hash = await revisionHash(d.planId, plan.latestRevision);
    await planRef(d.planId).update({ scope: 'public', groupId: null, churchId: church, churchName, status: 'in_review', reviewKind: 'public', review: { state: 'queued', revision: plan.latestRevision, hash, requestedAt: now() }, updatedAt: now() });
    return { status: 'in_review' };
  },
);

action('reviewChurchPlan', z.object({ planId: idSchema, approve: z.boolean(), reason: z.string().trim().max(1000).default('') }), {}, async (ctx, d) => {
  const plan = (await planRef(d.planId).get()).data() as (Plan & { reviewKind?: string }) | undefined;
  ensure(plan && plan.scope === 'church' && plan.churchId && plan.status === 'in_review', 'not-found', 'Nothing is waiting for approval.');
  ensure(await isChurchAdmin(ctx, plan.churchId), 'permission-denied', 'Only church admins can approve plans.');
  if (d.approve) await publishRevision(d.planId, plan.latestRevision);
  else await planRef(d.planId).update({ status: 'rejected', rejectionReason: d.reason, updatedAt: now() });
  if (plan.authorUid) await notify(plan.authorUid, { type: 'plan_review', title: d.approve ? 'Your plan was approved' : 'Your plan was not approved', body: d.approve ? `“${plan.title}” is now available to your church.` : d.reason || `“${plan.title}” was not approved.`, link: `/plans/${d.planId}` });
});

action('unpublishPlan', z.object({ planId: idSchema }), {}, async (ctx, d) => {
  const plan = (await planRef(d.planId).get()).data() as Plan | undefined;
  ensure(plan, 'not-found', 'That plan could not be found.');
  let allowed = ctx.admin || plan.authorUid === ctx.uid;
  if (!allowed && plan.scope === 'group' && plan.groupId) allowed = ['owner', 'leader'].includes((await db.doc(`groups/${plan.groupId}/members/${ctx.uid}`).get()).data()?.role);
  if (!allowed && plan.scope === 'church' && plan.churchId) allowed = await isChurchAdmin(ctx, plan.churchId);
  ensure(allowed, 'permission-denied', 'You cannot unpublish this plan.');
  const own = plan.authorUid === ctx.uid;
  await planRef(d.planId).update({ status: own ? 'draft' : 'unpublished', liveRevision: null, listed: false, featured: false, scope: own ? 'private' : plan.scope, updatedAt: now() });
  if (own) {
    // Withdrawn: nobody is waiting to decide on it any more.
    const open = await db.collection('adminQueue').where('planId', '==', d.planId).where('status', '==', 'open').get();
    await Promise.all(open.docs.map((q) => q.ref.update({ status: 'done' })));
  } else if (ctx.admin && plan.scope === 'public') await requireHumanReview(d.planId, 'admin');
  if (plan.authorUid && !own) await notify(plan.authorUid, { type: 'plan_review', title: 'Your plan was unpublished', body: `“${plan.title}” is no longer shared.`, link: `/plans/${d.planId}` });
});

action('deletePlan', z.object({ planId: idSchema }), {}, async (ctx, d) => {
  await ownPlan(ctx, d.planId);
  await db.recursiveDelete(planRef(d.planId));
});

action('adminFeaturePlan', z.object({ planId: idSchema, featured: z.boolean() }), { admin: true }, async (_ctx, d) => {
  await planRef(d.planId).update({ featured: d.featured });
});

// ---------- doing a plan ----------

interface PlanInfo {
  title: string;
  emoji: string;
  dayCount: number;
  revision: number | null;
  plan: Plan | null;
}

async function planInfo(planId: string): Promise<PlanInfo> {
  if (isBuiltinPlanId(planId)) {
    const b = builtinPlan(planId);
    ensure(b, 'not-found', 'That plan could not be found.');
    return { title: b.title, emoji: b.emoji, dayCount: b.dayCount, revision: null, plan: null };
  }
  const plan = (await planRef(planId).get()).data() as Plan | undefined;
  ensure(plan && plan.liveRevision !== null, 'not-found', 'That plan is not available.');
  return { title: plan.title, emoji: plan.emoji, dayCount: plan.dayCount, revision: plan.liveRevision, plan };
}

async function canUsePlan(ctx: Ctx, plan: Plan | null, forGroup?: Group & { id: string }): Promise<boolean> {
  if (!plan) return true;
  if (plan.scope === 'public') return plan.listed;
  if (forGroup) return (plan.scope === 'group' && plan.groupId === forGroup.id) || (plan.scope === 'church' && plan.churchId !== null && plan.churchId === forGroup.churchId) || (plan.authorUid === ctx.uid && plan.scope !== 'private');
  if (plan.authorUid === ctx.uid) return true;
  const idx = await getMemberIndex(ctx.uid);
  if (plan.scope === 'group') return Boolean(plan.groupId && idx.groupIds.includes(plan.groupId));
  if (plan.scope === 'church') return Boolean(plan.churchId && (idx.churchIds ?? []).includes(plan.churchId));
  return false;
}

async function countUse(planId: string) {
  if (isBuiltinPlanId(planId)) await db.doc('config/builtinPlans').set({ usedBy: { [planId]: FieldValue.increment(1) } }, { merge: true });
  else await planRef(planId).update({ usedBy: FieldValue.increment(1) });
}

/**
 * Who is doing a group run and how far each of them has got. It lives under `internal`, which no client can read;
 * the run document shows only the counts worked out from it. Counts are always rewritten from this record, never
 * incremented, so joining, finishing, leaving and joining again cannot count anyone twice.
 */
interface RunProgress {
  members: Record<string, { days: number[]; finished: boolean }>;
}
type RunState = { ref: FirebaseFirestore.DocumentReference; exists: boolean; members: RunProgress['members'] };
const runProgressRef = (gid: string, runId: string) => db.doc(`groups/${gid}/internal/runp_${runId}`);

/** Reads a run's record inside a transaction. Must come before the transaction's first write. */
async function readRun(tx: FirebaseFirestore.Transaction, gid: string, runId: string): Promise<RunState> {
  const [p, r] = await Promise.all([tx.get(runProgressRef(gid, runId)), tx.get(db.doc(`groups/${gid}/planRuns/${runId}`))]);
  return { ref: r.ref, exists: r.exists, members: { ...((p.data()?.members ?? {}) as RunProgress['members']) } };
}

/** Sets one member's progress (null removes them) and replaces the run's counts with what the record now says. */
function writeRun(tx: FirebaseFirestore.Transaction, gid: string, runId: string, state: RunState, uid: string, entry: RunProgress['members'][string] | null) {
  if (!state.exists) return;
  if (entry) state.members[uid] = entry;
  else delete state.members[uid];
  const completedCounts: Record<string, number> = {};
  let finishedCount = 0;
  for (const m of Object.values(state.members)) {
    for (const day of m.days) completedCounts[String(day)] = (completedCounts[String(day)] ?? 0) + 1;
    if (m.finished) finishedCount++;
  }
  tx.set(runProgressRef(gid, runId), { members: state.members });
  tx.update(state.ref, { completedCounts, finishedCount, joinedCount: Object.keys(state.members).length });
}

/** Takes someone out of a run's counts (they left the plan, or their account is being deleted). */
export async function leaveRun(gid: string, runId: string, uid: string) {
  await db.runTransaction(async (tx) => writeRun(tx, gid, runId, await readRun(tx, gid, runId), uid, null));
}

action('startPlan', z.object({ planId: idSchema, startDate: localDateSchema.optional(), groupId: idSchema.optional(), runId: idSchema.optional() }), { rate: [40, 86400] }, async (ctx, d) => {
  const info = await planInfo(d.planId);
  const settings = await getSettings(ctx.uid);
  const today = toLocalDate(new Date(), settings.timeZone);
  const col = db.collection(`users/${ctx.uid}/enrollments`);
  let startDate = d.startDate ?? today;
  let run: PlanRun | null = null;
  if (d.runId) {
    ensure(d.groupId && (await db.doc(`groups/${d.groupId}/members/${ctx.uid}`).get()).exists, 'permission-denied', 'Join the group first.');
    run = ((await db.doc(`groups/${d.groupId}/planRuns/${d.runId}`).get()).data() as PlanRun | undefined) ?? null;
    ensure(run && run.planId === d.planId, 'not-found', 'That group plan could not be found.');
    startDate = run.startDate;
    const dup = await col.where('runId', '==', d.runId).limit(1).get();
    if (!dup.empty) return { enrollmentId: dup.docs[0]!.id };
  } else {
    ensure(await canUsePlan(ctx, info.plan), 'permission-denied', 'That plan is not available to you.');
    const active = await col.where('planId', '==', d.planId).where('finishedAt', '==', null).limit(5).get();
    const solo = active.docs.find((e) => !e.data().runId);
    if (solo) return { enrollmentId: solo.id };
  }
  const ref = col.doc();
  const e: Omit<Enrollment, 'createdAt'> = { planId: d.planId, planTitle: info.title, planEmoji: info.emoji, revision: run ? run.revision : info.revision, dayCount: run ? run.dayCount : info.dayCount, startDate, groupId: d.runId ? d.groupId! : null, runId: d.runId ?? null, completedDays: [], finishedAt: null };
  await ref.set({ ...e, createdAt: now() });
  if (d.runId) {
    const gid = d.groupId!;
    const runId = d.runId;
    await db.runTransaction(async (tx) => {
      const state = await readRun(tx, gid, runId);
      if (!state.members[ctx.uid]) writeRun(tx, gid, runId, state, ctx.uid, { days: [], finished: false });
    });
  }
  await countUse(d.planId).catch(() => {});
  return { enrollmentId: ref.id };
});

action('startGroupRun', z.object({ groupId: idSchema, planId: idSchema, startDate: localDateSchema }), { rate: [10, 86400] }, async (ctx, d) => {
  const g = await db.doc(`groups/${d.groupId}`).get();
  ensure(g.exists, 'not-found', 'Group not found.');
  const group = { id: g.id, ...(g.data() as Group) };
  const role = (await g.ref.collection('members').doc(ctx.uid).get()).data()?.role;
  ensure(role === 'owner' || role === 'leader', 'permission-denied', 'Only group leaders can start a plan for the group.');
  const info = await planInfo(d.planId);
  ensure(await canUsePlan(ctx, info.plan, group), 'permission-denied', 'Share the plan with this group (or publish it) first.');
  const active = await g.ref.collection('planRuns').where('status', '==', 'active').count().get();
  ensure(active.data().count < 5, 'failed-precondition', 'This group already has several plans running. Finish one first.');
  const ref = g.ref.collection('planRuns').doc();
  const run: Omit<PlanRun, 'createdAt'> & { joinedCount: number } = { planId: d.planId, planTitle: info.title, planEmoji: info.emoji, revision: info.revision, dayCount: info.dayCount, startDate: d.startDate, startedBy: ctx.uid, completedCounts: {}, finishedCount: 0, status: 'active', joinedCount: 1 };
  const e: Omit<Enrollment, 'createdAt'> = { planId: d.planId, planTitle: info.title, planEmoji: info.emoji, revision: info.revision, dayCount: info.dayCount, startDate: d.startDate, groupId: d.groupId, runId: ref.id, completedDays: [], finishedAt: null };
  const enr = db.collection(`users/${ctx.uid}/enrollments`).doc();
  const batch = db.batch();
  batch.set(ref, { ...run, createdAt: now() });
  batch.set(runProgressRef(d.groupId, ref.id), { members: { [ctx.uid]: { days: [], finished: false } } } satisfies RunProgress);
  batch.set(enr, { ...e, createdAt: now() });
  await batch.commit();
  await countUse(d.planId).catch(() => {});
  await postGroupEvent(d.groupId, group, `New group plan: ${info.title}, starting ${d.startDate}. Open the Plans tab to join in.`, info.emoji || '📖');
  const members = await g.ref.collection('members').select().get();
  await notifyMany(members.docs.map((m) => m.id).filter((u) => u !== ctx.uid), { type: 'group_plan', title: group.name, body: `A new plan is starting: ${info.title}.`, link: `/groups/${d.groupId}?tab=plans`, pref: 'groupProgress', tag: `run_${ref.id}` });
  return { runId: ref.id, enrollmentId: enr.id };
});

action('endGroupRun', z.object({ groupId: idSchema, runId: idSchema }), {}, async (ctx, d) => {
  const role = (await db.doc(`groups/${d.groupId}/members/${ctx.uid}`).get()).data()?.role;
  ensure(role === 'owner' || role === 'leader' || ctx.admin, 'permission-denied', 'Only group leaders can do that.');
  await db.doc(`groups/${d.groupId}/planRuns/${d.runId}`).update({ status: 'finished' });
});

/** Solo plans only: moves the schedule so the first unfinished day is today. */
action('catchUpPlan', z.object({ enrollmentId: idSchema }), {}, async (ctx, d) => {
  const ref = db.doc(`users/${ctx.uid}/enrollments/${d.enrollmentId}`);
  const e = (await ref.get()).data() as Enrollment | undefined;
  ensure(e, 'not-found', 'That plan could not be found.');
  ensure(!e.runId, 'failed-precondition', 'Group plans keep their dates so everyone stays together.');
  const settings = await getSettings(ctx.uid);
  const today = toLocalDate(new Date(), settings.timeZone);
  let next = 1;
  while (e.completedDays.includes(next)) next++;
  await ref.update({ startDate: addDays(today, -(next - 1)) });
});

action('leavePlan', z.object({ enrollmentId: idSchema }), {}, async (ctx, d) => {
  const ref = db.doc(`users/${ctx.uid}/enrollments/${d.enrollmentId}`);
  await db.runTransaction(async (tx) => {
    const e = (await tx.get(ref)).data() as Enrollment | undefined;
    if (!e) return;
    // Their days and their finish leave the run's counts with them.
    const run = e.runId && e.groupId ? await readRun(tx, e.groupId, e.runId) : null;
    tx.delete(ref);
    if (run) writeRun(tx, e.groupId!, e.runId!, run, ctx.uid, null);
  });
});

/** Marks a plan day done. Called when a session carrying a plan reference is created. Safe to repeat. */
export async function completePlanDay(uid: string, enrollmentId: string, day: number): Promise<void> {
  // The day comes from a document the client wrote: only a whole day number counts.
  if (!Number.isInteger(day) || !idSchema.safeParse(enrollmentId).success) return;
  const ref = db.doc(`users/${uid}/enrollments/${enrollmentId}`);
  const out = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const e = snap.data() as Enrollment;
    if (day < 1 || day > e.dayCount || e.completedDays.includes(day)) return null;
    const completedDays = [...e.completedDays, day].sort((a, b) => a - b);
    const finished = completedDays.length >= e.dayCount;
    const run = e.runId && e.groupId ? await readRun(tx, e.groupId, e.runId) : null;
    tx.update(ref, { completedDays, ...(finished ? { finishedAt: now() } : {}) });
    if (run) writeRun(tx, e.groupId!, e.runId!, run, uid, { days: completedDays, finished });
    return { e, finished };
  });
  if (!out?.finished) return;
  const { e } = out;
  await db.doc(`users/${uid}/milestones/plan_${enrollmentId}`).create({ key: `plan_${enrollmentId}`, title: `Finished ${e.planTitle}`, detail: `You completed all ${e.dayCount} ${e.dayCount === 1 ? 'day' : 'days'}.`, emoji: '🏁', earnedAt: now(), shared: false, seen: false }).catch(() => {});
  if (e.runId && e.groupId) await maybeAwardRun(e.groupId, e.runId);
}

/** 300 XP, once, when at least half the group has finished a shared plan (§11.2). */
async function maybeAwardRun(gid: string, runId: string) {
  const [g, r] = await Promise.all([db.doc(`groups/${gid}`).get(), db.doc(`groups/${gid}/planRuns/${runId}`).get()]);
  const group = g.data() as Group | undefined;
  const run = r.data() as PlanRun | undefined;
  if (!group || !run || run.finishedCount * 2 < group.memberCount) return;
  const first = await db.doc(`groups/${gid}/internal/run_${runId}`).create({ at: now() }).then(() => true, () => false);
  if (!first) return;
  await r.ref.update({ status: 'finished' });
  await addGroupXp(gid, XP.planCompleted, (t) => void (t.plansCompleted += 1));
  await postGroupEvent(gid, group, `The group finished ${run.planTitle} together. +${XP.planCompleted} XP.`, '🏁');
}

/** The readings for one day of an enrollment, for reminders. */
export async function planDayFor(e: Pick<Enrollment, 'planId' | 'revision'>, day: number): Promise<PlanDay | null> {
  if (isBuiltinPlanId(e.planId)) return builtinPlan(e.planId)?.days()[day - 1] ?? null;
  if (e.revision === null) return null;
  return ((await planRef(e.planId).collection('revisions').doc(String(e.revision)).collection('days').doc(String(day)).get()).data() as PlanDay | undefined) ?? null;
}

export { fail };
