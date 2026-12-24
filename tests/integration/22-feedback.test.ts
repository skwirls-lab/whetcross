/** Feedback and screens that broke: they reach the administrators, say no more than they should, and do not flood anyone. */
import { beforeAll, describe, expect, it } from 'vitest';
import { Timestamp, callFunction, createAdmin, createUser, db, docsOf, dumpAll, expectFail, get, ids, notifications, resetEmulators, waitFor, type TestUser } from './helpers';
import { clearOldFeedback } from '../../functions/src/feedback';

let admin: TestUser;
beforeAll(async () => {
  await resetEmulators();
  admin = await createAdmin();
});

const words = { kind: 'idea', area: 'groups', screen: '/groups/…?tab=plans', text: 'A calendar of who is reading would help us.', device: 'iPhone, iOS 18, installed app', version: 'aaa1111', mayReply: false };
const DAY = 86400_000;

describe('feedback', () => {
  it('reaches the administrators with the name, and the email address only if they said so', async () => {
    const [ruth, sam] = await Promise.all([createUser({ name: 'Ruth Writer' }), createUser({ name: 'Sam Reply' })]);
    await ruth.call('sendFeedback', words);
    await sam.call('sendFeedback', { ...words, kind: 'problem', screen: null, area: 'other', text: 'The button does nothing.', mayReply: true });
    const all = await docsOf('feedback');
    const [a, b] = ['Ruth Writer', 'Sam Reply'].map((n) => all.find((x) => x.name === n)!);
    expect(a).toMatchObject({ uid: ruth.uid, kind: 'idea', area: 'groups', screen: '/groups/…?tab=plans', text: words.text, device: words.device, version: 'aaa1111', replyTo: null, status: 'open' });
    expect(JSON.stringify(a)).not.toContain('@');
    expect(b).toMatchObject({ screen: null, replyTo: sam.email });
    const n = await waitFor(async () => (await notifications(admin.uid)).find((x) => x.id === `fb_${a!.id}`));
    expect(n).toMatchObject({ type: 'admin', title: 'Ruth Writer: an idea (Groups)', body: words.text, link: '/admin?tab=feedback' });

    // Only an administrator settles it, and it can be opened again.
    await expectFail(ruth.call('adminSettleFeedback', { kind: 'feedback', id: a!.id, done: true }), 'permission-denied');
    await admin.call('adminSettleFeedback', { kind: 'feedback', id: a!.id, done: true });
    expect(await get(`feedback/${a!.id}`)).toMatchObject({ status: 'done' });
    await admin.call('adminSettleFeedback', { kind: 'feedback', id: a!.id, done: false });
    expect(await get(`feedback/${a!.id}`)).toMatchObject({ status: 'open', settledAt: null });
    await expectFail(admin.call('adminSettleFeedback', { kind: 'feedback', id: 'nothing-here', done: true }), 'not-found');
  });

  it('needs an account and something said, and takes nothing that names a group or a person', async () => {
    const u = await createUser();
    await expectFail(callFunction('api', { action: 'sendFeedback', data: words }), 'unauthenticated');
    for (const bad of [{ text: ' ' }, { screen: '/groups/Qk3fPz81' }, { area: 'elsewhere' }, { device: 'x'.repeat(200) }]) await expectFail(u.call('sendFeedback', { ...words, ...bad }), 'invalid-argument');
  });

  it('is part of a person’s data: exported, and gone with the account', async () => {
    const u = await createUser({ name: 'Gil Gone' });
    await u.call('sendFeedback', { ...words, text: 'Mine to take along.', mayReply: true });
    const out = await u.call<{ feedback: { text: string }[] }>('exportMyData');
    expect(out.feedback).toEqual([expect.objectContaining({ text: 'Mine to take along.' })]);
    await u.call('deleteAccount', { confirm: 'DELETE' });
    expect((await docsOf('feedback')).filter((x) => x.uid === u.uid)).toEqual([]);
  });
});

