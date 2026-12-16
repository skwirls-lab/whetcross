import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, now, profile, resetWorld, seedOne, settings, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'users/alice/days/2026-01-14': { date: '2026-01-14', seconds: 600, sessions: 1, qualifying: true, chapters: {}, byType: {}, byHour: {} },
    'users/alice/feed/p1': { postId: 'p1', authorUid: 'bob', createdAt: T0 },
    'users/alice/prayerFeed/r1': { status: 'active', createdAt: T0, groupIds: ['g1'], churchIds: [], friends: false, mine: true },
    'users/alice/prayedLog/r1': { date: '2026-01-14' },
    'users/alice/enrollments/e1': { planId: 'pl1', planTitle: 'Plan', planEmoji: '🌱', revision: 1, dayCount: 3, startDate: '2026-01-10', groupId: null, runId: null, completedDays: [1], finishedAt: null, createdAt: T0 },
    'users/alice/aiUsage/2026-01-14': { count: 2 },
    'users/alice/milestones/m1': { key: 'streak_7', title: 'Seven days', detail: '', emoji: '🔥', earnedAt: T0, shared: false, seen: false },
    'users/alice/notifications/n1': { type: 'reaction', title: 'Bob reacted', body: '', link: '/post/p1', read: false, createdAt: T0 },
    'users/alice/devices/d1': { token: 'tok', platform: 'web', updatedAt: T0 },
    'users/alice/annotations/a1': { type: 'note', ref: 'JHN.3.16', ord: 43003016, color: null, text: 'Loved', createdAt: T0, updatedAt: T0 },
    'users/alice/prayerList/l1': { text: 'For mom', requestId: null, remind: 'none', done: false, createdAt: T0 },
    'users/alice/aiThreads/t1': { title: 'Romans 8', updatedAt: T0 },
    'users/alice/aiThreads/t1/messages/m1': { role: 'user', text: 'What does it mean?', createdAt: T0 },
  }),
);

describe('users/{uid} profile', () => {
  it('any signed-in person can get a profile', async () => {
    await assertSucceeds(getDoc(doc(as('dave'), 'users/alice')));
    await assertSucceeds(getDoc(doc(as('alice'), 'users/alice')));
  });
  it('signed-out visitors cannot', async () => {
    await assertFails(getDoc(doc(anon(), 'users/alice')));
  });
  it('nobody can list or search profiles directly', async () => {
    await assertFails(getDocs(collection(as('alice'), 'users')));
    await assertFails(getDocs(query(collection(as('alice'), 'users'), where('usernameLower', '==', 'bob'))));
    await assertFails(getDocs(query(collection(asAdmin(), 'users'), limit(1))));
  });
  it('the owner cannot write the profile directly (Functions only)', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'users/alice'), { displayName: 'Alice II' }));
    await assertFails(updateDoc(doc(db, 'users/alice'), { showStatsToFriends: true }));
    await assertFails(updateDoc(doc(db, 'users/alice'), { username: 'bob', usernameLower: 'bob' }));
    await assertFails(setDoc(doc(db, 'users/alice'), profile('alice')));
    await assertFails(deleteDoc(doc(db, 'users/alice')));
    await assertFails(setDoc(doc(as('zed'), 'users/zed'), profile('zed')));
  });
  it('others and admins cannot write a profile', async () => {
    await assertFails(updateDoc(doc(as('bob'), 'users/alice'), { bio: 'hacked' }));
    await assertFails(updateDoc(doc(asAdmin(), 'users/alice'), { bio: 'moderated' }));
    await assertFails(setDoc(doc(anon(), 'users/ghost'), profile('ghost')));
  });
});

