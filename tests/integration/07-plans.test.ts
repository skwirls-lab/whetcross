/** §12A and §13.2–13.3: doing plans, group runs, authoring, scopes, the public review pipeline, and reports. */
import { beforeAll, describe, expect, it } from 'vitest';
import { XP, builtinPlan } from '@app/shared';
import { ch, createAdmin, createSession, createUser, daysAgo, db, docsOf, exists, expectFail, get, ids, makeGroup, notifications, resetEmulators, today, waitFor, type TestUser } from './helpers';

let admin: TestUser;

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
});

const PROSE = 'The Lord is near to all who call on him, and we can rest in his care today because he is faithful and kind and good to those who seek him with a whole heart every single morning of their lives.';
const meta = (title: string) => ({ title, description: 'A short devotional about rest.', emoji: '🌿', color: 'emerald', topics: ['Rest'] });
const days = (extra = '') => [
  { n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'], blocks: [{ type: 'heading', text: 'He leads me' }, { type: 'paragraph', text: `${PROSE} ${extra}`.trim() }, { type: 'scripture', ref: 'PSA.23.1' }, { type: 'question', text: 'Where do you need rest this week?' }] },
  { n: 2, title: 'Trust', passages: ['PRO.3.5-PRO.3.6'], blocks: [{ type: 'paragraph', text: PROSE }, { type: 'prayer', text: 'Lord, teach me to trust you.' }] },
];
const save = async (u: TestUser, title: string, extra = '', planId?: string) => (await u.call<{ planId: string; revision: number }>('savePlan', { planId, meta: meta(title), days: days(extra) }));
const plan = (id: string) => get(`plans/${id}`);
const reviews = (id: string) => docsOf(`plans/${id}/reviews`);
const enrollment = (u: TestUser, id: string) => get(`users/${u.uid}/enrollments/${id}`);
const start = async (u: TestUser, planId: string, extra: Record<string, unknown> = {}) => (await u.call<{ enrollmentId: string }>('startPlan', { planId, ...extra })).enrollmentId;
/** Submits to the public library and waits for the review trigger to finish. */
async function submitPublic(u: TestUser, planId: string) {
  expect(await u.call('submitPlan', { planId, scope: 'public' })).toEqual({ status: 'in_review' });
  return waitFor(async () => {
    const p = (await plan(planId))!;
    return p.status !== 'in_review' ? p : null;
  });
}

describe('doing a built-in plan', () => {
  let u: TestUser;
  let eid: string;

  it('start: creates one enrollment and counts the use', async () => {
    u = await createUser();
    await expectFail(u.call('startPlan', { planId: 'b_no-such-plan' }), 'not-found');
    await expectFail(u.call('startPlan', { planId: 'not-a-plan-id' }), 'not-found');
    eid = await start(u, 'b_gospels-30', { startDate: daysAgo(5) });
    expect(await enrollment(u, eid)).toMatchObject({ planId: 'b_gospels-30', planTitle: 'The Gospels in 30 Days', revision: null, dayCount: 30, startDate: daysAgo(5), groupId: null, runId: null, completedDays: [], finishedAt: null });
    expect((await get('config/builtinPlans'))!.usedBy['b_gospels-30']).toBe(1);
    // Starting it again returns the same enrollment.
    expect(await start(u, 'b_gospels-30')).toBe(eid);
    expect(await ids(`users/${u.uid}/enrollments`)).toEqual([eid]);
    expect((await get('config/builtinPlans'))!.usedBy['b_gospels-30']).toBe(1);
  });

  it('a session carrying the plan reference completes that day, once', async () => {
    const day1 = builtinPlan('b_gospels-30')!.days()[0]!;
    const sid = await createSession(u.uid, { passages: day1.passages, durationSec: 900 }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 1 } });
    await waitFor(async () => expect(await enrollment(u, eid)).toMatchObject({ completedDays: [1], finishedAt: null }));
    // Plan reading is ordinary reading: it feeds stats and coverage.
    await waitFor(async () => expect(await get(`users/${u.uid}/private/stats`)).toMatchObject({ totalSessions: 1, currentStreak: 1 }));
    expect(Object.keys((await get(`users/${u.uid}/private/coverage`))!.chapters).length).toBeGreaterThan(0);

    // Another session for the same day, a day out of range, and someone else's enrollment change nothing.
    await createSession(u.uid, { passages: [ch('MAT', 1)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 1 } });
    await createSession(u.uid, { passages: [ch('MAT', 2)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 31 } });
    const other = await createUser();
    await createSession(other.uid, { passages: [ch('MAT', 3)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 2 } });
    await createSession(u.uid, { passages: [ch('MAT', 4)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 3 } });
    await waitFor(async () => expect(await enrollment(u, eid)).toMatchObject({ completedDays: [1, 3] }));
    await waitFor(async () => expect(await get(`users/${other.uid}/private/stats`)).toMatchObject({ totalSessions: 1 }));
    await waitFor(async () => expect(await get(`users/${u.uid}/private/stats`)).toMatchObject({ totalSessions: 4 }));
    expect(await enrollment(u, eid)).toMatchObject({ completedDays: [1, 3], finishedAt: null });
    expect(await ids(`users/${other.uid}/enrollments`)).toEqual([]);
    void sid;
  });

  it('catch up moves the schedule so the first unfinished day is today', async () => {
    // Days 1 and 3 are done, so day 2 is next: it becomes today.
    await u.call('catchUpPlan', { enrollmentId: eid });
    expect(await enrollment(u, eid)).toMatchObject({ startDate: daysAgo(1), completedDays: [1, 3] });
    await expectFail(u.call('catchUpPlan', { enrollmentId: 'missing' }), 'not-found');
  });

  it('finishing the last day marks the plan finished and awards a milestone', async () => {
    const one = await start(u, 'b_book_PHM_1');
    expect(await enrollment(u, one)).toMatchObject({ dayCount: 1, planTitle: 'Philemon, a chapter a day' });
    await createSession(u.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: one, day: 1 } });
    await waitFor(async () => expect((await enrollment(u, one))!.finishedAt).toBeTruthy());
    expect(await enrollment(u, one)).toMatchObject({ completedDays: [1] });
    await waitFor(async () => expect(await get(`users/${u.uid}/milestones/plan_${one}`)).toMatchObject({ title: 'Finished Philemon, a chapter a day', shared: false }));
    // A finished plan can be started afresh.
    const again = await start(u, 'b_book_PHM_1');
    expect(again).not.toBe(one);
  });

  it('leave removes the enrollment', async () => {
    await u.call('leavePlan', { enrollmentId: eid });
    expect(await exists(`users/${u.uid}/enrollments/${eid}`)).toBe(false);
    await u.call('leavePlan', { enrollmentId: eid });
    // The reading already done stays.
    expect(await get(`users/${u.uid}/private/stats`)).toMatchObject({ totalSessions: 5 });
  });
});

