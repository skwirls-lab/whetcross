/** §12B: the `aiAssistant` callable against the deterministic fake model (AI_FAKE=1). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI, longQuotes, validRef } from '@app/shared';
import { callFunction, createAdmin, createUser, db, docsOf, expectFail, get, ids, resetEmulators, today, type TestUser } from './helpers';

let admin: TestUser;
const month = () => new Date().toISOString().slice(0, 7);
const usage = async (u: TestUser) => ((await get(`users/${u.uid}/aiUsage/${today()}`))?.count as number | undefined) ?? 0;
type Block = { type: 'text'; markdown: string } | { type: 'passage'; ref: string; why: string };
type Answer = { threadId: string | null; blocks: Block[]; followups: string[]; remaining: number; limit: number };
const refsIn = (a: Answer) => a.blocks.flatMap((b) => (b.type === 'passage' ? [b.ref] : [...b.markdown.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1]!)));

beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
});
afterAll(async () => {
  await db.doc('config/ai').delete();
});

describe('aiAssistant', () => {
  it('requires a signed-in, onboarded caller and a well-formed request', async () => {
    await expectFail(callFunction('aiAssistant', { mode: 'chat', text: 'Hello' }), 'unauthenticated');
    const fresh = await createUser({ onboard: false });
    await expectFail(fresh.ai({ mode: 'chat', text: 'Hello' }), 'failed-precondition');
    const u = await createUser();
    await expectFail(u.ai({ mode: 'chat', text: '' }), 'invalid-argument');
    await expectFail(u.ai({ mode: 'sermonize', text: 'Hello' }), 'invalid-argument');
    await expectFail(u.ai({ mode: 'chat', text: 'x'.repeat(AI.maxInputChars + 1) }), 'invalid-argument');
    await expectFail(u.ai({ mode: 'explain', refs: ['HEZ.3.4'] }), 'invalid-argument');
    expect(await usage(u)).toBe(0);
    expect(await ids(`users/${u.uid}/aiThreads`)).toEqual([]);
  });

  it('answers with references only, saves the thread privately, and counts the request', async () => {
    const u = await createUser();
    const a = await u.ai<Answer>({ mode: 'verses', text: 'What does the Bible say about worry?' });
    expect(a.limit).toBe(AI.dailyLimit);
    expect(a.remaining).toBe(AI.dailyLimit - 1);
    expect(a.blocks).toEqual([
      { type: 'text', markdown: 'Here are passages that speak to this. God invites his people to bring their cares to him {{1PE.5.7}}.' },
      { type: 'passage', ref: 'PHP.4.6-PHP.4.7', why: 'Paul tells believers to pray about everything, with a promise of peace.' },
      { type: 'passage', ref: 'MAT.6.25-MAT.6.34', why: 'Jesus teaches about worry in the Sermon on the Mount.' },
    ]);
    expect(a.followups).toEqual(['What does it mean to cast my cares on God?', 'Show me a psalm for anxious days']);
    for (const r of refsIn(a)) expect(validRef(r)).toBe(r);
    expect(await usage(u)).toBe(1);

    expect(a.threadId).toBeTruthy();
    expect(await get(`users/${u.uid}/aiThreads/${a.threadId}`)).toMatchObject({ title: 'What does the Bible say about worry?', mode: 'verses' });
    const messages = (await docsOf(`users/${u.uid}/aiThreads/${a.threadId}/messages`)).sort((x, y) => x.createdAt.toMillis() - y.createdAt.toMillis());
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[0]).toMatchObject({ text: 'What does the Bible say about worry?', refs: [], mode: 'verses' });
    expect(messages[1]!.blocks).toEqual(a.blocks);

    // A follow-up continues the same thread; an unsaved request leaves nothing behind.
    const b = await u.ai<Answer>({ mode: 'chat', text: 'Tell me more.', threadId: a.threadId });
    expect(b.threadId).toBe(a.threadId);
    expect(b.remaining).toBe(AI.dailyLimit - 2);
    expect(await ids(`users/${u.uid}/aiThreads/${a.threadId}/messages`)).toHaveLength(4);
    const c = await u.ai<Answer>({ mode: 'explain', refs: ['JHN.3.16'], save: false });
    expect(c.threadId).toBeNull();
    expect(c.blocks.length).toBeGreaterThan(0);
    expect(await ids(`users/${u.uid}/aiThreads`)).toEqual([a.threadId]);
    expect(await usage(u)).toBe(3);
  });

  it('FAKEREF: references that do not exist are removed before anything reaches the client', async () => {
    const u = await createUser();
    const a = await u.ai<Answer>({ mode: 'chat', text: 'FAKEREF please cite Hezekiah 3:4' });
    // The fake model cited {{HEZ.3.4}} inline and a passage block for REV.23.1; neither exists.
    expect(a.blocks).toEqual([{ type: 'text', markdown: 'See and {{JHN.3.16}}.' }]);
    expect(JSON.stringify(a)).not.toContain('HEZ');
    expect(JSON.stringify(a)).not.toContain('REV.23');
    for (const r of refsIn(a)) expect(validRef(r)).toBe(r);
    // What is stored is the validated answer, not the raw model output.
    const stored = JSON.stringify(await docsOf(`users/${u.uid}/aiThreads/${a.threadId}/messages`));
    expect(stored).not.toContain('HEZ.3.4');
    expect(stored).not.toContain('REV.23.1');
  });

  it('QUOTEME: an answer that writes out Scripture is not passed on', async () => {
    const u = await createUser();
    const a = await u.ai<Answer>({ mode: 'chat', text: 'QUOTEME what does John 3:16 say?' });
    expect(a.blocks.length).toBeGreaterThan(0);
    const text = JSON.stringify(a);
    expect(text).not.toContain('For God so loved');
    for (const b of a.blocks) expect(longQuotes(b.type === 'text' ? b.markdown : b.why)).toEqual([]);
    for (const r of refsIn(a)) expect(validRef(r)).toBe(r);
    expect(JSON.stringify(await docsOf(`users/${u.uid}/aiThreads/${a.threadId}/messages`))).not.toContain('For God so loved');
    // One user request, however many model calls it took.
    expect(await usage(u)).toBe(1);
  });

  it('a model failure is a friendly error and does not use up the allowance', async () => {
    const u = await createUser();
    const e = await expectFail(u.ai({ mode: 'chat', text: 'MODELERROR' }), 'internal');
    expect(e.message).toContain('could not give a reliable answer');
    expect(e.message).not.toContain('Simulated');
    expect(await usage(u)).toBe(0);
    expect(await ids(`users/${u.uid}/aiThreads`)).toEqual([]);
  });

  it('enforces one daily limit, the same for every account', async () => {
    const u = await createUser();
    const limit = AI.dailyLimit;
    expect(limit).toBe(100);
    expect(await u.ai<Answer>({ mode: 'chat', text: 'Question 1', save: false })).toMatchObject({ limit, remaining: limit - 1 });
    // The burst limit (30 requests in ten minutes) stops a test asking all hundred, so the day's count is moved to
    // three short of the allowance and the last three are asked for real.
    await db.doc(`users/${u.uid}/aiUsage/${today()}`).update({ count: limit - 3 });
    for (let left = 2; left >= 0; left--) expect((await u.ai<Answer>({ mode: 'chat', text: `Question with ${left} left`, save: false })).remaining).toBe(left);
    const e = await expectFail(u.ai({ mode: 'chat', text: 'One more' }), 'resource-exhausted');
    expect(e.message).toContain(String(limit));
    expect(await usage(u)).toBe(limit);
    expect(await ids(`users/${u.uid}/aiThreads`)).toEqual([]);

    // Yesterday's count does not carry over.
    const v = await createUser();
    await db.doc(`users/${v.uid}/aiUsage/2020-01-01`).set({ count: 500 });
    expect(await v.ai<Answer>({ mode: 'chat', text: 'New day', save: false })).toMatchObject({ limit, remaining: limit - 1 });
    // Nobody has a larger allowance: an administrator is refused at the same count, and no action can raise it.
    await db.doc(`users/${admin.uid}/aiUsage/${today()}`).set({ count: limit });
    await expectFail(admin.ai({ mode: 'chat', text: 'One more' }), 'resource-exhausted');
    await db.doc(`users/${admin.uid}/aiUsage/${today()}`).delete();
    await admin.call('adminSetUser', { uid: u.uid, dailyLimit: 100000 });
    await expectFail(u.ai({ mode: 'chat', text: 'Still one more' }), 'resource-exhausted');
    expect(await usage(u)).toBe(limit);
  });

  it('budget guard: refuses everyone once the month\'s spend reaches the budget', async () => {
    const u = await createUser();
    await db.doc('config/ai').set({ enabled: true, monthlyBudgetUsd: 25, spentUsd: 25, month: month() });
    const e = await expectFail(u.ai({ mode: 'chat', text: 'Are you there?' }), 'resource-exhausted');
    expect(e.message).toContain('reached its limit for this month');
    expect(await usage(u)).toBe(0);
    await db.doc('config/ai').update({ spentUsd: 25.01 });
    await expectFail(u.ai({ mode: 'chat', text: 'Are you there?' }), 'resource-exhausted');

    // Raising the budget turns it back on.
    await expectFail(u.call('adminSetAiConfig', { monthlyBudgetUsd: 100 }), 'permission-denied');
    await admin.call('adminSetAiConfig', { monthlyBudgetUsd: 100 });
    expect(await get('config/ai')).toMatchObject({ monthlyBudgetUsd: 100, spentUsd: 25.01, enabled: true });
    expect((await u.ai<Answer>({ mode: 'chat', text: 'Are you there?', save: false })).blocks.length).toBeGreaterThan(0);

    // Spend recorded for an earlier month does not count against this one.
    await db.doc('config/ai').set({ enabled: true, monthlyBudgetUsd: 25, spentUsd: 999, month: '2020-01' });
    expect((await u.ai<Answer>({ mode: 'chat', text: 'New month', save: false })).blocks.length).toBeGreaterThan(0);
    expect(await get('config/ai')).toMatchObject({ month: month(), spentUsd: 0 });
  });

  it('stops the assistant before the month is spent, so that devotionals can still be reviewed, and paces it by the day', async () => {
    const u = await createUser();
    const ask = () => u.ai<Answer>({ mode: 'chat', text: 'Are you there?', save: false });
    await db.doc('config/ai').set({ enabled: true, monthlyBudgetUsd: 20, spentUsd: 16.99, month: month() });
    await ask();
    await db.doc('config/ai').update({ spentUsd: 17 });
    expect((await expectFail(ask(), 'resource-exhausted')).message).toContain('for this month');

    // A runaway day stops for the day; yesterday's spending does not count against today.
    await db.doc('config/ai').set({ enabled: true, monthlyBudgetUsd: 20, spentUsd: 16, month: month(), day: today(), spentTodayUsd: 16 });
    const rushed = await ask().then(() => null, (e: Error) => e);
    // On the last day or two of a month an even share can be all of it, so there the pace may not bite.
    const daysLeft = new Date(Date.UTC(Number(today().slice(0, 4)), Number(today().slice(5, 7)), 0)).getUTCDate() - Number(today().slice(8)) + 1;
    if (daysLeft > 3) expect(rushed?.message).toContain('come back tomorrow');
    await db.doc('config/ai').update({ day: '2000-01-01' });
    await ask();
    await db.doc('config/ai').set({ enabled: true, monthlyBudgetUsd: 25, spentUsd: 0, month: month() });
  });

  it('needs a verified email address', async () => {
    const u = await createUser({ verified: false });
    expect((await expectFail(u.ai({ mode: 'chat', text: 'Hello' }), 'failed-precondition')).message).toContain('Verify your email');
    expect(await usage(u)).toBe(0);
  });

  it('kill switch: the admin can turn the assistant off', async () => {
    const u = await createUser();
    await admin.call('adminSetAiConfig', { enabled: false });
    const e = await expectFail(u.ai({ mode: 'chat', text: 'Hello?' }), 'failed-precondition');
    expect(e.message).toContain('turned off');
    await expectFail(u.ai({ kind: 'check', title: 'A devotional', days: [{ n: 1, title: '', passages: ['PSA.23.1'], blocks: [] }] }), 'failed-precondition');
    expect(await usage(u)).toBe(0);
    await admin.call('adminSetAiConfig', { enabled: true });
    expect((await u.ai<Answer>({ mode: 'devotional', save: false })).blocks.length).toBeGreaterThan(0);
  });

  it('a suspended account cannot use the assistant', async () => {
    const u = await createUser();
    await admin.call('adminSetUser', { uid: u.uid, suspended: true });
    // The token issued before the suspension is still valid for a while; the function must refuse it.
    await expectFail(u.ai({ mode: 'chat', text: 'Hello' }), 'permission-denied');
    expect(await usage(u)).toBe(0);
  });

  it('author pre-check: the same review an author will get, without saving anything', async () => {
    const prose = 'The Lord is near to all who call on him, and we can rest in his care today because he is faithful and kind and good to those who seek him with a whole heart every single morning of their lives.';
    const draft = (extra = '') => ({ kind: 'check', title: 'On Rest', description: 'Short.', days: [{ n: 1, title: 'Rest', passages: ['PSA.23.1-PSA.23.6'], blocks: [{ type: 'paragraph', text: `${prose} ${extra}`.trim() }] }] });
    const unverified = await createUser({ verified: false });
    await expectFail(unverified.ai(draft()), 'failed-precondition');
    const u = await createUser();
    expect(await u.ai(draft())).toMatchObject({ ok: true, stage: 'ai', findings: [], remaining: AI.dailyLimit - 1 });
    expect(await u.ai(draft('FLAGME'))).toMatchObject({ ok: false, stage: 'ai', findings: [{ day: 1, excerpt: 'FLAGME', severity: 'high' }] });
    const mech = await u.ai<{ ok: boolean; stage: string; findings: { excerpt: string }[] }>(draft('Write to me at pastor@example.com'));
    expect(mech).toMatchObject({ ok: false, stage: 'mechanical' });
    expect(mech.findings.some((f) => f.excerpt.includes('pastor@example.com'))).toBe(true);
    expect(await usage(u)).toBe(3);
    await expectFail(u.ai(draft('MODELERROR')), 'internal');
    expect(await usage(u)).toBe(3);
    expect((await db.collection('plans').where('authorUid', '==', u.uid).get()).size).toBe(0);
  });
});