describe('users/{uid}/private/settings', () => {
  const ref = (db: ReturnType<typeof as>, uid = 'alice') => doc(db, `users/${uid}/private/settings`);

  it('owner reads; nobody else does', async () => {
    await assertSucceeds(getDoc(ref(as('alice'))));
    await assertFails(getDoc(ref(as('bob'))));
    await assertFails(getDoc(ref(asAdmin())));
    await assertFails(getDoc(ref(anon())));
  });
  it('owner can change preferences, the way the app does (merge set of a patch)', async () => {
    const db = as('alice');
    await assertSucceeds(setDoc(ref(db), { translation: 'KJV' }, { merge: true }));
    await assertSucceeds(setDoc(ref(db), { notifications: { dailyReminder: false, reminderMinutes: 480 }, reader: { theme: 'dark' } }, { merge: true }));
    await assertSucceeds(
      updateDoc(ref(db), { timeZone: 'Europe/London', autoLog: 'always', minAutoLogSeconds: 120, defaultGroupIds: ['g1'], defaultShareFriends: true, shareDuration: false, shareTakeaway: true, countPrivateForGroups: false, aiUseHistory: true }),
    );
  });
  it('owner cannot touch the consent timestamps or add keys outside the allowed list', async () => {
    const db = as('alice');
    await assertFails(updateDoc(ref(db), { ageConfirmedAt: null }));
    await assertFails(updateDoc(ref(db), { termsAcceptedAt: now() }));
    await assertFails(updateDoc(ref(db), { ageConfirmedAt: deleteField() }));
    await assertFails(updateDoc(ref(db), { dailyLimit: 100000 }));
    await assertFails(updateDoc(ref(db), { admin: true, translation: 'KJV' }));
    await assertFails(setDoc(ref(db), settings({ suspended: false })));
  });
  it('rejects bad types and sizes', async () => {
    const db = as('alice');
    await assertFails(updateDoc(ref(db), { timeZone: 'x'.repeat(65) }));
    await assertFails(updateDoc(ref(db), { timeZone: 5 }));
    // Not the shape of a zone name: a path, spaces, or something that starts like an offset.
    for (const timeZone of ['', 'a b', 'Europe/Lon don', '+05:00', 'zones/../x.y', 'Ünicode/Zone']) await assertFails(updateDoc(ref(db), { timeZone }));
    for (const timeZone of ['UTC', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'America/Port-au-Prince']) await assertSucceeds(updateDoc(ref(db), { timeZone }));
    await assertFails(updateDoc(ref(db), { translation: 'x'.repeat(13) }));
    await assertFails(updateDoc(ref(db), { autoLog: 'sometimes' }));
    await assertFails(updateDoc(ref(db), { minAutoLogSeconds: -1 }));
    await assertFails(updateDoc(ref(db), { minAutoLogSeconds: 3601 }));
    await assertFails(updateDoc(ref(db), { minAutoLogSeconds: '60' }));
    await assertFails(updateDoc(ref(db), { defaultGroupIds: 'g1' }));
    await assertFails(updateDoc(ref(db), { defaultGroupIds: Array.from({ length: 21 }, (_, i) => `g${i}`) }));
    await assertFails(updateDoc(ref(db), { notifications: 'all' }));
    await assertFails(updateDoc(ref(db), { notifications: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, true])) }));
    await assertFails(updateDoc(ref(db), { reader: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`k${i}`, 1])) }));
    await assertFails(updateDoc(ref(db), { reader: null }));
    await assertFails(updateDoc(ref(db), { timeZone: deleteField() }));
  });
  it('rejects non-boolean privacy switches', async () => {
    const db = as('alice');
    for (const k of ['defaultShareFriends', 'shareDuration', 'shareTakeaway', 'countPrivateForGroups', 'aiUseHistory']) {
      await assertFails(updateDoc(ref(db), { [k]: 'yes' }));
      await assertFails(updateDoc(ref(db), { [k]: 1 }));
      await assertFails(updateDoc(ref(db), { [k]: null }));
    }
  });
  it('owner cannot create or delete settings; others cannot update', async () => {
    await assertFails(deleteDoc(ref(as('alice'))));
    await assertFails(setDoc(ref(as('zed'), 'zed'), settings()));
    await assertFails(setDoc(ref(as('zed'), 'zed'), { translation: 'KJV' }, { merge: true }));
    await assertFails(updateDoc(ref(as('bob')), { translation: 'KJV' }));
    await assertFails(updateDoc(ref(asAdmin()), { translation: 'KJV' }));
    await assertFails(updateDoc(ref(anon()), { translation: 'KJV' }));
  });
});