describe('screens that broke', () => {
  const fault = { screen: '/', message: "TypeError: Cannot read properties of null (reading 'split')", frames: ['HomePage-Ab1.js:3:44'], device: 'Android phone, Chrome', version: 'aaa1111' };
  const report = (over: object = {}, u?: TestUser) => (u ? u.call('reportBrokenScreen', { ...fault, ...over }) : callFunction('api', { action: 'reportBrokenScreen', data: { ...fault, ...over } }));
  const told = async () => (await notifications(admin.uid)).filter((n) => n.id.startsWith('broken_'));

  it('the same fault is one entry with a count, told about once, and says nothing about whose it was', async () => {
    const u = await createUser({ name: 'Una Unlucky' });
    await report({}, u);
    await report({ device: 'iPhone, iOS 18, Safari' }, u);
    // Also from someone who is not signed in.
    await report();
    const list = await docsOf('brokenScreens');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ screen: '/', message: fault.message, frames: fault.frames, count: 3, version: 'aaa1111', versions: ['aaa1111'], status: 'open' });
    expect([...list[0]!.devices].sort()).toEqual(['Android phone, Chrome', 'iPhone, iOS 18, Safari']);
    expect(await told()).toEqual([expect.objectContaining({ title: 'A screen broke for someone', link: '/admin?tab=feedback' })]);
    const all = JSON.stringify((await dumpAll()).filter((d) => d.path.startsWith('brokenScreens')));
    expect(all).not.toContain(u.uid);
    expect(all).not.toContain('Una');
  });

  it('what a person wrote is taken out again on the server, whatever was sent', async () => {
    await report({ screen: '/prayer/…', message: `Unexpected token in "Please pray for Ruth" from ruth@example.com` });
    const one = (await docsOf('brokenScreens')).find((b) => b.screen === '/prayer/…')!;
    expect(one.message).not.toMatch(/ruth|pray for/i);
    await expectFail(report({ screen: '/u/abc123' }), 'invalid-argument');
    await expectFail(report({ frames: ['https://x/?q=words'] }), 'invalid-argument');
  });

  it('once marked as fixed it is news again only from a later version', async () => {
    const id = (await docsOf('brokenScreens')).find((b) => b.screen === '/')!.id;
    await admin.call('adminSettleFeedback', { kind: 'broken', id, done: true });
    const before = (await told()).find((n) => n.id === `broken_${id}`)!;
    // Someone still on the old version.
    await report();
    expect(await get(`brokenScreens/${id}`)).toMatchObject({ status: 'done', count: 4 });
    expect((await told()).find((n) => n.id === `broken_${id}`)!.createdAt).toEqual(before.createdAt);
    await report({ version: 'bbb2222', frames: ['HomePage-Zz9.js:1:9'] });
    expect(await get(`brokenScreens/${id}`)).toMatchObject({ status: 'open', settledAt: null, count: 5, version: 'bbb2222', frames: ['HomePage-Zz9.js:1:9'] });
    expect((await told()).find((n) => n.id === `broken_${id}`)).toMatchObject({ title: 'A screen that was fixed broke again' });
  });

  it('many different faults in a day do not ring many times, and there is an end to how many are kept', async () => {
    const already = (await told()).length;
    for (let i = 0; i < 12; i++) await report({ screen: '/plans', message: `Fault ${'abcdefghijkl'[i]}` });
    expect((await docsOf('brokenScreens')).filter((b) => b.screen === '/plans')).toHaveLength(12);
    expect((await told()).length).toBeLessThanOrEqual(10);
    expect((await told()).length).toBeGreaterThan(already);

    const batch = db.batch();
    for (let i = 0; i < 100; i++) batch.set(db.doc(`brokenScreens/filler${i}`), { screen: '/', message: `Filler ${i}`, frames: [], devices: [], versions: ['x'], version: 'x', count: 1, status: 'open', firstAt: Timestamp.fromMillis(Date.now() - 9 * DAY), lastAt: new Date() });
    await batch.commit();
    const n = (await ids('brokenScreens')).length;
    await report({ screen: '/friends', message: 'One too many' });
    expect((await ids('brokenScreens')).length).toBe(n);
    // One that is known still counts.
    const id = (await docsOf('brokenScreens')).find((b) => b.message === 'Fault a')!.id;
    await report({ screen: '/plans', message: 'Fault a' });
    expect(await get(`brokenScreens/${id}`)).toMatchObject({ count: 2 });
  });
});

it('both are cleared ninety days after they were dealt with, and never before that', async () => {
  const at = (days: number) => Timestamp.fromMillis(Date.now() - days * DAY);
  await db.doc('feedback/old').set({ status: 'done', settledAt: at(91) });
  await db.doc('feedback/recent').set({ status: 'done', settledAt: at(89) });
  await db.doc('feedback/waiting').set({ status: 'open', settledAt: null, createdAt: at(400) });
  await db.doc('brokenScreens/old').set({ status: 'done', settledAt: at(91) });
  await clearOldFeedback();
  expect((await ids('feedback')).filter((x) => ['old', 'recent', 'waiting'].includes(x))).toEqual(['recent', 'waiting']);
  expect(await ids('brokenScreens')).not.toContain('old');
});
