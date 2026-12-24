/**
 * Fixes from the independent backend review. One describe per finding; each test fails on the code as it was.
 * The reminder-job halves of the time-zone finding are in 13-scheduled.test.ts, next to the job they exercise.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { AI, LIMITS, XP, book, utcDate } from '@app/shared';
import { Timestamp, callFunction, ch, createAdmin, createSession, createUser, db, docsOf, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, resetEmulators, sleep, today, waitFor, type TestUser } from './helpers';
import { onSessionWritten } from '../../functions/src/sessions';

// Function code imported into this process must behave as it does in the emulator (no real push, no real email).
process.env.FUNCTIONS_EMULATOR = 'true';

let admin: TestUser;

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
});

const PROSE = 'The Lord is near to all who call on him, and we can rest in his care today because he is faithful and kind and good to those who seek him with a whole heart every single morning of their lives.';
const meta = (title: string) => ({ title, description: 'A short devotional about rest.', emoji: '🌿', color: 'emerald', topics: ['Rest'] });
const days = (extra = '') => [{ n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'], blocks: [{ type: 'paragraph', text: `${PROSE} ${extra}`.trim() }, { type: 'question', text: 'Where do you need rest this week?' }] }];
/** About `chars` characters of plain prose in blocks of just under the per-block limit. */
const longBlocks = (chars: number) => Array.from({ length: Math.ceil(chars / 4800) }, () => ({ type: 'paragraph', text: `${PROSE} `.repeat(24).trim() }));
const save = (u: TestUser, title: string, extra = '', planId?: string) => u.call<{ planId: string; revision: number }>('savePlan', { planId, meta: meta(title), days: days(extra) });
const plan = (id: string) => get(`plans/${id}`);
const reviews = (id: string) => docsOf(`plans/${id}/reviews`);
/** Submits to the public library and waits for the review trigger to finish. */
async function submitPublic(u: TestUser, planId: string) {
  expect(await u.call('submitPlan', { planId, scope: 'public' })).toEqual({ status: 'in_review' });
  return waitFor(async () => {
    const p = (await plan(planId))!;
    return p.status !== 'in_review' ? p : null;
  });
}
const aud = (over: { groupIds?: string[]; churchIds?: string[]; friends?: boolean } = {}) => ({ groupIds: [], churchIds: [], friends: false, ...over });
const rateDocs = async (u: TestUser, action: string) => (await ids('rateLimits')).filter((id) => id.startsWith(`${u.uid}_${action}_`));

describe('1: a devotional the reviewer cannot be shown whole is never passed', () => {
  let author: TestUser;
  beforeAll(async () => {
    author = await createUser({ name: 'Lena Long' });
  });

  it('a document longer than the reviewer is shown is held for a person, not published on a "pass"', async () => {
    // 150,000 characters of ordinary prose: nothing the stand-in reviewer would flag, so before the fix it passed
    // on the first 120,000 and the whole revision was published.
    const long = [{ n: 1, title: 'Long', passages: ['PSA.23.1-PSA.23.6'], blocks: longBlocks(150_000) }];
    const { planId } = await author.call<{ planId: string }>('savePlan', { meta: meta('A Very Long Devotional'), days: long });
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    expect(await reviews(planId)).toEqual([expect.objectContaining({ stage: 'error', verdict: 'error', summary: expect.stringContaining('too long') })]);
    await waitFor(async () => expect(await get(`adminQueue/review_${planId}_1`)).toMatchObject({ kind: 'review', status: 'open', detail: expect.stringContaining('too long') }));
    const reader = await createUser();
    await expectFail(reader.call('startPlan', { planId }), 'not-found');
  });

  it('more cited Scripture than the reviewer is shown is held too', async () => {
    // Thirty two-chapter readings: each is shown up to 3,000 characters, and together they pass the 80,000 the
    // reviewer is given. Before the fix the later passages were dropped without a word.
    const passages = Array.from({ length: 30 }, (_, i) => ch('GEN', i + 1, i + 2));
    const { planId } = await author.call<{ planId: string }>('savePlan', { meta: meta('Thirty Long Readings'), days: [{ n: 1, title: 'Read', passages, blocks: [{ type: 'paragraph', text: PROSE }] }] });
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    expect((await reviews(planId))[0]).toMatchObject({ stage: 'error', summary: expect.stringContaining('too long') });
  });

  it('the author\'s own check says so instead of answering for the part the reviewer would have seen', async () => {
    const res = await author.ai<{ ok: boolean; stage: string; summary: string; findings: unknown[] }>({ kind: 'check', title: 'A Very Long Devotional', description: '', days: [{ n: 1, title: 'Long', passages: [], blocks: longBlocks(150_000) }] });
    expect(res).toMatchObject({ ok: false, stage: 'ai', findings: [] });
    expect(res.summary).toContain('too long');
  });

  it('savePlan refuses more text than one plan may hold', async () => {
    const day = (n: number) => ({ n, title: 'Long', passages: [], blocks: longBlocks(190_000) });
    await expectFail(author.call('savePlan', { meta: meta('Far Too Long'), days: [1, 2, 3, 4, 5, 6].map(day) }), 'invalid-argument');
  });
});

