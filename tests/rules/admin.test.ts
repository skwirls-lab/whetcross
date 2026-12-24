import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, now, resetWorld, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'reports/rep1': { reporter: 'bob', targetType: 'post', targetPath: 'posts/p1', targetOwner: 'alice', groupId: 'g1', churchId: null, reason: 'Unkind', status: 'open', createdAt: T0 },
    'feedback/f1': { uid: 'alice', name: 'Alice', text: 'Words', replyTo: null, status: 'open', createdAt: T0 },
    'brokenScreens/b1': { screen: '/', message: 'x', count: 1, status: 'open', lastAt: T0 },
    'adminQueue/q1': { kind: 'report', title: 'Report', detail: '', path: 'posts/p1', planId: null, status: 'open', createdAt: T0 },
    'adminData/metrics': { latest: { day: '2026-01-14', users: 10 } },
    'adminData/metrics/days/2026-01-14': { day: '2026-01-14', users: 10 },
    'adminData/admins': { uids: ['root'] },
    'adminData/counters': { users: 10 },
    'config/ai': { enabled: true, monthlyBudgetUsd: 50, spentUsd: 1, month: '2026-01' },
    'config/translations': { remote: [] },
    'config/builtinPlans': { usedBy: {} },
    'reminders/alice': { nextAt: T0, token: 'x' },
    'rateLimits/alice_prayFor_1': { count: 3 },
    'friendAsks/alice_bob': { from: 'alice', to: 'bob', rangAt: T0 },
    'deletions/alice': { attempts: 0 },
    'nudges/g1_alice_bob': { from: 'alice', to: 'bob', groupId: 'g1', createdAt: T0 },
    'secrets/s1': { key: 'value' },
  }),
);

const users = () => [as('alice'), as('bob'), as('frank')];

describe('reports', () => {
  it('site admins read reports', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'reports/rep1')));
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'reports'), where('status', '==', 'open'))));
  });
  it('nobody else reads them: not the reporter, not the reported, not visitors', async () => {
    for (const db of [...users(), anon()]) {
      await assertFails(getDoc(doc(db, 'reports/rep1')));
      await assertFails(getDocs(collection(db, 'reports')));
    }
    await assertFails(getDocs(query(collection(as('bob'), 'reports'), where('reporter', '==', 'bob'))));
    await assertFails(getDocs(query(collection(as('alice'), 'reports'), where('targetOwner', '==', 'alice')))); // who reported me?
  });
  it('reports are filed and resolved only through Functions', async () => {
    const r = { reporter: 'bob', targetType: 'post', targetPath: 'posts/p1', targetOwner: 'alice', groupId: null, churchId: null, reason: 'Spam', status: 'open', createdAt: now() };
    await assertFails(setDoc(doc(as('bob'), 'reports/new'), r));
    await assertFails(setDoc(doc(as('bob'), 'reports/new'), { ...r, reporter: 'gina' }));
    await assertFails(updateDoc(doc(as('alice'), 'reports/rep1'), { status: 'resolved' }));
    await assertFails(deleteDoc(doc(as('alice'), 'reports/rep1')));
    await assertFails(updateDoc(doc(asAdmin(), 'reports/rep1'), { status: 'resolved' }));
    await assertFails(setDoc(doc(anon(), 'reports/new'), r));
  });
});

describe('adminQueue', () => {
  it('site admins read the queue the way the admin page does', async () => {
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'adminQueue'), where('status', '==', 'open'), limit(300))));
    await assertSucceeds(getDoc(doc(asAdmin(), 'adminQueue/q1')));
  });
  it('nobody else reads it', async () => {
    for (const db of [...users(), anon()]) {
      await assertFails(getDoc(doc(db, 'adminQueue/q1')));
      await assertFails(getDocs(query(collection(db, 'adminQueue'), where('status', '==', 'open'), limit(300))));
    }
  });
  it('nobody writes it, admins included', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      await assertFails(setDoc(doc(db, 'adminQueue/q2'), { kind: 'alert', title: 'x', detail: '', path: null, planId: null, status: 'open', createdAt: now() }));
      await assertFails(updateDoc(doc(db, 'adminQueue/q1'), { status: 'done' }));
      await assertFails(deleteDoc(doc(db, 'adminQueue/q1')));
    }
  });
});

describe('feedback and brokenScreens', () => {
  it('site admins read what is open; nobody else does, not even the person who wrote it', async () => {
    for (const [col, id] of [['feedback', 'f1'], ['brokenScreens', 'b1']] as const) {
      await assertSucceeds(getDocs(query(collection(asAdmin(), col), where('status', '==', 'open'), limit(200))));
      for (const db of [...users(), anon()]) {
        await assertFails(getDoc(doc(db, `${col}/${id}`)));
        await assertFails(getDocs(query(collection(db, col), where('uid', '==', 'alice'))));
      }
      for (const db of [as('alice'), asAdmin(), anon()]) {
        await assertFails(setDoc(doc(db, `${col}/new`), { status: 'open' }));
        await assertFails(updateDoc(doc(db, `${col}/${id}`), { status: 'done' }));
        await assertFails(deleteDoc(doc(db, `${col}/${id}`)));
      }
    }
  });
});