describe('a group run', () => {
  let leader: TestUser, m1: TestUser, m2: TestUser, outsider: TestUser;
  let gid: string;
  let runId: string;
  let leaderEnrollment: string;
  const run = () => get(`groups/${gid}/planRuns/${runId}`);

  beforeAll(async () => {
    [leader, m1, m2, outsider] = await Promise.all([createUser({ name: 'Run Leader' }), createUser(), createUser(), createUser()]);
    gid = (await makeGroup(leader, [m1, m2], { name: 'Plan Group' })).id;
  });

  it('start: leaders only; the run, the leader\'s enrollment, a group event, and word to members', async () => {
    await expectFail(m1.call('startGroupRun', { groupId: gid, planId: 'b_book_PHM_1', startDate: today() }), 'permission-denied');
    await expectFail(outsider.call('startGroupRun', { groupId: gid, planId: 'b_book_PHM_1', startDate: today() }), 'permission-denied');
    const res = await leader.call<{ runId: string; enrollmentId: string }>('startGroupRun', { groupId: gid, planId: 'b_book_PHM_1', startDate: today() });
    runId = res.runId;
    leaderEnrollment = res.enrollmentId;
    expect(await run()).toMatchObject({ planId: 'b_book_PHM_1', planTitle: 'Philemon, a chapter a day', dayCount: 1, startDate: today(), startedBy: leader.uid, completedCounts: {}, finishedCount: 0, status: 'active', joinedCount: 1 });
    expect(await enrollment(leader, leaderEnrollment)).toMatchObject({ planId: 'b_book_PHM_1', groupId: gid, runId, startDate: today(), completedDays: [] });
    await waitFor(async () => (await db.collection('posts').where('groupIds', 'array-contains', gid).where('kind', '==', 'group_event').get()).docs.some((d) => (d.data().text as string).startsWith('New group plan: Philemon')));
    for (const u of [m1, m2]) expect((await notifications(u.uid)).find((n) => n.type === 'group_plan')).toMatchObject({ id: `run_${runId}`, title: 'Plan Group' });
    expect((await notifications(leader.uid)).filter((n) => n.type === 'group_plan')).toEqual([]);
  });

  it('members join the run on its dates; outsiders cannot', async () => {
    await expectFail(outsider.call('startPlan', { planId: 'b_book_PHM_1', groupId: gid, runId }), 'permission-denied');
    await expectFail(m1.call('startPlan', { planId: 'b_gospels-30', groupId: gid, runId }), 'not-found');
    const e1 = await start(m1, 'b_book_PHM_1', { groupId: gid, runId, startDate: daysAgo(9) });
    expect(await enrollment(m1, e1)).toMatchObject({ groupId: gid, runId, startDate: today(), dayCount: 1 });
    expect(await run()).toMatchObject({ joinedCount: 2 });
    expect(await start(m1, 'b_book_PHM_1', { groupId: gid, runId })).toBe(e1);
    expect(await run()).toMatchObject({ joinedCount: 2 });
    // Group runs keep their dates.
    await expectFail(m1.call('catchUpPlan', { enrollmentId: e1 }), 'failed-precondition');

    // Completion is shown as a count per day. One of three finishing is not yet half the group.
    await createSession(leader.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: leaderEnrollment, day: 1 } });
    await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 1 }, finishedCount: 1, status: 'active' }));
    await waitFor(async () => expect(await get(`groups/${gid}`)).toMatchObject({ xp: 33, totals: { plansCompleted: 0 } }));
    expect(JSON.stringify(await run())).not.toContain(m1.uid);

    // Two of three: the group earns the plan award, once.
    await createSession(m1.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: e1, day: 1 } });
    await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 2 }, finishedCount: 2, status: 'finished' }));
    // Day XP for two of three (67), the new member's welcome (25), and the plan award (300).
    await waitFor(async () => expect(await get(`groups/${gid}`)).toMatchObject({ xp: 67 + XP.newMemberFirstSession + XP.planCompleted, level: 2, totals: { plansCompleted: 1 } }));
    await waitFor(async () => expect(await ids(`groups/${gid}/badges`)).toContain('plan-1'));
    expect(await exists(`groups/${gid}/internal/run_${runId}`)).toBe(true);

    // The third member joins late and finishes: counted, but no second award.
    const e2 = await start(m2, 'b_book_PHM_1', { groupId: gid, runId });
    expect(await run()).toMatchObject({ joinedCount: 3 });
    await createSession(m2.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: e2, day: 1 } });
    await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 3 }, finishedCount: 3 }));
    await waitFor(async () => expect(await get(`groups/${gid}`)).toMatchObject({ xp: 150 + 2 * XP.newMemberFirstSession + XP.planCompleted, totals: { plansCompleted: 1, fullHouseDays: 1 } }));
    await waitFor(async () => expect((await db.collection('posts').where('groupIds', 'array-contains', gid).where('kind', '==', 'group_event').get()).docs.filter((d) => (d.data().text as string).includes('finished Philemon'))).toHaveLength(1));
  });

  it('leaving a run lowers its joined count; leaders end a run', async () => {
    const second = await leader.call<{ runId: string; enrollmentId: string }>('startGroupRun', { groupId: gid, planId: 'b_gospels-30', startDate: today() });
    const e = await start(m1, 'b_gospels-30', { groupId: gid, runId: second.runId });
    expect(await get(`groups/${gid}/planRuns/${second.runId}`)).toMatchObject({ joinedCount: 2 });
    await m1.call('leavePlan', { enrollmentId: e });
    expect(await get(`groups/${gid}/planRuns/${second.runId}`)).toMatchObject({ joinedCount: 1, status: 'active' });
    await expectFail(m1.call('endGroupRun', { groupId: gid, runId: second.runId }), 'permission-denied');
    await leader.call('endGroupRun', { groupId: gid, runId: second.runId });
    expect(await get(`groups/${gid}/planRuns/${second.runId}`)).toMatchObject({ status: 'finished' });
  });
});