describe('2: resubmitting does not override a person\'s hold, rejection, or a takedown', () => {
  let author: TestUser;
  beforeAll(async () => {
    author = await createUser({ name: 'Rhea Resubmit' });
  });

  it('while held, submitting again (to any audience) is refused and the hold stands', async () => {
    const { planId } = await save(author, 'Held And Pushed', 'FLAGME');
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held' });
    for (const scope of ['public', 'private']) await expectFail(author.call('submitPlan', { planId, scope }), 'failed-precondition');
    expect(await plan(planId)).toMatchObject({ status: 'held', liveRevision: null, listed: false });
    expect(await get(`adminQueue/review_${planId}_1`)).toMatchObject({ status: 'open' });
  });

  it('after a rejection the same revision cannot be sent again; a new one goes to a person even when the reviewer passes it', async () => {
    const { planId } = await save(author, 'Rejected Then Reworked', 'FLAGME');
    await submitPublic(author, planId);
    await admin.call('adminReviewDecision', { planId, decision: 'reject', reason: 'This is not sound.' });
    expect(await plan(planId)).toMatchObject({ status: 'rejected', latestRevision: 1 });
    // The same revision, straight back: refused. Before the fix it was re-queued for the automatic reviewer.
    await expectFail(author.call('submitPlan', { planId, scope: 'public' }), 'failed-precondition');
    // Going round by way of a private publish does not help either.
    await author.call('submitPlan', { planId, scope: 'private' });
    await expectFail(author.call('submitPlan', { planId, scope: 'public' }), 'failed-precondition');

    // A reworked revision with nothing the reviewer would flag: held for a person all the same.
    expect((await save(author, 'Rejected Then Reworked', '', planId)).revision).toBe(2);
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ status: 'held', listed: false });
    expect((await reviews(planId)).filter((r) => r.revision === 2)).toEqual([expect.objectContaining({ stage: 'ai', verdict: 'pass' })]);
    await waitFor(async () => expect(await get(`adminQueue/review_${planId}_2`)).toMatchObject({ status: 'open' }));
    await admin.call('adminReviewDecision', { planId, decision: 'approve' });
    expect(await plan(planId)).toMatchObject({ status: 'published', listed: true, liveRevision: 2 });
  });

  it('"changes requested" by a person needs a new revision as well', async () => {
    const { planId } = await save(author, 'Sent Back', 'FLAGME');
    await submitPublic(author, planId);
    await admin.call('adminReviewDecision', { planId, decision: 'changes', reason: 'Please rework day one.' });
    await expectFail(author.call('submitPlan', { planId, scope: 'public' }), 'failed-precondition');
    expect(await plan(planId)).toMatchObject({ status: 'changes_requested', listed: false, liveRevision: null });
  });

  it('withdrawing a held devotional and sending the same revision again brings it back to a person', async () => {
    // Held because the reviewer was switched off; by the second submission it is on again and would pass.
    await admin.call('adminSetAiConfig', { enabled: false });
    const { planId } = await save(author, 'Held, Withdrawn, Resent');
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held' });
    await admin.call('adminSetAiConfig', { enabled: true });
    await author.call('unpublishPlan', { planId });
    expect(await plan(planId)).toMatchObject({ status: 'draft', scope: 'private' });
    // Nobody is waiting on it any more, and a decision cannot publish what its author took back.
    expect(await get(`adminQueue/review_${planId}_1`)).toMatchObject({ status: 'done' });
    await expectFail(admin.call('adminReviewDecision', { planId, decision: 'approve' }), 'failed-precondition');
    expect(await plan(planId)).toMatchObject({ status: 'draft', listed: false, liveRevision: null });

    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held', listed: false, liveRevision: null });
  });

  it('a devotional pulled by reports cannot be put back by its author', async () => {
    const { planId } = await save(author, 'Reported Out');
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'published', listed: true });
    const reporters = await Promise.all([createUser(), createUser(), createUser()]);
    for (const r of reporters) await r.call('report', { targetType: 'plan', targetPath: `plans/${planId}`, reason: 'This does not seem right.' });
    expect(await plan(planId)).toMatchObject({ status: 'unpublished', listed: false });

    // Before the fix this re-queued the very revision that was pulled, and the reviewer's pass listed it again.
    await expectFail(author.call('submitPlan', { planId, scope: 'public' }), 'failed-precondition');
    expect(await plan(planId)).toMatchObject({ status: 'unpublished', listed: false });

    // The author may keep it for themselves. From there, a public submission still ends with a person.
    await author.call('submitPlan', { planId, scope: 'private' });
    expect(await plan(planId)).toMatchObject({ status: 'published', scope: 'private', listed: false });
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held', listed: false });
    const outsider = await createUser();
    await expectFail(outsider.call('startPlan', { planId }), 'permission-denied');
  });

  it('an administrator\'s takedown is remembered the same way', async () => {
    const { planId } = await save(author, 'Taken Down By An Admin');
    await submitPublic(author, planId);
    await admin.call('unpublishPlan', { planId });
    await expectFail(author.call('submitPlan', { planId, scope: 'public' }), 'failed-precondition');
    await author.call('unpublishPlan', { planId }); // the author's own withdrawal makes it a private draft
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held', listed: false });
  });

  it('rejections are counted from the reviewers\' record, so deleting or resubmitting the plans does not reset them', async () => {
    const repeat = await createUser();
    const rejected: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { planId } = await save(repeat, `Not Accepted ${i}`, 'FLAGME');
      await submitPublic(repeat, planId);
      await admin.call('adminReviewDecision', { planId, decision: 'reject', reason: 'Not sound.' });
      rejected.push(planId);
    }
    // No plan of theirs has the status "rejected" any more: two are gone and one was republished privately.
    await repeat.call('deletePlan', { planId: rejected[0] });
    await repeat.call('deletePlan', { planId: rejected[1] });
    await repeat.call('submitPlan', { planId: rejected[2], scope: 'private' });
    expect((await db.collection('plans').where('authorUid', '==', repeat.uid).where('status', '==', 'rejected').get()).size).toBe(0);
    const fresh = await save(repeat, 'Fourth Attempt');
    await expectFail(repeat.call('submitPlan', { planId: fresh.planId, scope: 'public' }), 'resource-exhausted');
    expect(await plan(fresh.planId)).toMatchObject({ status: 'draft' });

    // Rejections older than thirty days no longer count.
    await db.doc(`users/${repeat.uid}/private/publishing`).set({ rejections: [0, 1, 2].map((i) => ({ planId: `old-${i}`, at: Timestamp.fromMillis(Date.now() - 31 * 86400_000) })) });
    expect(await submitPublic(repeat, fresh.planId)).toMatchObject({ status: 'published' });
  });
});