describe('users/{uid}/private/stats', () => {
  const ref = (db: ReturnType<typeof as>, uid = 'alice') => doc(db, `users/${uid}/private/stats`);
  it('owner reads own stats', async () => {
    await assertSucceeds(getDoc(ref(as('alice'))));
  });
  it('friends cannot read stats unless the owner shows progress to friends', async () => {
    await assertFails(getDoc(ref(as('bob'))));
    await seedOne('users/alice', profile('alice', { showStatsToFriends: true }));
    await assertSucceeds(getDoc(ref(as('bob'))));
    await assertSucceeds(getDoc(ref(as('ivan'))));
  });
  it('non-friends never read stats, even when shown to friends', async () => {
    await seedOne('users/alice', profile('alice', { showStatsToFriends: true }));
    await assertFails(getDoc(ref(as('dave'))));
    await assertFails(getDoc(ref(as('carol')))); // same group, not a friend
    await assertFails(getDoc(ref(asAdmin())));
    await assertFails(getDoc(ref(anon())));
  });
  it('a friend who is blocked either way cannot read stats', async () => {
    await seedOne('users/alice', profile('alice', { showStatsToFriends: true }));
    await assertFails(getDoc(ref(as('judy')))); // judy blocked alice; a stale friendship must not leak
  });
  it('nobody writes stats', async () => {
    await assertFails(updateDoc(ref(as('alice')), { currentStreak: 999 }));
    await assertFails(setDoc(ref(as('alice')), { currentStreak: 999 }));
    await assertFails(deleteDoc(ref(as('alice'))));
    await assertFails(updateDoc(ref(as('bob')), { currentStreak: 0 }));
  });
});

describe('users/{uid}/private/{coverage|memberIndex|standing|other}', () => {
  it('owner reads coverage and memberIndex', async () => {
    for (const d of ['coverage', 'memberIndex']) await assertSucceeds(getDoc(doc(as('alice'), `users/alice/private/${d}`)));
  });
  it('nobody else reads them', async () => {
    for (const d of ['coverage', 'memberIndex']) {
      await assertFails(getDoc(doc(as('bob'), `users/alice/private/${d}`)));
      await assertFails(getDoc(doc(asAdmin(), `users/alice/private/${d}`)));
      await assertFails(getDoc(doc(anon(), `users/alice/private/${d}`)));
    }
  });
  it('account standing is for Functions alone: nobody reads or writes it', async () => {
    for (const db of [as('alice'), as('bob'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'users/alice/private/standing')));
      await assertFails(setDoc(doc(db, 'users/alice/private/standing'), { suspended: false, suspendedFromPublishing: false }));
      await assertFails(updateDoc(doc(db, 'users/alice/private/standing'), { suspended: false }));
      await assertFails(deleteDoc(doc(db, 'users/alice/private/standing')));
    }
  });
  it('unknown private documents are closed, and the collection cannot be listed', async () => {
    await seedOne('users/alice/private/secret', { x: 1 });
    await assertFails(getDoc(doc(as('alice'), 'users/alice/private/secret')));
    await assertFails(getDocs(collection(as('alice'), 'users/alice/private')));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/private')));
  });
  it('the owner cannot grant themselves group membership or coverage', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'users/alice/private/memberIndex'), { groupIds: ['g1', 'g2'] }));
    await assertFails(updateDoc(doc(db, 'users/alice/private/memberIndex'), { churchIds: ['c1', 'c2'] }));
    await assertFails(updateDoc(doc(db, 'users/alice/private/coverage'), { bibleCompletions: ['2026-01-01'] }));
    await assertFails(deleteDoc(doc(db, 'users/alice/private/coverage')));
    await assertFails(setDoc(doc(db, 'users/alice/private/anything'), { x: 1 }));
  });
});