describe('adminData (any depth)', () => {
  it('site admins read metrics and nested days', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'adminData/metrics')));
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'adminData/metrics/days'), orderBy('day', 'desc'), limit(30))));
    await assertSucceeds(getDoc(doc(asAdmin(), 'adminData/admins')));
  });
  it('nobody else reads any of it', async () => {
    for (const db of [...users(), anon()]) {
      await assertFails(getDoc(doc(db, 'adminData/metrics')));
      await assertFails(getDoc(doc(db, 'adminData/admins')));
      await assertFails(getDoc(doc(db, 'adminData/counters')));
      await assertFails(getDocs(collection(db, 'adminData')));
      await assertFails(getDocs(collection(db, 'adminData/metrics/days')));
      await assertFails(getDoc(doc(db, 'adminData/metrics/days/2026-01-14')));
    }
  });
  it('nobody can add themselves to the admin list or edit counters', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      await assertFails(setDoc(doc(db, 'adminData/admins'), { uids: ['alice'] }));
      await assertFails(updateDoc(doc(db, 'adminData/counters'), { users: 0 }));
      await assertFails(setDoc(doc(db, 'adminData/metrics/days/2026-01-15'), { day: '2026-01-15', users: 1 }));
      await assertFails(deleteDoc(doc(db, 'adminData/metrics')));
    }
  });
  it('a self-declared admin claim in the wrong shape gets nothing', async () => {
    await assertFails(getDoc(doc(as('mallory', { admin: 'true' }), 'adminData/metrics')));
    await assertFails(getDoc(doc(as('mallory', { isAdmin: true }), 'adminData/metrics')));
    await assertFails(getDoc(doc(as('mallory', { admin: false }), 'adminData/metrics')));
    await assertFails(getDoc(doc(as('admin'), 'adminData/metrics'))); // a uid is not a claim
  });
});

describe('config', () => {
  it('signed-in people read config documents', async () => {
    for (const d of ['ai', 'translations', 'builtinPlans']) await assertSucceeds(getDoc(doc(as('alice'), `config/${d}`)));
    await assertSucceeds(getDoc(doc(asAdmin(), 'config/ai')));
  });
  it('visitors cannot', async () => {
    await assertFails(getDoc(doc(anon(), 'config/ai')));
    await assertFails(getDocs(collection(anon(), 'config')));
  });
  it('nobody writes config directly, admins included (no raising the AI budget from a browser)', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      await assertFails(updateDoc(doc(db, 'config/ai'), { monthlyBudgetUsd: 100000, spentUsd: 0 }));
      await assertFails(setDoc(doc(db, 'config/ai'), { enabled: true }));
      await assertFails(setDoc(doc(db, 'config/new'), { x: 1 }));
      await assertFails(deleteDoc(doc(db, 'config/translations')));
    }
  });
});

describe('reminders, rateLimits, nudges, friendAsks, deletions: Functions-only internals', () => {
  const paths = ['reminders/alice', 'rateLimits/alice_prayFor_1', 'nudges/g1_alice_bob', 'friendAsks/alice_bob', 'deletions/alice'];
  it('nobody reads them, not even the person they are about or a site admin', async () => {
    for (const db of [as('alice'), as('bob'), asAdmin(), anon()]) {
      for (const p of paths) {
        await assertFails(getDoc(doc(db, p)));
        await assertFails(getDocs(collection(db, p.split('/')[0]!)));
      }
    }
    await assertFails(getDocs(query(collection(as('bob'), 'nudges'), where('to', '==', 'bob'))));
  });
  it('nobody writes them (no resetting your own rate limit)', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      for (const p of paths) {
        await assertFails(setDoc(doc(db, p), { count: 0 }));
        await assertFails(deleteDoc(doc(db, p)));
      }
      await assertFails(setDoc(doc(db, 'rateLimits/new'), { count: 0 }));
      await assertFails(setDoc(doc(db, 'nudges/new'), { from: 'alice', to: 'bob', groupId: 'g1', createdAt: now() }));
      await assertFails(setDoc(doc(db, 'reminders/bob'), { nextAt: now() }));
    }
  });
});

describe('default deny', () => {
  it('a collection with no rule is closed to everyone', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'secrets/s1')));
      await assertFails(getDocs(collection(db, 'secrets')));
      await assertFails(setDoc(doc(db, 'secrets/s2'), { a: 1 }));
      await assertFails(setDoc(doc(db, 'anything/at/all/here'), { a: 1 }));
    }
  });
  it('collection-group queries are closed, so subcollections cannot be swept across parents', async () => {
    for (const db of [as('alice'), asAdmin()]) {
      await assertFails(getDocs(collectionGroup(db, 'members')));
      await assertFails(getDocs(collectionGroup(db, 'private')));
      await assertFails(getDocs(collectionGroup(db, 'internal')));
      await assertFails(getDocs(collectionGroup(db, 'comments')));
      await assertFails(getDocs(collectionGroup(db, 'devices')));
      await assertFails(getDocs(query(collectionGroup(db, 'members'), where('role', '==', 'owner'))));
    }
  });
});