describe('3: a settings toggle changes only what it sends', () => {
  it('updateGroup with one field leaves the description, emoji and colour alone', async () => {
    const owner = await createUser();
    const g = await owner.call<{ id: string }>('createGroup', { name: 'Tuesday Men', description: 'We read together before work.', emoji: '🔥', color: 'sky', timeZone: 'America/Chicago' });
    const before = { name: 'Tuesday Men', description: 'We read together before work.', emoji: '🔥', color: 'sky', timeZone: 'America/Chicago' };
    await owner.call('updateGroup', { groupId: g.id, approveJoins: true });
    expect(await get(`groups/${g.id}`)).toMatchObject({ ...before, approveJoins: true });
    await owner.call('updateGroup', { groupId: g.id, listedInChurch: true });
    expect(await get(`groups/${g.id}`)).toMatchObject({ ...before, approveJoins: true, listedInChurch: true });
    // Fields that are sent still change, including to an empty description.
    await owner.call('updateGroup', { groupId: g.id, description: '', color: 'rose' });
    expect(await get(`groups/${g.id}`)).toMatchObject({ ...before, description: '', color: 'rose' });
    await expectFail(owner.call('updateGroup', { groupId: g.id, name: 'x' }), 'invalid-argument');
  });

  it('updateChurch with one field leaves the statement of faith and the rest alone', async () => {
    const pastor = await createUser();
    const fields = { name: 'Grace Chapel', city: 'Tulsa', description: 'A church on the east side.', emoji: '🕊️', color: 'teal', statementOfFaith: 'We believe in one God, Father, Son and Holy Spirit.' };
    const c = await pastor.call<{ id: string }>('createChurch', fields);
    await pastor.call('updateChurch', { churchId: c.id, autoJoinFromGroups: false });
    expect(await get(`churches/${c.id}`)).toMatchObject({ ...fields, autoJoinFromGroups: false });
    await pastor.call('updateChurch', { churchId: c.id, city: 'Broken Arrow' });
    expect(await get(`churches/${c.id}`)).toMatchObject({ ...fields, city: 'Broken Arrow', autoJoinFromGroups: false });
  });
});

describe('4: who prayed anonymously cannot be worked out', () => {
  let asker: TestUser, mate: TestUser, third: TestUser;
  let gid: string;
  beforeAll(async () => {
    [asker, mate, third] = await Promise.all([createUser({ name: 'Asker' }), createUser({ name: 'Mate' }), createUser({ name: 'Third' })]);
    gid = (await makeGroup(asker, [mate, third])).id;
  });

  it('the entries the asker can read have ids that say nothing about who prayed; the once-a-day check is kept out of reach', async () => {
    const id = (await asker.call<{ id: string }>('createPrayer', { text: 'Pray for my week.', audience: aud({ groupIds: [gid] }) })).id;
    expect(await mate.call('prayFor', { id, anonymous: true })).toEqual({ already: false, prayedCount: 1 });
    expect(await third.call('prayFor', { id })).toEqual({ already: false, prayedCount: 2 });
    // Once a day each, still.
    expect(await mate.call('prayFor', { id, anonymous: true })).toEqual({ already: true });
    expect(await mate.call('prayFor', { id })).toEqual({ already: true });
    expect(await get(`prayerRequests/${id}`)).toMatchObject({ prayedCount: 2 });

    const marks = await docsOf(`prayerRequests/${id}/prayed`);
    expect(marks.map((m) => m.uid).sort()).toEqual([null, third.uid].sort());
    // The old id was sha256(request:uid:date), which the asker could compute for every member of the group.
    const guess = (uid: string, date: string) => createHash('sha256').update(`${id}:${uid}:${date}`).digest('hex').slice(0, 32);
    const guesses = [mate, third, asker].flatMap((u) => [today(), utcDate()].map((d) => guess(u.uid, d)));
    for (const m of marks) {
      expect(guesses).not.toContain(m.id);
      expect(m.id).not.toContain(mate.uid);
      expect(JSON.stringify(m)).not.toContain(mate.uid);
    }
    // The per-person check lives under `private`, which the rules close to every client (tests/rules/prayer.test.ts).
    expect(await get(`prayerRequests/${id}/private/p_${mate.uid}`)).toMatchObject({ date: today() });
    // What the web app reads for "have I prayed today".
    expect(await get(`users/${mate.uid}/prayedLog/${id}`)).toMatchObject({ date: today() });
  });

  it('an anonymous request reaches a blocked member\'s own list exactly as it reaches the group\'s list', async () => {
    await mate.call('blockUser', { uid: asker.uid, block: true });
    const named = (await asker.call<{ id: string }>('createPrayer', { text: 'A named request.', audience: aud({ groupIds: [gid] }) })).id;
    const anon = (await asker.call<{ id: string }>('createPrayer', { text: 'An anonymous request.', audience: aud({ groupIds: [gid] }), anonymous: true })).id;
    expect(await ids(`groups/${gid}/prayers`)).toEqual(expect.arrayContaining([named, anon]));
    // A named request from someone they blocked stays out of their list.
    expect(await exists(`users/${mate.uid}/prayerFeed/${named}`)).toBe(false);
    // The anonymous one is in the group's list for them to see, so leaving it out of their own list would tell
    // them its author is someone they have a block with.
    expect(await get(`users/${mate.uid}/prayerFeed/${anon}`)).toMatchObject({ requestId: anon, mine: false });
    expect(await get(`users/${third.uid}/prayerFeed/${anon}`)).toMatchObject({ requestId: anon, mine: false });
    expect(JSON.stringify(await get(`users/${mate.uid}/prayerFeed/${anon}`))).not.toContain(asker.uid);
    await mate.call('blockUser', { uid: asker.uid, block: false });
  });
});