describe('authoring and scopes without review', () => {
  let author: TestUser, mate: TestUser, outsider: TestUser;
  let gid: string;

  beforeAll(async () => {
    [author, mate, outsider] = await Promise.all([createUser({ name: 'Ann Author' }), createUser(), createUser()]);
    gid = (await makeGroup(author, [mate])).id;
  });

  it('save: a private draft with its days; only the author can change it', async () => {
    const unverified = await createUser({ verified: false });
    await expectFail(save(unverified, 'Unverified plan'), 'failed-precondition');
    await expectFail(author.call('savePlan', { meta: meta('No days'), days: [] }), 'invalid-argument');
    await expectFail(author.call('savePlan', { meta: meta('Bad reference'), days: [{ n: 1, title: '', passages: ['HEZ.3.4'], blocks: [] }] }), 'invalid-argument');

    const { planId, revision } = await save(author, 'Rest for the Weary');
    expect(revision).toBe(1);
    expect(await plan(planId)).toMatchObject({ title: 'Rest for the Weary', authorUid: author.uid, authorName: 'Ann Author', scope: 'private', status: 'draft', dayCount: 2, hasContent: true, liveRevision: null, latestRevision: 1, listed: false, featured: false, usedBy: 0, reportCount: 0, groupId: null, churchId: null });
    expect(await ids(`plans/${planId}/revisions/1/days`)).toEqual(['1', '2']);
    expect(await get(`plans/${planId}/revisions/1/days/1`)).toMatchObject({ n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'] });

    // Saving a draft again rewrites the same revision, dropping days that were removed.
    await author.call('savePlan', { planId, meta: meta('Rest for the Weary'), days: days().slice(0, 1) });
    expect(await plan(planId)).toMatchObject({ dayCount: 1, latestRevision: 1, status: 'draft' });
    expect(await ids(`plans/${planId}/revisions/1/days`)).toEqual(['1']);

    await expectFail(save(mate, 'Stolen', '', planId), 'permission-denied');
    await expectFail(mate.call('submitPlan', { planId, scope: 'private' }), 'permission-denied');
    await expectFail(mate.call('deletePlan', { planId }), 'permission-denied');
    // A draft cannot be started by anyone.
    await expectFail(author.call('startPlan', { planId }), 'not-found');
    await author.call('deletePlan', { planId });
    expect(await exists(`plans/${planId}`)).toBe(false);
    expect(await ids(`plans/${planId}/revisions/1/days`)).toEqual([]);
  });

  it('private scope: published for the author alone, with no review', async () => {
    const { planId } = await save(author, 'Just For Me', 'FLAGME');
    await author.call('submitPlan', { planId, scope: 'private' });
    expect(await plan(planId)).toMatchObject({ scope: 'private', status: 'published', liveRevision: 1, listed: false, groupId: null });
    expect(await reviews(planId)).toEqual([]);
    const eid = await start(author, planId);
    expect(await enrollment(author, eid)).toMatchObject({ planId, revision: 1, dayCount: 2, planTitle: 'Just For Me' });
    expect(await plan(planId)).toMatchObject({ usedBy: 1 });
    await expectFail(mate.call('startPlan', { planId }), 'permission-denied');
  });

  it('group scope: published to that group at once, with no AI review', async () => {
    const { planId } = await save(author, 'For Our Group', 'FLAGME MODELERROR');
    await expectFail(author.call('submitPlan', { planId, scope: 'group' }), 'permission-denied');
    await expectFail(author.call('submitPlan', { planId, scope: 'group', groupId: 'someone-elses-group' }), 'permission-denied');
    await author.call('submitPlan', { planId, scope: 'group', groupId: gid });
    expect(await plan(planId)).toMatchObject({ scope: 'group', groupId: gid, status: 'published', liveRevision: 1, listed: false });
    expect(await reviews(planId)).toEqual([]);
    expect((await docsOf('adminQueue')).filter((q) => q.planId === planId)).toEqual([]);

    const eid = await start(mate, planId);
    expect(await enrollment(mate, eid)).toMatchObject({ planId, revision: 1 });
    await expectFail(outsider.call('startPlan', { planId }), 'permission-denied');
    // The group can run it together.
    const res = await author.call<{ runId: string }>('startGroupRun', { groupId: gid, planId, startDate: today() });
    expect(await get(`groups/${gid}/planRuns/${res.runId}`)).toMatchObject({ planId, revision: 1, dayCount: 2 });
    // Nothing was reviewed even after the trigger had time to see the document.
    await waitFor(async () => expect(await plan(planId)).toMatchObject({ usedBy: 2 }));
    expect(await reviews(planId)).toEqual([]);

    // A leader of the group can take it down; the author is told.
    await expectFail(outsider.call('unpublishPlan', { planId }), 'permission-denied');
    await author.call('setMemberRole', { groupId: gid, uid: mate.uid, role: 'leader' });
    await mate.call('unpublishPlan', { planId });
    expect(await plan(planId)).toMatchObject({ status: 'unpublished', liveRevision: null, listed: false });
    await expectFail(outsider.call('startPlan', { planId }), 'not-found');
  });

  it('church scope: a member\'s plan waits for a church admin', async () => {
    const pastor = await createUser();
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Review Church' });
    await author.call('joinByInvite', { code: church.inviteCode });
    const { planId } = await save(author, 'For Our Church');
    await expectFail(author.call('submitPlan', { planId, scope: 'church', churchId: 'not-my-church' }), 'permission-denied');
    await author.call('submitPlan', { planId, scope: 'church', churchId: church.id });
    expect(await plan(planId)).toMatchObject({ scope: 'church', churchId: church.id, churchName: 'Review Church', status: 'in_review', liveRevision: null });
    expect((await notifications(pastor.uid)).find((n) => n.id === `cp_${planId}`)).toMatchObject({ type: 'plan_review' });
    await expectFail(author.call('reviewChurchPlan', { planId, approve: true }), 'permission-denied');
    await expectFail(pastor.call('startPlan', { planId }), 'not-found');
    await pastor.call('reviewChurchPlan', { planId, approve: true });
    expect(await plan(planId)).toMatchObject({ status: 'published', liveRevision: 1, listed: false });
    expect(await start(pastor, planId)).toBeTruthy();
    await expectFail(outsider.call('startPlan', { planId }), 'permission-denied');
    // It never went near the AI reviewer.
    expect(await reviews(planId)).toEqual([]);

    // A church admin's own plan is published directly; a rejection carries the reason.
    const own = await save(pastor, 'From The Pastor');
    await pastor.call('submitPlan', { planId: own.planId, scope: 'church', churchId: church.id });
    expect(await plan(own.planId)).toMatchObject({ status: 'published', scope: 'church' });
    const second = await save(author, 'A Second Try');
    await author.call('submitPlan', { planId: second.planId, scope: 'church', churchId: church.id });
    await pastor.call('reviewChurchPlan', { planId: second.planId, approve: false, reason: 'Please add the readings.' });
    expect(await plan(second.planId)).toMatchObject({ status: 'rejected', rejectionReason: 'Please add the readings.', liveRevision: null });
  });
});

describe('the public review pipeline', () => {
  let author: TestUser, reader: TestUser;

  beforeAll(async () => {
    [author, reader] = await Promise.all([createUser({ name: 'Pia Public' }), createUser()]);
  });

  it('pass: published and listed, the author is told, anyone can start it', async () => {
    const { planId } = await save(author, 'Rest In Him');
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ scope: 'public', status: 'published', listed: true, liveRevision: 1, latestRevision: 1, rejectionReason: '' });
    expect(p.review).toMatchObject({ state: 'done', revision: 1 });
    expect(await reviews(planId)).toEqual([expect.objectContaining({ revision: 1, stage: 'ai', verdict: 'pass', findings: [], categories: [] })]);
    await waitFor(async () => expect((await notifications(author.uid)).find((n) => n.id === `rv_${planId}`)).toMatchObject({ type: 'plan_review', title: 'Your devotional is published', link: `/plans/${planId}` }));
    expect((await docsOf('adminQueue')).filter((q) => q.planId === planId)).toEqual([]);
    const eid = await start(reader, planId);
    expect(await enrollment(reader, eid)).toMatchObject({ planId, revision: 1, dayCount: 2 });
    expect(await plan(planId)).toMatchObject({ usedBy: 1 });
  });

  it('flag: held for a person, with the report in the admin queue', async () => {
    const { planId } = await save(author, 'Give And Get Rich', 'FLAGME');
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ scope: 'public', status: 'held', listed: false, liveRevision: null });
    const [r] = await reviews(planId);
    expect(r).toMatchObject({ revision: 1, stage: 'ai', verdict: 'flag', categories: ['prosperity'], summary: 'Simulated flag.' });
    expect(r!.findings).toEqual([{ day: 1, excerpt: 'FLAGME', issue: 'Simulated finding for tests.', severity: 'high' }]);
    await waitFor(async () => expect(await get(`adminQueue/review_${planId}_1`)).toMatchObject({ kind: 'review', planId, path: `plans/${planId}`, status: 'open' }));
    await waitFor(async () => expect((await notifications(admin.uid)).find((n) => n.id === `adm_review_${planId}_1`)).toMatchObject({ type: 'admin', title: 'A devotional needs your review', link: '/admin?tab=review' }));
    await waitFor(async () => expect((await notifications(author.uid)).find((n) => n.id === `rv_${planId}`)).toMatchObject({ title: 'Your devotional is under review' }));
    await expectFail(reader.call('startPlan', { planId }), 'not-found');
  });

  it.each([
    ['a model error', 'MODELERROR'],
    ['invalid JSON from the model', 'BADJSON'],
  ])('%s: held (fail closed), never published', async (_name, marker) => {
    const { planId } = await save(author, `Fail Closed ${marker}`, marker);
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    expect(await reviews(planId)).toEqual([expect.objectContaining({ revision: 1, stage: 'error', verdict: 'error' })]);
    await waitFor(async () => expect(await get(`adminQueue/review_${planId}_1`)).toMatchObject({ kind: 'review', planId, status: 'open' }));
    await expectFail(reader.call('startPlan', { planId }), 'not-found');
  });

  it('AI switched off or over budget: held, not published', async () => {
    await admin.call('adminSetAiConfig', { enabled: false });
    const off = await save(author, 'While AI Is Off');
    expect(await submitPublic(author, off.planId)).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    await admin.call('adminSetAiConfig', { enabled: true });
    await db.doc('config/ai').set({ month: new Date().toISOString().slice(0, 7), spentUsd: 30, monthlyBudgetUsd: 25 }, { merge: true });
    const broke = await save(author, 'While Over Budget');
    expect(await submitPublic(author, broke.planId)).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    await db.doc('config/ai').delete();
    expect(await get(`adminQueue/review_${off.planId}_1`)).toMatchObject({ status: 'open' });
  });

  it('mechanical problems go straight back to the author with the location, with no person involved', async () => {
    const { planId } = await save(author, 'With A Link', 'Read more at www.example.com today.');
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ status: 'changes_requested', listed: false, liveRevision: null });
    const [r] = await reviews(planId);
    expect(r).toMatchObject({ stage: 'mechanical', verdict: 'flag' });
    expect(r!.findings[0]).toMatchObject({ day: 1, excerpt: 'www.example.com', severity: 'high' });
    expect((await docsOf('adminQueue')).filter((q) => q.planId === planId)).toEqual([]);
    await waitFor(async () => expect((await notifications(author.uid)).find((n) => n.id === `rv_${planId}`)).toMatchObject({ title: 'Your devotional needs a few fixes' }));
  });

  it('the admin decides: approve publishes, reject keeps it out with a reason', async () => {
    const a = await save(author, 'Held Then Approved', 'FLAGME');
    const b = await save(author, 'Held Then Rejected', 'FLAGME');
    await submitPublic(author, a.planId);
    await submitPublic(author, b.planId);

    await expectFail(author.call('adminReviewDecision', { planId: a.planId, decision: 'approve' }), 'permission-denied');
    await expectFail(admin.call('adminReviewDecision', { planId: b.planId, decision: 'reject' }), 'invalid-argument');
    await expectFail(admin.call('adminReviewDecision', { planId: 'no-such-plan', decision: 'approve' }), 'not-found');
    expect(await plan(a.planId)).toMatchObject({ status: 'held' });

    await admin.call('adminReviewDecision', { planId: a.planId, decision: 'approve' });
    expect(await plan(a.planId)).toMatchObject({ status: 'published', listed: true, liveRevision: 1, reportCount: 0 });
    expect(await get(`adminQueue/review_${a.planId}_1`)).toMatchObject({ status: 'done' });
    expect((await reviews(a.planId)).map((r) => `${r.stage}:${r.verdict}`).sort()).toEqual(['ai:flag', 'human:approve']);
    expect((await reviews(a.planId)).find((r) => r.stage === 'human')).toMatchObject({ by: admin.uid });
    expect(await start(reader, a.planId)).toBeTruthy();
    expect((await notifications(author.uid)).find((n) => n.id === `rv_${a.planId}`)).toMatchObject({ title: 'Your devotional is published' });

    await admin.call('adminReviewDecision', { planId: b.planId, decision: 'reject', reason: 'This teaches a prosperity gospel.' });
    expect(await plan(b.planId)).toMatchObject({ status: 'rejected', rejectionReason: 'This teaches a prosperity gospel.', listed: false, liveRevision: null });
    expect(await get(`adminQueue/review_${b.planId}_1`)).toMatchObject({ status: 'done' });
    expect((await notifications(author.uid)).find((n) => n.id === `rv_${b.planId}`)).toMatchObject({ title: 'Your devotional was not accepted', body: 'This teaches a prosperity gospel.' });
    await expectFail(reader.call('startPlan', { planId: b.planId }), 'not-found');

    const c = await save(author, 'Held Then Sent Back', 'FLAGME');
    await submitPublic(author, c.planId);
    await admin.call('adminReviewDecision', { planId: c.planId, decision: 'changes', reason: 'Please rework day one.' });
    expect(await plan(c.planId)).toMatchObject({ status: 'changes_requested', rejectionReason: 'Please rework day one.', listed: false });
  });

  it('an edit to a published item is a new revision; the old one stays live until the new one passes', async () => {
    const writer = await createUser({ name: 'Rev Writer' });
    const { planId } = await save(writer, 'Living Document');
    await submitPublic(writer, planId);
    const first = await start(reader, planId);

    const edited = await writer.call<{ revision: number }>('savePlan', { planId, meta: meta('Living Document, Revised'), days: [...days('FLAGME'), { n: 3, title: 'More', passages: [], blocks: [{ type: 'paragraph', text: PROSE }] }] });
    expect(edited.revision).toBe(2);
    // Readers keep seeing the live revision's title and length while the edit waits.
    expect(await plan(planId)).toMatchObject({ status: 'published', listed: true, liveRevision: 1, latestRevision: 2, title: 'Living Document', dayCount: 2 });
    // The unreviewed title waits on the new revision (which only the author can read), not on the plan document readers open.
    expect(JSON.stringify(await plan(planId))).not.toContain('Living Document, Revised');
    expect(await get(`plans/${planId}/revisions/2`)).toMatchObject({ meta: { title: 'Living Document, Revised' } });
    expect(await ids(`plans/${planId}/revisions/1/days`)).toEqual(['1', '2']);
    expect(await ids(`plans/${planId}/revisions/2/days`)).toEqual(['1', '2', '3']);

    // The new revision is flagged and held: readers still get revision 1.
    expect(await submitPublic(writer, planId)).toMatchObject({ status: 'held', listed: true, liveRevision: 1, latestRevision: 2 });
    const other = await createUser();
    expect(await enrollment(other, await start(other, planId))).toMatchObject({ revision: 1, dayCount: 2, planTitle: 'Living Document' });
    await admin.call('adminReviewDecision', { planId, decision: 'reject', reason: 'The new day one is not sound.' });
    expect(await plan(planId)).toMatchObject({ status: 'rejected', listed: true, liveRevision: 1 });
    expect(await enrollment(reader, first)).toMatchObject({ revision: 1 });

    // The author reworks it. A revision a reviewer has seen is never edited in place, so this is revision 3.
    // A person rejected this plan once, so the automatic reviewer's pass no longer publishes it: it goes back to
    // a person, and revision 1 stays live until they approve.
    const fixed = await writer.call<{ revision: number }>('savePlan', { planId, meta: meta('Living Document, Revised'), days: [...days(), { n: 3, title: 'More', passages: [], blocks: [{ type: 'paragraph', text: PROSE }] }] });
    expect(fixed.revision).toBe(3);
    expect(await plan(planId)).toMatchObject({ listed: true, liveRevision: 1, title: 'Living Document' });
    expect(await submitPublic(writer, planId)).toMatchObject({ status: 'held', listed: true, liveRevision: 1, title: 'Living Document', dayCount: 2 });
    await admin.call('adminReviewDecision', { planId, decision: 'approve' });
    expect(await plan(planId)).toMatchObject({ status: 'published', listed: true, liveRevision: 3, title: 'Living Document, Revised', dayCount: 3 });
    const third = await createUser();
    expect(await enrollment(third, await start(third, planId))).toMatchObject({ revision: 3, dayCount: 3 });
  });

  it('three reports from different people unpublish it into the admin queue', async () => {
    const writer = await createUser({ name: 'Reported Writer' });
    const { planId } = await save(writer, 'Soon To Be Reported');
    await submitPublic(writer, planId);
    const [r1, r2, r3, r4] = await Promise.all([createUser(), createUser(), createUser(), createUser()]);
    const report = (u: TestUser) => u.call<{ already: boolean }>('report', { targetType: 'plan', targetPath: `plans/${planId}`, reason: 'This does not seem right.' });

    expect(await report(r1)).toEqual({ already: false });
    // The same person reporting again does not count twice.
    expect(await report(r1)).toEqual({ already: true });
    expect(await report(r1)).toEqual({ already: true });
    expect(await report(r2)).toEqual({ already: false });
    expect(await plan(planId)).toMatchObject({ reportCount: 2, listed: true, status: 'published' });

    expect(await report(r3)).toEqual({ already: false });
    expect(await plan(planId)).toMatchObject({ reportCount: 3, listed: false, status: 'unpublished' });
    expect(await get(`adminQueue/unpub_${planId}`)).toMatchObject({ kind: 'unpublished', planId, status: 'open' });
    await expectFail(reader.call('startPlan', { planId }), 'permission-denied');
    expect((await notifications(writer.uid)).some((n) => n.type === 'plan_review' && n.body.includes('was reported'))).toBe(true);

    // The admin looks and restores it. That decision stands: one more report does not pull it again.
    await admin.call('adminReviewDecision', { planId, decision: 'approve' });
    expect(await plan(planId)).toMatchObject({ status: 'published', listed: true, liveRevision: 1, reportCount: 0 });
    expect(await get(`adminQueue/unpub_${planId}`)).toMatchObject({ status: 'done' });
    expect(await report(r4)).toEqual({ already: false });
    expect(await plan(planId)).toMatchObject({ status: 'published', listed: true, reportCount: 1 });

    // Pulled again and this time rejected: it leaves the library entirely.
    const more = await Promise.all([createUser(), createUser()]);
    for (const u of more) await report(u);
    expect(await plan(planId)).toMatchObject({ listed: false, status: 'unpublished', reportCount: 3 });
    await admin.call('adminReviewDecision', { planId, decision: 'reject', reason: 'Removed after review.' });
    expect(await plan(planId)).toMatchObject({ status: 'rejected', listed: false, liveRevision: null, featured: false });
  });

  it('publishing can be switched off for an account, and repeated rejections slow an author down', async () => {
    const banned = await createUser();
    const { planId } = await save(banned, 'From A Suspended Publisher');
    await admin.call('adminSetUser', { uid: banned.uid, suspendedFromPublishing: true });
    await expectFail(banned.call('submitPlan', { planId, scope: 'public' }), 'permission-denied');
    expect(await plan(planId)).toMatchObject({ status: 'draft', scope: 'private' });
    // Private use still works.
    await banned.call('submitPlan', { planId, scope: 'private' });
    expect(await plan(planId)).toMatchObject({ status: 'published', scope: 'private', listed: false });

    const repeat = await createUser();
    const mine = await save(repeat, 'Fourth Attempt');
    // The count is the reviewers' own record of rejections, not the plans' status (which resubmitting changes).
    await db.doc(`users/${repeat.uid}/private/publishing`).set({ rejections: [0, 1, 2].map((i) => ({ planId: `rejected-${i}`, at: new Date() })) });
    await expectFail(repeat.call('submitPlan', { planId: mine.planId, scope: 'public' }), 'resource-exhausted');
    expect(await plan(mine.planId)).toMatchObject({ status: 'draft' });
  });

  it('admins feature and unpublish; authors withdraw their own', async () => {
    const { planId } = await save(author, 'Featured For A While');
    await submitPublic(author, planId);
    await expectFail(author.call('adminFeaturePlan', { planId, featured: true }), 'permission-denied');
    await admin.call('adminFeaturePlan', { planId, featured: true });
    expect(await plan(planId)).toMatchObject({ featured: true });
    await expectFail(reader.call('unpublishPlan', { planId }), 'permission-denied');
    await admin.call('unpublishPlan', { planId });
    expect(await plan(planId)).toMatchObject({ status: 'unpublished', listed: false, featured: false, liveRevision: null, scope: 'public' });

    const own = await save(author, 'Withdrawn By The Author');
    await submitPublic(author, own.planId);
    await author.call('unpublishPlan', { planId: own.planId });
    expect(await plan(own.planId)).toMatchObject({ status: 'draft', scope: 'private', listed: false, liveRevision: null });
    await expectFail(reader.call('startPlan', { planId: own.planId }), 'not-found');
  });
});