describe('Functions-written, owner-readable collections under users/{uid}', () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ['days', '2026-01-14', { date: '2026-01-15', seconds: 99999, sessions: 9, qualifying: true, chapters: {}, byType: {}, byHour: {} }],
    ['feed', 'p1', { postId: 'p9', authorUid: 'dave', createdAt: T0 }],
    ['prayerFeed', 'r1', { status: 'active', createdAt: T0, groupIds: [], churchIds: [], friends: false }],
    ['prayedLog', 'r1', { date: '2026-01-15' }],
    ['enrollments', 'e1', { planId: 'pl1', completedDays: [1, 2, 3], finishedAt: T0 }],
    ['aiUsage', '2026-01-14', { count: 0 }],
  ];
  for (const [col, id, data] of cases) {
    it(`${col}: owner can get and list`, async () => {
      await assertSucceeds(getDoc(doc(as('alice'), `users/alice/${col}/${id}`)));
      await assertSucceeds(getDocs(collection(as('alice'), `users/alice/${col}`)));
    });
    it(`${col}: nobody else can read`, async () => {
      await assertFails(getDoc(doc(as('bob'), `users/alice/${col}/${id}`)));
      await assertFails(getDocs(collection(as('bob'), `users/alice/${col}`)));
      await assertFails(getDoc(doc(asAdmin(), `users/alice/${col}/${id}`)));
      await assertFails(getDoc(doc(anon(), `users/alice/${col}/${id}`)));
    });
    it(`${col}: not even the owner can write`, async () => {
      const db = as('alice');
      await assertFails(setDoc(doc(db, `users/alice/${col}/${id}`), data));
      await assertFails(setDoc(doc(db, `users/alice/${col}/new`), data));
      await assertFails(updateDoc(doc(db, `users/alice/${col}/${id}`), data));
      await assertFails(deleteDoc(doc(db, `users/alice/${col}/${id}`)));
      await assertFails(setDoc(doc(as('bob'), `users/alice/${col}/new`), data));
    });
  }
  it('app queries work for the owner', async () => {
    const db = as('alice');
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/days'), where('date', '>=', '2025-01-01'), orderBy('date', 'asc'), limit(800))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/feed'), orderBy('createdAt', 'desc'), limit(20))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/prayerFeed'), orderBy('createdAt', 'desc'), limit(50))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/enrollments'), where('finishedAt', '==', null))));
  });
});

describe('users/{uid}/milestones', () => {
  const ref = (db: ReturnType<typeof as>) => doc(db, 'users/alice/milestones/m1');
  it('owner reads and can mark one as seen', async () => {
    const db = as('alice');
    await assertSucceeds(getDoc(ref(db)));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/milestones'), where('seen', '==', false), limit(5))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/milestones'), orderBy('earnedAt', 'desc'), limit(200))));
    await assertSucceeds(updateDoc(ref(db), { seen: true }));
  });
  it('owner cannot change anything else, un-see, create, or delete', async () => {
    const db = as('alice');
    await assertFails(updateDoc(ref(db), { seen: true, title: 'A thousand days' }));
    await assertFails(updateDoc(ref(db), { shared: true }));
    await assertFails(updateDoc(ref(db), { seen: 'yes' }));
    await assertSucceeds(updateDoc(ref(db), { seen: true }));
    await assertFails(updateDoc(ref(db), { seen: false }));
    await assertFails(setDoc(doc(db, 'users/alice/milestones/fake'), { key: 'bible_complete', title: 'Whole Bible', detail: '', emoji: '🏆', earnedAt: now(), shared: false, seen: false }));
    await assertFails(deleteDoc(ref(db)));
  });
  it('others cannot read or mark', async () => {
    await assertFails(getDoc(ref(as('bob'))));
    await assertFails(updateDoc(ref(as('bob')), { seen: true }));
    await assertFails(getDoc(ref(asAdmin())));
    await assertFails(getDoc(ref(anon())));
  });
});