describe('6: the reminder index holds only real time zones and survives a settings change', () => {
  const settings = (u: TestUser) => db.doc(`users/${u.uid}/private/settings`);

  it('a made-up zone, or another spelling of a real one, never reaches the list of zones', async () => {
    const u = await createUser({ timeZone: 'America/Chicago', onboarding: { dailyReminder: true } });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'America/Chicago' }));
    // The rules accept anything shaped like a zone name. Each of these is written as a client could write it.
    const long = `Zz/${'x'.repeat(61)}`;
    await settings(u).update({ timeZone: 'Mars/Olympus_Mons', 'notifications.reminderMinutes': 9 * 60 });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'UTC', slot: 540 }));
    await settings(u).update({ timeZone: 'america/CHICAGO', 'notifications.reminderMinutes': 10 * 60 });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'America/Chicago', slot: 600 }));
    await settings(u).update({ timeZone: long, 'notifications.reminderMinutes': 11 * 60 });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'UTC', slot: 660 }));
    const zones = (await get('adminData/timezones'))!.zones as string[];
    expect(zones).toEqual(expect.arrayContaining(['America/Chicago', 'UTC']));
    // Before the fix each of the three spellings was added to the list the reminder job walks every fifteen minutes.
    for (const bad of ['Mars/Olympus_Mons', 'america/CHICAGO', long]) expect(zones).not.toContain(bad);
  });

  it('saving settings keeps the record that today\'s reminder was already sent', async () => {
    const u = await createUser({ onboarding: { dailyReminder: true } });
    await waitFor(() => exists(`reminders/${u.uid}`));
    await db.doc(`reminders/${u.uid}`).update({ lastSent: today() });
    await settings(u).update({ 'notifications.reminderMinutes': 13 * 60 + 15, translation: 'WEB' });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ slot: 13 * 60 + 15 }));
    // Before the fix the whole entry was rewritten, the mark was lost, and the next run reminded them again.
    expect(await get(`reminders/${u.uid}`)).toMatchObject({ lastSent: today(), slot: 13 * 60 + 15 });
  });

  it('someone whose only reminder is their prayer list is in the index while an item asks for one', async () => {
    const u = await createUser({ onboarding: { dailyReminder: false } });
    await settings(u).update({ 'notifications.dailyReminder': false, 'notifications.planReminder': false, 'notifications.verseOfDay': false, 'notifications.groupDigest': false, 'notifications.partners': false, 'notifications.prayer': true, 'notifications.reminderMinutes': 420 });
    await sleep(1500);
    await waitFor(async () => !(await exists(`reminders/${u.uid}`)));
    const item = db.doc(`users/${u.uid}/prayerList/i1`);
    await item.set({ text: 'For my neighbour', requestId: null, remind: 'none', done: false, createdAt: Timestamp.now() });
    await sleep(1500);
    expect(await exists(`reminders/${u.uid}`)).toBe(false);
    await item.update({ remind: 'daily' });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'UTC', slot: 420 }));
    // Done, or no longer asking: out of the index again.
    await item.update({ done: true });
    await waitFor(async () => !(await exists(`reminders/${u.uid}`)));
    await item.update({ done: false, remind: 'weekly' });
    await waitFor(() => exists(`reminders/${u.uid}`));
    await item.delete();
    await waitFor(async () => !(await exists(`reminders/${u.uid}`)));
    // With prayer notices off, an item changes nothing.
    await settings(u).update({ 'notifications.prayer': false });
    await item.set({ text: 'Again', requestId: null, remind: 'daily', done: false, createdAt: Timestamp.now() });
    await sleep(1500);
    expect(await exists(`reminders/${u.uid}`)).toBe(false);
  });
});

