/**
 * Things that must hold when something goes wrong or someone means harm: an account deletion that was cut off is
 * finished, a person cannot be pestered with friend requests, a hurtful comment can be removed by the person it was
 * left for, and nobody lands in a church they were not told about. The hourly job cannot be fired by the emulator, so
 * its body is imported and run here, as in 13-scheduled.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Timestamp, auth, ch, createSession, createUser, db, docsOf, dumpAll, exists, expectFail, get, ids, makeFriends, makeGroup, notifications, resetEmulators, sleep, waitFor, type TestUser } from './helpers';
import { beginDeletion, resumeDeletions } from '../../functions/src/deletion';
import { onSessionWritten } from '../../functions/src/sessions';
import { onPostWritten } from '../../functions/src/social';

beforeAll(resetEmulators);

const mentions = async (uid: string) => (await dumpAll()).filter((d) => d.path.includes(uid) || JSON.stringify(d.data).includes(uid)).map((d) => d.path).sort();
const later = () => Date.now() + 20 * 60_000;
const DAY = 86400_000;

describe('deleting an account always finishes', () => {
  it('cut off right after it began: nobody can get back in, and the hourly job does the rest', async () => {
    const [v, mate] = await Promise.all([createUser({ name: 'Vic Leaving' }), createUser({ name: 'Mo Mate' })]);
    const g = await makeGroup(v, [mate]);
    await makeFriends(v, mate);
    await createSession(v.uid, { passages: [ch('JHN', 1)], groupIds: [g.id] }, { note: 'Private.' });
    await waitFor(async () => (await get(`users/${v.uid}/private/stats`))?.totalSessions === 1);
    const before = (await get('adminData/counters'))!.users as number;

    await beginDeletion(v.uid, false);
    await expect(auth.getUser(v.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect(await exists(`users/${v.uid}`)).toBe(false);
    // Another device that is still signed in cannot bring the account back.
    await expectFail(v.call('completeOnboarding', { displayName: 'Back Again', username: v.username, age13: true, acceptTerms: true, timeZone: 'UTC', translation: 'KJV', autoLog: 'ask', dailyReminder: false, reminderMinutes: 420 }), 'failed-precondition');

    // A run that may still be going is left alone.
    await resumeDeletions();
    expect(await exists(`deletions/${v.uid}`)).toBe(true);
    expect((await db.collection('sessions').where('uid', '==', v.uid).get()).size).toBe(1);

    await resumeDeletions(later());
    await waitFor(async () => (await mentions(v.uid)).length === 0, 30_000, 500);
    expect(await get(`groups/${g.id}`)).toMatchObject({ ownerUid: mate.uid, memberCount: 1 });
    expect(await get(`users/${mate.uid}/private/memberIndex`)).toMatchObject({ friendCount: 0 });
    expect((await get('adminData/counters'))!.users).toBe(before - 1);
    // Nothing left to do: running again changes nothing.
    await resumeDeletions(later());
    expect((await get('adminData/counters'))!.users).toBe(before - 1);
  });

  it('cut off in the middle of leaving a group and a friend: the rest is done, and nothing is counted twice', async () => {
    const [v, mate, done] = await Promise.all([createUser({ name: 'Val Halfway' }), createUser({ name: 'Ned Next' }), createUser({ name: 'Dee Done' })]);
    const g = await makeGroup(v, [mate, done]);
    await makeFriends(v, mate);
    await makeFriends(v, done);
    await beginDeletion(v.uid, false);
    // As the first run would have left it: out of the group, which still names them as its owner, and one friend dealt with.
    await db.doc(`groups/${g.id}/members/${v.uid}`).delete();
    await db.doc(`groups/${g.id}`).update({ memberCount: 2 });
    await db.doc(`users/${v.uid}/private/memberIndex`).set({ groupIds: [], churchIds: [], friendCount: 2 });
    await db.doc(`friendships/${[v.uid, done.uid].sort().join('_')}`).delete();
    await db.doc(`users/${done.uid}/private/memberIndex`).update({ friendCount: 0 });

    await resumeDeletions(later());
    const group = (await get(`groups/${g.id}`))!;
    expect(group).toMatchObject({ memberCount: 2 });
    expect([mate.uid, done.uid]).toContain(group.ownerUid);
    expect(await get(`groups/${g.id}/members/${group.ownerUid}`)).toMatchObject({ role: 'owner' });
    for (const f of [mate, done]) expect(await get(`users/${f.uid}/private/memberIndex`)).toMatchObject({ friendCount: 0 });
    await waitFor(async () => (await mentions(v.uid)).length === 0, 30_000, 500);
  });

  it('a step that keeps failing does not keep the rest: it is tried again, then an administrator is told', async () => {
    const v = await createUser({ name: 'Una Unlucky' });
    await createSession(v.uid, { passages: [ch('JHN', 2)] });
    // A record no version of the app would write, so this one step can never succeed.
    await db.doc(`users/${v.uid}/reacted/broken`).set({ path: 'not/a/document' });
    await db.doc(`users/${v.uid}/annotations/a1`).set({ type: 'note', ref: 'JHN.1.1', ord: 1, color: null, text: 'Mine alone', createdAt: new Date(), updatedAt: new Date() });
    expect(await v.call('deleteAccount', { confirm: 'DELETE' })).toEqual({ status: 'finishing' });
    // Everything that could go is gone at once, what they wrote included. Only the record that says where to look stays.
    expect((await db.collection('sessions').where('uid', '==', v.uid).get()).size).toBe(0);
    expect(await ids(`users/${v.uid}/annotations`)).toEqual([]);
    expect(await ids(`users/${v.uid}/reacted`)).toEqual(['broken']);
    expect(await get(`deletions/${v.uid}`)).toMatchObject({ attempts: 1 });

    for (let i = 0; i < 5; i++) await resumeDeletions(later());
    await waitFor(async () => (await mentions(v.uid)).length === 0, 30_000, 500);
    const alerts = (await docsOf('adminQueue')).filter((a) => a.id.startsWith('deletion_'));
    expect(alerts).toHaveLength(1);
    expect(JSON.stringify(alerts[0])).toContain('reactions');
    // The alert says which step, not who it was.
    expect(JSON.stringify(alerts[0])).not.toContain('Una');
  });

  it('a reading that arrives afterwards from another device is removed as well', async () => {
    const v = await createUser({ name: 'Lars Late' });
    expect(await v.call('deleteAccount', { confirm: 'DELETE' })).toEqual({ status: 'deleted' });
    const id = await createSession(v.uid, { passages: [ch('JHN', 3)] });
    await waitFor(async () => !(await exists(`sessions/${id}`)));
    expect(await mentions(v.uid)).toEqual([]);
  });
});

describe('a background event that arrives empty', () => {
  it('is ignored: a reading written and deleted again before its event was dealt with', async () => {
    await expect(onSessionWritten('gone', undefined, undefined)).resolves.toBeUndefined();
    await expect(onPostWritten('gone', undefined, undefined)).resolves.toBeUndefined();
  });
});

describe('friend requests cannot be used to pester', () => {
  const ask = (a: TestUser, b: TestUser) => a.call<{ status: string }>('sendFriendRequest', { uid: b.uid });
  const record = (a: TestUser, b: TestUser) => get(`friendAsks/${a.uid}_${b.uid}`);
  const notice = async (from: TestUser, to: TestUser) => (await notifications(to.uid)).find((n) => n.id === `fr_${from.uid}`);

  it('asking twice is one request and one notice', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await ask(a, b);
    await db.doc(`users/${b.uid}/notifications/fr_${a.uid}`).update({ read: true });
    expect(await ask(a, b)).toEqual({ status: 'requested' });
    // Not unread again.
    expect(await notice(a, b)).toMatchObject({ read: true });
  });

  it('taking it back and sending it again puts it in the list, but the phone rings once a week at most', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await ask(a, b);
    const rang = (await record(a, b))!.rangAt as Timestamp;
    for (let i = 0; i < 3; i++) {
      await a.call('cancelFriendRequest', { to: b.uid });
      expect(await ask(a, b)).toEqual({ status: 'requested' });
      expect(await notice(a, b)).toBeTruthy();
    }
    expect((await record(a, b))!.rangAt).toEqual(rang);
    await db.doc(`friendAsks/${a.uid}_${b.uid}`).update({ rangAt: Timestamp.fromMillis(Date.now() - 8 * DAY) });
    await a.call('cancelFriendRequest', { to: b.uid });
    await ask(a, b);
    expect(((await record(a, b))!.rangAt as Timestamp).toMillis()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('after a no they cannot be asked again for a month, but can do the asking themselves', async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    await ask(a, b);
    await b.call('respondFriendRequest', { from: a.uid, accept: false });
    const e = await expectFail(ask(a, b), 'failed-precondition');
    expect(e.message).toContain('not long ago');
    expect(await notice(a, b)).toBeUndefined();
    expect(await exists(`friendRequests/${a.uid}_${b.uid}`)).toBe(false);

    await db.doc(`friendAsks/${a.uid}_${b.uid}`).update({ declinedAt: Timestamp.fromMillis(Date.now() - 31 * DAY) });
    expect(await ask(a, b)).toEqual({ status: 'requested' });
    await b.call('respondFriendRequest', { from: a.uid, accept: false });

    expect(await ask(b, a)).toEqual({ status: 'requested' });
    await a.call('respondFriendRequest', { from: b.uid, accept: true });
    // Friends now, so nothing about asking is kept.
    expect(await record(a, b)).toBeUndefined();
    expect(await record(b, a)).toBeUndefined();
  });
});

describe('comments under one’s own post or request', () => {
  let n = 0;
  const comment = async (path: string, u: TestUser, text: string) => {
    const ref = db.doc(`${path}/comments/r${++n}`);
    await ref.set({ authorUid: u.uid, authorName: u.name, authorPhoto: null, text, createdAt: new Date(), editedAt: null });
    return ref.path;
  };
  const body = async (u: TestUser, tag: string) => (await notifications(u.uid)).find((x) => x.id === tag)?.body as string | undefined;

  it('can be removed by the person they were left for, and leave the notices they made', async () => {
    const [leader, author, rude, kind] = await Promise.all([createUser(), createUser({ name: 'Amy Author' }), createUser(), createUser()]);
    const g = await makeGroup(leader, [author, rude, kind]);
    const { id } = await author.call<{ id: string }>('createPost', { kind: 'text', text: 'A hard week.', audience: { groupIds: [g.id], churchIds: [], friends: false } });
    const tag = `c_${id}`;
    const first = await comment(`posts/${id}`, kind, 'Praying for you.');
    await waitFor(async () => (await body(author, tag)) === 'Praying for you.');
    const bad = await comment(`posts/${id}`, rude, 'Something hurtful.');
    await waitFor(async () => (await body(author, tag)) === 'Something hurtful.');
    await waitFor(async () => (await body(kind, tag)) === 'Something hurtful.');

    await expectFail(kind.call('removeComment', { path: bad }), 'permission-denied');
    await expectFail(rude.call('removeComment', { path: first }), 'permission-denied');
    await author.call('removeComment', { path: bad });
    expect(await exists(bad)).toBe(false);
    for (const u of [author, kind]) await waitFor(async () => (await body(u, tag)) === undefined);
    await waitFor(async () => (await get(`posts/${id}`))?.commentCount === 1);

    // Removing one that a newer comment has already replaced in the notice leaves the newer one there.
    const next = await comment(`posts/${id}`, leader, 'Call me tonight.');
    await waitFor(async () => (await body(author, tag)) === 'Call me tonight.');
    await author.call('removeComment', { path: first });
    await waitFor(async () => (await get(`posts/${id}`))?.commentCount === 1);
    await sleep(500);
    expect(await body(author, tag)).toBe('Call me tonight.');
    expect(await exists(next)).toBe(true);
  });

  it('a prayer request too, also when it was asked anonymously', async () => {
    const [leader, asker, other] = await Promise.all([createUser(), createUser(), createUser()]);
    const g = await makeGroup(leader, [asker, other]);
    const { id } = await asker.call<{ id: string }>('createPrayer', { text: 'For my family.', anonymous: true, audience: { groupIds: [g.id], churchIds: [], friends: false } });
    const path = await comment(`prayerRequests/${id}`, leader, 'Unhelpful advice.');
    await expectFail(other.call('removeComment', { path }), 'permission-denied');
    await asker.call('removeComment', { path });
    expect(await exists(path)).toBe(false);
  });
});

describe('a group that belongs to a church', () => {
  it('says so in the invitation, and adds only those who were told', async () => {
    const [pastor, told, notTold, asks] = await Promise.all([createUser({ name: 'Pia Pastor' }), createUser(), createUser(), createUser()]);
    const church = await pastor.call<{ id: string }>('createChurch', { name: 'Told Church' });
    const g = await makeGroup(pastor);
    expect(await told.call('previewInvite', { code: g.inviteCode })).toMatchObject({ found: true, church: null });
    await pastor.call('requestChurchLink', { groupId: g.id, churchId: church.id });
    expect(await told.call('previewInvite', { code: g.inviteCode })).toMatchObject({ found: true, church: { id: church.id, name: 'Told Church' } });
    const inChurch = (u: TestUser) => exists(`churches/${church.id}/members/${u.uid}`);

    await told.call('joinByInvite', { code: g.inviteCode, toldChurch: church.id });
    expect(await inChurch(told)).toBe(true);
    // An older screen says nothing about it, so the person joins the group and only the group.
    await notTold.call('joinByInvite', { code: g.inviteCode });
    expect(await exists(`groups/${g.id}/members/${notTold.uid}`)).toBe(true);
    expect(await inChurch(notTold)).toBe(false);

    // Where a leader approves people first, what they were told is remembered until then.
    await pastor.call('updateGroup', { groupId: g.id, approveJoins: true });
    expect(await asks.call('joinByInvite', { code: g.inviteCode, toldChurch: church.id })).toMatchObject({ status: 'requested' });
    expect(await inChurch(asks)).toBe(false);
    await pastor.call('respondJoinRequest', { groupId: g.id, uid: asks.uid, accept: true });
    expect(await inChurch(asks)).toBe(true);

    await pastor.call('updateChurch', { churchId: church.id, autoJoinFromGroups: false });
    expect(await told.call('previewInvite', { code: g.inviteCode })).toMatchObject({ church: null });
  });
});