describe('users/{uid}/notifications', () => {
  const ref = (db: ReturnType<typeof as>) => doc(db, 'users/alice/notifications/n1');
  it('owner reads, marks read (single and batched), and deletes', async () => {
    const db = as('alice');
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/notifications'), orderBy('createdAt', 'desc'), limit(100))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/notifications'), where('read', '==', false), limit(20))));
    await assertSucceeds(updateDoc(ref(db), { read: true }));
    const batch = writeBatch(db);
    batch.update(ref(db), { read: true });
    await assertSucceeds(batch.commit());
    await assertSucceeds(deleteDoc(ref(db)));
  });
  it('owner cannot create notifications, rewrite them, or mark unread', async () => {
    const db = as('alice');
    await assertFails(setDoc(doc(db, 'users/alice/notifications/n2'), { type: 'x', title: 'Fake', body: '', link: '/', read: false, createdAt: now() }));
    await assertFails(updateDoc(ref(db), { read: true, link: 'https://evil.example' }));
    await assertFails(updateDoc(ref(db), { title: 'Changed' }));
    await assertSucceeds(updateDoc(ref(db), { read: true }));
    await assertFails(updateDoc(ref(db), { read: false }));
  });
  it('nobody can send someone else a notification or read theirs', async () => {
    await assertFails(setDoc(doc(as('bob'), 'users/alice/notifications/spam'), { type: 'x', title: 'Click me', body: '', link: 'https://evil.example', read: false, createdAt: now() }));
    await assertFails(getDoc(ref(as('bob'))));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/notifications')));
    await assertFails(updateDoc(ref(as('bob')), { read: true }));
    await assertFails(deleteDoc(ref(as('bob'))));
    await assertFails(getDoc(ref(asAdmin())));
    await assertFails(getDoc(ref(anon())));
  });
});

describe('users/{uid}/devices', () => {
  const dev = () => ({ token: 'fcm-token', platform: 'Mozilla/5.0', updatedAt: now() });
  it('owner registers, refreshes, reads, and removes a device', async () => {
    const db = as('alice');
    await assertSucceeds(setDoc(doc(db, 'users/alice/devices/d2'), dev()));
    await assertSucceeds(setDoc(doc(db, 'users/alice/devices/d1'), dev()));
    await assertSucceeds(getDoc(doc(db, 'users/alice/devices/d1')));
    await assertSucceeds(deleteDoc(doc(db, 'users/alice/devices/d1')));
  });
  it('rejects bad shapes', async () => {
    const db = as('alice');
    const ref = doc(db, 'users/alice/devices/d3');
    await assertFails(setDoc(ref, { ...dev(), token: '' }));
    await assertFails(setDoc(ref, { ...dev(), token: 'x'.repeat(4097) }));
    await assertFails(setDoc(ref, { ...dev(), token: 123 }));
    await assertFails(setDoc(ref, { ...dev(), platform: 'x'.repeat(201) }));
    await assertFails(setDoc(ref, { ...dev(), updatedAt: T0 }));
    await assertFails(setDoc(ref, { ...dev(), uid: 'bob' }));
    await assertFails(setDoc(ref, { token: 'fcm-token', updatedAt: now() }));
  });
  it("nobody can register a device on someone else's account (push hijack) or read their tokens", async () => {
    await assertFails(setDoc(doc(as('bob'), 'users/alice/devices/evil'), dev()));
    await assertFails(setDoc(doc(as('bob'), 'users/alice/devices/d1'), dev()));
    await assertFails(getDoc(doc(as('bob'), 'users/alice/devices/d1')));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/devices')));
    await assertFails(deleteDoc(doc(as('bob'), 'users/alice/devices/d1')));
    await assertFails(getDoc(doc(asAdmin(), 'users/alice/devices/d1')));
    await assertFails(setDoc(doc(anon(), 'users/alice/devices/evil'), dev()));
  });
});