describe('7: reports need a verified reporter who can see the item, and are not closed by their subject', () => {
  let leader: TestUser, member: TestUser, outsider: TestUser;
  let gid: string;
  const reportsFor = async (path: string) => (await docsOf('reports')).filter((r) => r.targetPath === path);
  const post = async (u: TestUser, text: string) => `posts/${(await u.call<{ id: string }>('createPost', { kind: 'text', text, audience: aud({ groupIds: [gid] }) })).id}`;

  beforeAll(async () => {
    [leader, member, outsider] = await Promise.all([createUser({ name: 'Lee Leader' }), createUser({ name: 'Mem Ber' }), createUser({ name: 'Out Sider' })]);
    gid = (await makeGroup(leader, [member])).id;
  });

  it('an unverified account cannot report', async () => {
    const unverified = await createUser({ verified: false });
    await expectFail(unverified.call('report', { targetType: 'profile', targetPath: `users/${leader.uid}`, reason: 'Spam account.' }), 'failed-precondition');
    expect(await reportsFor(`users/${leader.uid}`)).toEqual([]);
  });

  it('nobody can report (or probe for) what they cannot see', async () => {
    const path = await post(member, 'For the group only.');
    const prayer = `prayerRequests/${(await member.call<{ id: string }>('createPrayer', { text: 'For the group only.', audience: aud({ groupIds: [gid] }) })).id}`;
    const draft = `plans/${(await save(member, 'A Private Draft')).planId}`;
    const targets: [string, string][] = [['post', path], ['prayer', prayer], ['plan', draft], ['group', `groups/${gid}`]];
    for (const [targetType, targetPath] of targets) {
      // The same answer as for something that does not exist.
      await expectFail(outsider.call('report', { targetType, targetPath, reason: 'I should not know this exists.' }), 'not-found');
      expect(await reportsFor(targetPath)).toEqual([]);
    }
    expect((await docsOf('adminQueue')).filter((q) => targets.some(([, p]) => q.path === p))).toEqual([]);
    expect((await notifications(leader.uid)).filter((n) => n.type === 'report')).toEqual([]);
    // Someone who can see it reports it as before.
    expect(await leader.call('report', { targetType: 'post', targetPath: path, reason: 'Unkind.' })).toEqual({ already: false });
    expect(await reportsFor(path)).toHaveLength(1);
    // People who blocked each other cannot see, or report, each other's profile.
    await outsider.call('blockUser', { uid: member.uid, block: true });
    await expectFail(member.call('report', { targetType: 'profile', targetPath: `users/${outsider.uid}`, reason: 'Retaliation.' }), 'not-found');
    await outsider.call('blockUser', { uid: member.uid, block: false });
  });

  it('a report about a group goes to the site admins only; its leaders cannot see or close it', async () => {
    const path = `groups/${gid}`;
    await member.call('report', { targetType: 'group', targetPath: path, reason: 'The leaders are harassing people.' });
    const [r] = await reportsFor(path);
    expect(r).toMatchObject({ status: 'open', targetType: 'group' });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ kind: 'report', status: 'open' });
    expect((await notifications(leader.uid)).find((n) => n.id === `rep_${r!.id}`)).toBeUndefined();
    expect((await leader.call<{ reports: { id: string }[] }>('listReports', { groupId: gid })).reports.map((x) => x.id)).not.toContain(r!.id);
    // Before the fix the group's own leader could dismiss it, which also closed the admins' queue entry.
    await expectFail(leader.call('resolveReport', { id: r!.id }), 'permission-denied');
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'open' });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'open' });
    await admin.call('resolveReport', { id: r!.id });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'done' });
  });

  it('a leader cannot dismiss a report about their own post; removing it leaves the report with the admins', async () => {
    const path = await post(leader, 'Something a leader should not have posted.');
    await member.call('report', { targetType: 'post', targetPath: path, reason: 'This is abusive.' });
    const [r] = await reportsFor(path);
    await expectFail(leader.call('resolveReport', { id: r!.id }), 'permission-denied');
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'open' });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'open' });
    expect(await exists(path)).toBe(true);

    await leader.call('resolveReport', { id: r!.id, remove: true });
    expect(await exists(path)).toBe(false);
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'open' });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'open' });
    expect((await leader.call<{ reports: { id: string }[] }>('listReports', { groupId: gid })).reports.map((x) => x.id)).not.toContain(r!.id);
  });

  it('the same holds for a leader\'s own anonymous prayer request', async () => {
    const id = (await leader.call<{ id: string }>('createPrayer', { text: 'An unkind request.', audience: aud({ groupIds: [gid] }), anonymous: true })).id;
    await member.call('report', { targetType: 'prayer', targetPath: `prayerRequests/${id}`, reason: 'This targets someone.' });
    const [r] = await reportsFor(`prayerRequests/${id}`);
    expect(r!.targetOwner).toBeNull();
    await expectFail(leader.call('resolveReport', { id: r!.id }), 'permission-denied');
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'open' });
  });

  it('a leader still answers reports about other people\'s posts in their group', async () => {
    const path = await post(member, 'A post someone objects to.');
    const reporter = await createUser();
    await reporter.call('joinByInvite', { code: (await get(`groups/${gid}/private/invite`))!.code });
    await reporter.call('report', { targetType: 'post', targetPath: path, reason: 'Off topic.' });
    const [r] = await reportsFor(path);
    await waitFor(async () => expect((await notifications(leader.uid)).find((n) => n.id === `rep_${r!.id}`)).toMatchObject({ type: 'report' }));
    await leader.call('resolveReport', { id: r!.id });
    expect(await get(`reports/${r!.id}`)).toMatchObject({ status: 'resolved', resolvedBy: leader.uid });
    expect(await get(`adminQueue/rep_${r!.id}`)).toMatchObject({ status: 'done' });
  });
});

describe('8: plan-run counts come from who is in the run, and a plan day is a whole number', () => {
  it('a plan reference with a fractional or textual day completes nothing', async () => {
    const u = await createUser();
    const eid = (await u.call<{ enrollmentId: string }>('startPlan', { planId: 'b_gospels-30' })).enrollmentId;
    // Written with the admin SDK, as a session that got past the rules would be.
    for (const day of [1.5, '1', 0, -1, 1e9, null]) await createSession(u.uid, { passages: [ch('MAT', 1)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day } as never });
    await createSession(u.uid, { passages: [ch('MAT', 2)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: 'not/an/id', day: 1 } });
    await createSession(u.uid, { passages: [ch('MAT', 3)] }, { planRef: { planId: 'b_gospels-30', enrollmentId: eid, day: 2 } });
    await waitFor(async () => expect(await get(`users/${u.uid}/enrollments/${eid}`)).toMatchObject({ completedDays: [2] }));
    await waitFor(async () => expect(await get(`users/${u.uid}/private/stats`)).toMatchObject({ totalSessions: 8 }));
    expect(await get(`users/${u.uid}/enrollments/${eid}`)).toMatchObject({ completedDays: [2], finishedAt: null });
  });

  it('joining, finishing, leaving and joining again cannot count a finisher twice or earn the group award', async () => {
    const [leader, m1, m2, m3] = await Promise.all([createUser(), createUser(), createUser(), createUser()]);
    const gid = (await makeGroup(leader, [m1, m2, m3])).id;
    const { runId } = await leader.call<{ runId: string }>('startGroupRun', { groupId: gid, planId: 'b_book_PHM_1', startDate: today() });
    const run = () => get(`groups/${gid}/planRuns/${runId}`);
    const join = async () => (await m1.call<{ enrollmentId: string }>('startPlan', { planId: 'b_book_PHM_1', groupId: gid, runId })).enrollmentId;
    const finish = (eid: string) => createSession(m1.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: eid, day: 1 } });

    const first = await join();
    expect(await run()).toMatchObject({ joinedCount: 2, finishedCount: 0 });
    await finish(first);
    await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 1 }, finishedCount: 1, joinedCount: 2, status: 'active' }));

    // Leaving takes their day and their finish with them. Before the fix only the joined count went down.
    await m1.call('leavePlan', { enrollmentId: first });
    expect(await run()).toMatchObject({ completedCounts: {}, finishedCount: 0, joinedCount: 1 });
    await m1.call('leavePlan', { enrollmentId: first }); // repeating it changes nothing
    expect(await run()).toMatchObject({ completedCounts: {}, finishedCount: 0, joinedCount: 1 });

    // Round again, twice. One person of four has finished, however often they do it: that is not half the group.
    for (let i = 0; i < 2; i++) {
      const again = await join();
      await finish(again);
      await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 1 }, finishedCount: 1, joinedCount: 2 }));
      if (i === 0) await m1.call('leavePlan', { enrollmentId: again });
    }
    await sleep(1500);
    expect(await run()).toMatchObject({ finishedCount: 1, status: 'active' });
    expect(await exists(`groups/${gid}/internal/run_${runId}`)).toBe(false);
    expect((await get(`groups/${gid}`))!.totals.plansCompleted).toBe(0);
    expect((await get(`groups/${gid}`))!.xp).toBeLessThan(XP.planCompleted);
    // The run document shows counts and no names; who is in it is kept where no client can read.
    expect(JSON.stringify(await run())).not.toContain(m1.uid);
    expect(Object.keys((await get(`groups/${gid}/internal/runp_${runId}`))!.members).sort()).toEqual([leader.uid, m1.uid].sort());

    // A second real finisher makes it half of four, and the award is given once.
    const e2 = (await m2.call<{ enrollmentId: string }>('startPlan', { planId: 'b_book_PHM_1', groupId: gid, runId })).enrollmentId;
    await createSession(m2.uid, { passages: [ch('PHM', 1)] }, { planRef: { planId: 'b_book_PHM_1', enrollmentId: e2, day: 1 } });
    await waitFor(async () => expect(await run()).toMatchObject({ completedCounts: { 1: 2 }, finishedCount: 2, joinedCount: 3, status: 'finished' }));
    await waitFor(async () => expect((await get(`groups/${gid}`))!.totals.plansCompleted).toBe(1));
  });
});