describe('users/{uid}/annotations', () => {
  const note = (over: Record<string, unknown> = {}) => ({ type: 'note', ref: 'ROM.8.1-ROM.8.4', ord: 45008001, color: null, text: 'No condemnation', createdAt: now(), updatedAt: now(), ...over });
  it('owner creates highlights, bookmarks, and notes, edits, lists, and deletes', async () => {
    const db = as('alice');
    const col = collection(db, 'users/alice/annotations');
    await assertSucceeds(addDoc(col, note()));
    await assertSucceeds(setDoc(doc(col, 'h_JHN.3.16'), note({ type: 'highlight', ref: 'JHN.3.16', color: 'yellow', text: '' })));
    await assertSucceeds(setDoc(doc(col, 'b_JHN.3.16'), note({ type: 'bookmark', ref: 'JHN.3.16', text: 'John 3:16' })));
    await assertSucceeds(updateDoc(doc(col, 'a1'), { text: 'Loved more', updatedAt: now() }));
    await assertSucceeds(getDocs(query(col, where('ord', '>=', 43003001), where('ord', '<=', 43003036))));
    await assertSucceeds(getDocs(query(col, orderBy('ord'))));
    await assertSucceeds(deleteDoc(doc(col, 'a1')));
  });
  it('rejects bad shapes and forged timestamps', async () => {
    const db = as('alice');
    const ref = doc(db, 'users/alice/annotations/x');
    await assertFails(setDoc(ref, note({ type: 'underline' })));
    await assertFails(setDoc(ref, note({ ref: '' })));
    await assertFails(setDoc(ref, note({ ref: 'x'.repeat(41) })));
    await assertFails(setDoc(ref, note({ ord: '1' })));
    await assertFails(setDoc(ref, note({ color: 'black' })));
    await assertFails(setDoc(ref, note({ text: 'x'.repeat(10001) })));
    await assertFails(setDoc(ref, note({ createdAt: T0 })));
    await assertFails(setDoc(ref, note({ updatedAt: T0 })));
    await assertFails(setDoc(ref, note({ shared: true })));
    await assertFails(updateDoc(doc(db, 'users/alice/annotations/a1'), { text: 'x', updatedAt: now(), createdAt: now() }));
    await assertFails(updateDoc(doc(db, 'users/alice/annotations/a1'), { text: 'x' })); // updatedAt must move
  });
  it('others cannot read or write', async () => {
    await assertFails(getDoc(doc(as('bob'), 'users/alice/annotations/a1')));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/annotations')));
    await assertFails(setDoc(doc(as('bob'), 'users/alice/annotations/x'), note()));
    await assertFails(updateDoc(doc(as('bob'), 'users/alice/annotations/a1'), { text: 'x', updatedAt: now() }));
    await assertFails(deleteDoc(doc(as('bob'), 'users/alice/annotations/a1')));
    await assertFails(getDoc(doc(asAdmin(), 'users/alice/annotations/a1')));
    await assertFails(getDoc(doc(anon(), 'users/alice/annotations/a1')));
  });
});