describe('9: the AI allowance and the Bible proxy', () => {
  it('the daily allowance is counted per UTC day, whatever time zone the client sets', async () => {
    // These two zones are 25 hours apart: at every moment they are on different calendar dates.
    const u = await createUser({ timeZone: 'Pacific/Kiritimati' });
    await u.ai({ mode: 'chat', text: 'What does the Bible say about worry?', save: false });
    await db.doc(`users/${u.uid}/private/settings`).update({ timeZone: 'Pacific/Pago_Pago' });
    await u.ai({ mode: 'chat', text: 'And about rest?', save: false });
    // Before the fix each zone had its own day, so changing the setting started the count again.
    expect(await docsOf(`users/${u.uid}/aiUsage`)).toEqual([expect.objectContaining({ id: utcDate(), count: 2 })]);
  });

  it('the author check costs more for a long devotional', async () => {
    const u = await createUser();
    const used = async () => ((await get(`users/${u.uid}/aiUsage/${utcDate()}`))?.count as number | undefined) ?? 0;
    await u.ai({ kind: 'check', title: 'A Short One', description: '', days: days() });
    expect(await used()).toBe(1);
    // About 100,000 characters: three requests' worth at 40,000 characters each.
    const res = await u.ai<{ ok: boolean; remaining: number }>({ kind: 'check', title: 'A Long One', description: '', days: [{ n: 1, title: 'Long', passages: [], blocks: longBlocks(100_000) }] });
    expect(res.ok).toBe(true);
    expect(await used()).toBe(4);
    expect(res.remaining).toBe(AI.dailyLimit - 4);
    // Not enough left for another long one: refused, and nothing is taken.
    await db.doc(`users/${u.uid}/aiUsage/${utcDate()}`).update({ count: AI.dailyLimit - 2 });
    await expectFail(u.ai({ kind: 'check', title: 'A Long One', description: '', days: [{ n: 1, title: 'Long', passages: [], blocks: longBlocks(100_000) }] }), 'resource-exhausted');
    expect(await used()).toBe(AI.dailyLimit - 2);
  });

  it('the Bible proxy is for finished, unsuspended accounts', async () => {
    const body = { translation: 'NIV', book: 'GEN', chapter: 1 };
    await expectFail(callFunction('bibleProxy', body), 'unauthenticated');
    const fresh = await createUser({ onboard: false });
    await expectFail(callFunction('bibleProxy', body, fresh.token), 'failed-precondition');
    const u = await createUser();
    // An active account gets as far as "no such translation is configured".
    await expectFail(callFunction('bibleProxy', body, u.token), 'not-found');
    await admin.call('adminSetUser', { uid: u.uid, suspended: true });
    await expectFail(callFunction('bibleProxy', body, u.token), 'permission-denied');
  });
});

describe('10: only the content that was submitted is published', () => {
  it('a submission records the fingerprint of its revision', async () => {
    const author = await createUser();
    const { planId } = await save(author, 'Fingerprinted');
    const p = await submitPublic(author, planId);
    expect(p).toMatchObject({ status: 'published', liveRevision: 1 });
    expect(p.review.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await get(`plans/${planId}/revisions/1`)).toMatchObject({ published: true });
  });

  it('a revision that no longer matches what was submitted is held, even when the reviewer passes it', async () => {
    const author = await createUser();
    const { planId } = await save(author, 'Swapped Under Review');
    // The state a racing edit leaves behind: queued for review with the fingerprint of different content.
    await db.doc(`plans/${planId}`).update({ scope: 'public', status: 'in_review', reviewKind: 'public', review: { state: 'queued', revision: 1, hash: 'a'.repeat(64), requestedAt: Timestamp.now() } });
    const p = await waitFor(async () => {
      const x = (await plan(planId))!;
      return x.status !== 'in_review' ? x : null;
    });
    expect(p).toMatchObject({ status: 'held', listed: false, liveRevision: null });
    expect((await reviews(planId)).map((r) => `${r.stage}:${r.verdict}`).sort()).toEqual(['ai:pass', 'error:error']);
  });

  it('a submission withdrawn while it waits is not published when the review finishes', async () => {
    const author = await createUser();
    const { planId } = await save(author, 'Withdrawn Mid Review');
    await author.call('submitPlan', { planId, scope: 'public' });
    await author.call('unpublishPlan', { planId });
    // Whichever of the two landed first, the author's withdrawal is what stands once the review is over.
    await sleep(4000);
    expect(await plan(planId)).toMatchObject({ status: 'draft', scope: 'private', listed: false, liveRevision: null });
  });

  it('an administrator cannot approve content that changed after it was submitted', async () => {
    const author = await createUser();
    const { planId } = await save(author, 'Changed Before Approval', 'FLAGME');
    expect(await submitPublic(author, planId)).toMatchObject({ status: 'held' });
    await db.doc(`plans/${planId}/revisions/1/days/1`).update({ title: 'Swapped after review' });
    await expectFail(admin.call('adminReviewDecision', { planId, decision: 'approve' }), 'failed-precondition');
    expect(await plan(planId)).toMatchObject({ status: 'held', listed: false, liveRevision: null });
  });
});