describe('users/{uid}/prayerList', () => {
  const item = (over: Record<string, unknown> = {}) => ({ text: 'For the neighbours', requestId: null, remind: 'none', done: false, createdAt: now(), ...over });
  it('owner adds, edits, ticks, lists, and deletes', async () => {
    const db = as('alice');
    const col = collection(db, 'users/alice/prayerList');
    await assertSucceeds(addDoc(col, item()));
    await assertSucceeds(addDoc(col, item({ requestId: 'r1' })));
    await assertSucceeds(updateDoc(doc(col, 'l1'), { text: 'For mom and dad', remind: 'weekly' }));
    await assertSucceeds(updateDoc(doc(col, 'l1'), { done: true }));
    await assertSucceeds(getDocs(query(col, orderBy('createdAt', 'desc'), limit(200))));
    await assertSucceeds(getDocs(query(col, where('requestId', '==', 'r1'), limit(1))));
    await assertSucceeds(deleteDoc(doc(col, 'l1')));
  });
  it('rejects bad shapes', async () => {
    const db = as('alice');
    const ref = doc(db, 'users/alice/prayerList/x');
    await assertFails(setDoc(ref, item({ text: '' })));
    await assertFails(setDoc(ref, item({ text: 'x'.repeat(2001) })));
    await assertFails(setDoc(ref, item({ requestId: 'x'.repeat(129) })));
    await assertFails(setDoc(ref, item({ remind: 'hourly' })));
    await assertFails(setDoc(ref, item({ done: 'no' })));
    await assertFails(setDoc(ref, item({ createdAt: T0 })));
    await assertFails(setDoc(ref, item({ extra: 1 })));
    await assertFails(updateDoc(doc(db, 'users/alice/prayerList/l1'), { createdAt: now() }));
  });
  it('others cannot read or write', async () => {
    await assertFails(getDoc(doc(as('bob'), 'users/alice/prayerList/l1')));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/prayerList')));
    await assertFails(setDoc(doc(as('bob'), 'users/alice/prayerList/x'), item()));
    await assertFails(updateDoc(doc(as('bob'), 'users/alice/prayerList/l1'), { done: true }));
    await assertFails(deleteDoc(doc(as('bob'), 'users/alice/prayerList/l1')));
    await assertFails(getDoc(doc(asAdmin(), 'users/alice/prayerList/l1')));
    await assertFails(getDoc(doc(anon(), 'users/alice/prayerList/l1')));
  });
});

describe('users/{uid}/aiThreads and messages', () => {
  it('owner reads and deletes threads and messages', async () => {
    const db = as('alice');
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/aiThreads'), orderBy('updatedAt', 'desc'), limit(50))));
    await assertSucceeds(getDocs(query(collection(db, 'users/alice/aiThreads/t1/messages'), orderBy('createdAt', 'asc'))));
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users/alice/aiThreads/t1/messages/m1'));
    await assertSucceeds(batch.commit());
    await assertSucceeds(deleteDoc(doc(db, 'users/alice/aiThreads/t1')));
  });
  it('owner cannot write threads or messages (no forged assistant answers)', async () => {
    const db = as('alice');
    await assertFails(setDoc(doc(db, 'users/alice/aiThreads/t2'), { title: 'x', updatedAt: now() }));
    await assertFails(updateDoc(doc(db, 'users/alice/aiThreads/t1'), { title: 'x' }));
    await assertFails(setDoc(doc(db, 'users/alice/aiThreads/t1/messages/m2'), { role: 'assistant', text: 'x', createdAt: now() }));
    await assertFails(updateDoc(doc(db, 'users/alice/aiThreads/t1/messages/m1'), { text: 'x' }));
  });
  it('private conversations are closed to everyone else, admins included', async () => {
    for (const db of [as('bob'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'users/alice/aiThreads/t1')));
      await assertFails(getDocs(collection(db, 'users/alice/aiThreads')));
      await assertFails(getDoc(doc(db, 'users/alice/aiThreads/t1/messages/m1')));
      await assertFails(getDocs(collection(db, 'users/alice/aiThreads/t1/messages')));
      await assertFails(deleteDoc(doc(db, 'users/alice/aiThreads/t1')));
      await assertFails(deleteDoc(doc(db, 'users/alice/aiThreads/t1/messages/m1')));
    }
  });
});

describe('default deny under users/{uid}', () => {
  it('an unknown subcollection is closed', async () => {
    await seedOne('users/alice/secrets/s1', { x: 1 });
    await assertFails(getDoc(doc(as('alice'), 'users/alice/secrets/s1')));
    await assertFails(setDoc(doc(as('alice'), 'users/alice/secrets/s2'), { x: 1 }));
  });
});