describe('11: repeated calls are limited and change nothing the second time', () => {
  it('markPrayerAnswered: a second call does not notify again or reset the celebration post', async () => {
    const [asker, mate] = await Promise.all([createUser({ name: 'Asker' }), createUser({ name: 'Mate' })]);
    const gid = (await makeGroup(asker, [mate])).id;
    const id = (await asker.call<{ id: string }>('createPrayer', { text: 'For a new job.', audience: aud({ groupIds: [gid] }) })).id;
    await mate.call('prayFor', { id });
    await asker.call('markPrayerAnswered', { id, note: 'I got the job.' });
    await waitFor(async () => expect(await get(`users/${mate.uid}/notifications/pa_${id}`)).toMatchObject({ type: 'prayer_answered' }));
    // People have responded to the celebration post since.
    await db.doc(`posts/pa_${id}`).update({ commentCount: 4, reactionCounts: { amen: 3 } });
    const created = (await get(`posts/pa_${id}`))!.createdAt.toMillis();
    await db.doc(`users/${mate.uid}/notifications/pa_${id}`).delete();

    expect(await asker.call('markPrayerAnswered', { id, note: 'I got the job.' })).toEqual({ already: true });
    expect(await asker.call('markPrayerAnswered', { id, note: 'I got the job, and it starts Monday.' })).toEqual({ already: true });
    await sleep(1000);
    expect(await get(`posts/pa_${id}`)).toMatchObject({ commentCount: 4, reactionCounts: { amen: 3 }, text: 'I got the job.' });
    expect((await get(`posts/pa_${id}`))!.createdAt.toMillis()).toBe(created);
    expect(await exists(`users/${mate.uid}/notifications/pa_${id}`)).toBe(false);
    // The note itself can still be corrected.
    expect(await get(`prayerRequests/${id}`)).toMatchObject({ status: 'answered', answeredNote: 'I got the job, and it starts Monday.' });
    expect((await rateDocs(asker, 'markPrayerAnswered')).length).toBeGreaterThan(0);
  });

  it('requestChurchLink and respondChurchLink: asking twice tells nobody twice and counts a group once', async () => {
    const [pastor, leader] = await Promise.all([createUser({ name: 'Pastor' }), createUser({ name: 'Leader' })]);
    const church = await pastor.call<{ id: string; inviteCode: string }>('createChurch', { name: 'Link Church' });
    await leader.call('joinByInvite', { code: church.inviteCode });
    const gid = (await makeGroup(leader)).id;
    // Unlinking a group that is not linked changes nothing.
    expect(await leader.call('requestChurchLink', { groupId: gid, churchId: null })).toEqual({ changed: false });

    await leader.call('requestChurchLink', { groupId: gid, churchId: church.id });
    expect(await get(`groups/${gid}`)).toMatchObject({ churchPending: church.id, churchId: null });
    expect(await get(`users/${pastor.uid}/notifications/link_${gid}`)).toMatchObject({ type: 'church_link' });
    await db.doc(`users/${pastor.uid}/notifications/link_${gid}`).delete();
    expect(await leader.call('requestChurchLink', { groupId: gid, churchId: church.id })).toEqual({ changed: false });
    expect(await exists(`users/${pastor.uid}/notifications/link_${gid}`)).toBe(false);

    await pastor.call('respondChurchLink', { churchId: church.id, groupId: gid, accept: true });
    expect(await get(`groups/${gid}`)).toMatchObject({ churchId: church.id, churchPending: null });
    expect(await get(`churches/${church.id}`)).toMatchObject({ groupCount: 1 });
    const told = (await notifications(leader.uid)).filter((n) => n.type === 'church_link').length;
    // Answering again, or asking to link where it already is: nothing changes and nobody is told.
    await expectFail(pastor.call('respondChurchLink', { churchId: church.id, groupId: gid, accept: true }), 'not-found');
    expect(await leader.call('requestChurchLink', { groupId: gid, churchId: church.id })).toEqual({ changed: false });
    expect(await get(`churches/${church.id}`)).toMatchObject({ groupCount: 1 });
    expect((await notifications(leader.uid)).filter((n) => n.type === 'church_link')).toHaveLength(told);

    // Unlinking twice takes the count down once.
    await leader.call('requestChurchLink', { groupId: gid, churchId: null });
    expect(await leader.call('requestChurchLink', { groupId: gid, churchId: null })).toEqual({ changed: false });
    expect(await get(`churches/${church.id}`)).toMatchObject({ groupCount: 0 });
    expect((await rateDocs(leader, 'requestChurchLink')).length).toBeGreaterThan(0);
    expect((await rateDocs(pastor, 'respondChurchLink')).length).toBeGreaterThan(0);
  });

  it('setMemberRole: giving someone the role they have writes nothing', async () => {
    const [owner, member] = await Promise.all([createUser(), createUser()]);
    const gid = (await makeGroup(owner, [member])).id;
    await owner.call('setMemberRole', { groupId: gid, uid: member.uid, role: 'leader' });
    const before = (await db.doc(`groups/${gid}/members/${member.uid}`).get()).updateTime!.toMillis();
    expect(await owner.call('setMemberRole', { groupId: gid, uid: member.uid, role: 'leader' })).toEqual({ changed: false });
    expect((await db.doc(`groups/${gid}/members/${member.uid}`).get()).updateTime!.toMillis()).toBe(before);
    expect(await get(`groups/${gid}/members/${member.uid}`)).toMatchObject({ role: 'leader' });
    expect((await rateDocs(owner, 'setMemberRole')).length).toBeGreaterThan(0);
  });
});

describe('12: smaller fixes', () => {
  it('blocking a friend takes each friend count down once, however often it is called', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await makeFriends(a, b);
    expect(await get(`users/${a.uid}/private/memberIndex`)).toMatchObject({ friendCount: 1 });
    await Promise.all([a.call('blockUser', { uid: b.uid, block: true }), a.call('blockUser', { uid: b.uid, block: true }), a.call('removeFriend', { uid: b.uid })]);
    await a.call('blockUser', { uid: b.uid, block: true });
    for (const u of [a, b]) expect(await get(`users/${u.uid}/private/memberIndex`)).toMatchObject({ friendCount: 0 });
  });

  it('signing out everywhere removes every device\'s push registration', async () => {
    const u = await createUser();
    for (const id of ['phone', 'laptop']) await db.doc(`users/${u.uid}/devices/${id}`).set({ token: `tok-${id}`, platform: 'test', updatedAt: Timestamp.now() });
    await u.call('signOutEverywhere');
    expect(await ids(`users/${u.uid}/devices`)).toEqual([]);
  });

  it('ids and uids are held to the id pattern; built-in plan ids still fit it', async () => {
    const u = await createUser();
    await expectFail(u.call('blockUser', { uid: 'someone/blocks/other', block: true }), 'invalid-argument');
    await expectFail(u.call('sendFriendRequest', { uid: 'a/b' }), 'invalid-argument');
    await expectFail(u.call('cancelFriendRequest', { to: 'a b' }), 'invalid-argument');
    await expectFail(u.call('startPlan', { planId: 'plans/x/revisions' }), 'invalid-argument');
    await expectFail(u.call('deletePost', { postId: 'x/comments/y' }), 'invalid-argument');
    await expectFail(u.call('createPost', { kind: 'milestone', text: '', milestoneId: '../private/stats', audience: aud({ friends: true }) }), 'invalid-argument');
    expect((await docsOf('blocks')).filter((b) => b.blocker === u.uid)).toEqual([]);
    for (const planId of ['b_gospels-30', 'b_book_PHM_1']) expect((await u.call<{ enrollmentId: string }>('startPlan', { planId })).enrollmentId).toBeTruthy();
  });

  it('a session deleted before its chapters could be corrected does not fail the trigger or leave a post', async () => {
    const u = await createUser();
    const gid = (await makeGroup(u)).id;
    // The event for a session whose `chapters` do not match its passages, arriving after the session is gone.
    const gone = { uid: u.uid, type: 'bible', source: 'physical', passages: [ch('JHN', 3)], chapters: ['GEN.1', 'GEN.2'], durationSec: 600, localDate: today(), title: '', takeaway: '', groupIds: [gid], friends: false, share: { duration: true, passages: true, takeaway: true }, auto: false, planRef: null, startedAt: null, endedAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() };
    // Before the fix this threw NOT_FOUND, and a trigger with retries on throws again on every retry.
    await expect(onSessionWritten('never-written', undefined, gone as never)).resolves.toBeUndefined();
    expect(await exists('sessions/never-written')).toBe(false);
    expect(await exists('posts/s_never-written')).toBe(false);
    expect((await get(`users/${u.uid}/private/stats`))?.totalSessions ?? 0).toBe(0);
  });

  it('one session adds at most a long book\'s worth of chapters to a group\'s total', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const gid = (await makeGroup(a, [b])).id;
    // Thirty whole-book ranges: the Law, the history books, Psalms, the prophets. Hundreds of chapters in one entry.
    const books = ['GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH', 'JOB', 'PSA', 'PRO', 'ISA', 'JER', 'EZK', 'DAN', 'MAT', 'MRK', 'LUK', 'JHN', 'ACT', 'ROM', '1CO', '2CO', 'HEB', 'REV'] as const;
    await createSession(a.uid, { passages: books.map((bk) => ch(bk, 1, book(bk).chapters)), durationSec: 600, groupIds: [gid] });
    await waitFor(async () => expect((await get(`groups/${gid}`))!.totals.sessions).toBe(1));
    expect((await get(`groups/${gid}`))!.totals.chapters).toBe(LIMITS.groupChaptersPerSessionMax);
    // Their own record is theirs: it keeps everything they logged.
    await waitFor(async () => expect((await get(`users/${a.uid}/private/stats`))!.totalChapters).toBeGreaterThan(900));
    // An ordinary session is counted in full.
    await createSession(b.uid, { passages: [ch('PSA', 1, 5)], groupIds: [gid] });
    await waitFor(async () => expect((await get(`groups/${gid}`))!.totals.chapters).toBe(LIMITS.groupChaptersPerSessionMax + 5));
  });

  it('a revision taken down and then rejected stops being a published revision', async () => {
    const author = await createUser();
    const { planId } = await save(author, 'Published, Pulled, Rejected');
    await submitPublic(author, planId);
    expect(await get(`plans/${planId}/revisions/1`)).toMatchObject({ published: true });
    for (const r of await Promise.all([createUser(), createUser(), createUser()])) await r.call('report', { targetType: 'plan', targetPath: `plans/${planId}`, reason: 'This does not seem right.' });
    await admin.call('adminReviewDecision', { planId, decision: 'reject', reason: 'Removed after review.' });
    expect(await plan(planId)).toMatchObject({ status: 'rejected', liveRevision: null, listed: false });
    expect(await get(`plans/${planId}/revisions/1`)).toMatchObject({ published: false });
  });
});
