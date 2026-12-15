import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { Timestamp, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, now, resetWorld, session, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'sessions/s1': session('alice', { createdAt: T0, updatedAt: T0, groupIds: ['g1'], friends: true }),
    'sessions/s1/private/note': { uid: 'alice', text: 'A private thought', updatedAt: T0 },
    'sessions/s2': session('alice', { createdAt: T0, updatedAt: T0 }), // no note
    'sessions/sb': session('bob', { createdAt: T0, updatedAt: T0 }),
    'sessions/sb/private/note': { uid: 'bob', text: "Bob's private thought", updatedAt: T0 },
  }),
);

const note = (uid: string, over: Record<string, unknown> = {}) => ({ uid, text: 'Note to self', updatedAt: now(), ...over });
/** What the app sends on edit: every field except createdAt. */
const edit = (uid: string, over: Record<string, unknown> = {}) => {
  const { createdAt: _drop, ...rest } = session(uid, over);
  return rest;
};

describe('sessions/{id} reads', () => {
  it('owner gets a session and lists history the way the app does', async () => {
    const db = as('alice');
    await assertSucceeds(getDoc(doc(db, 'sessions/s1')));
    await assertSucceeds(getDocs(query(collection(db, 'sessions'), where('uid', '==', 'alice'), orderBy('localDate', 'desc'), orderBy('createdAt', 'desc'), limit(30))));
  });
  it('nobody else can get a session: not a friend, group mate, admin, or visitor', async () => {
    // s1 was shared with g1 and friends, but the session itself stays owner-only; others see the post projection.
    for (const db of [as('bob'), as('gina'), as('ivan'), as('dave'), asAdmin(), anon()]) await assertFails(getDoc(doc(db, 'sessions/s1')));
  });
  it('lists must be limited to my own sessions', async () => {
    await assertFails(getDocs(collection(as('alice'), 'sessions')));
    await assertFails(getDocs(query(collection(as('bob'), 'sessions'), where('uid', '==', 'alice'))));
    await assertFails(getDocs(query(collection(as('bob'), 'sessions'), where('groupIds', 'array-contains', 'g1'))));
    await assertFails(getDocs(query(collection(asAdmin(), 'sessions'), limit(5))));
    await assertFails(getDocs(query(collection(anon(), 'sessions'), where('uid', '==', 'alice'))));
  });
});

describe('sessions/{id} create', () => {
  it('owner creates a session, alone or with its note in one batch', async () => {
    const db = as('alice');
    await assertSucceeds(setDoc(doc(db, 'sessions/n1'), session('alice')));
    await assertSucceeds(setDoc(doc(db, 'sessions/n2'), session('alice', { startedAt: Timestamp.fromMillis(Date.now() - 600000), endedAt: Timestamp.now(), durationSec: null, groupIds: ['g1'], friends: true, planRef: { planId: 'pl1', enrollmentId: 'e1', day: 2 } })));
    const batch = writeBatch(db);
    batch.set(doc(db, 'sessions/n3'), session('alice'));
    batch.set(doc(db, 'sessions/n3/private/note'), note('alice'));
    await assertSucceeds(batch.commit());
  });
  it('rejects a forged owner', async () => {
    await assertFails(setDoc(doc(as('bob'), 'sessions/f1'), session('alice')));
    await assertFails(setDoc(doc(as('bob'), 'sessions/f1'), session('system')));
    await assertFails(setDoc(doc(anon(), 'sessions/f1'), session('alice')));
    const { uid: _drop, ...noUid } = session('bob');
    await assertFails(setDoc(doc(as('bob'), 'sessions/f1'), noUid));
  });
  it('rejects forged timestamps', async () => {
    const db = as('alice');
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { createdAt: T0 })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { updatedAt: T0 })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { createdAt: Timestamp.fromMillis(Date.now() + 86400000) })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { startedAt: 'yesterday' })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { endedAt: 12345 })));
  });
  it('rejects bad types and values', async () => {
    const db = as('alice');
    const bad: Record<string, unknown>[] = [
      { type: 'nap' },
      { source: 'telepathy' },
      { passages: 'JHN.3' },
      { chapters: null },
      { durationSec: -1 },
      { durationSec: 28801 },
      { durationSec: 12.5 },
      { durationSec: '600' },
      { localDate: '15/01/2026' },
      { localDate: '2026-1-5' },
      { localDate: 20260115 },
      { title: 5 },
      { takeaway: null },
      { groupIds: 'g1' },
      { friends: 'yes' },
      { share: true },
      { share: { duration: true, passages: true, takeaway: false, note: true } },
      { auto: 1 },
      { planRef: 'pl1' },
      { planRef: { planId: 'pl1', enrollmentId: 'e1', day: 1, xp: 500 } },
      // A plan reference is an enrollment id and a whole day number in range; nothing else gets as far as Functions.
      { planRef: { planId: 'pl1', enrollmentId: 'e1', day: 1.5 } },
      { planRef: { planId: 'pl1', enrollmentId: 'e1', day: '1' } },
      { planRef: { planId: 'pl1', enrollmentId: 'e1', day: 0 } },
      { planRef: { planId: 'pl1', enrollmentId: 'e1', day: 401 } },
      { planRef: { planId: 'pl1', enrollmentId: 'e1' } },
      { planRef: { planId: 'pl1', day: 1 } },
      { planRef: { planId: 'pl1', enrollmentId: 'a/b', day: 1 } },
      { planRef: { planId: 'pl1', enrollmentId: 7, day: 1 } },
      { planRef: { planId: 'x'.repeat(129), enrollmentId: 'e1', day: 1 } },
    ];
    for (const over of bad) await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', over)));
  });
  it('rejects oversize fields', async () => {
    const db = as('alice');
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { passages: Array.from({ length: 31 }, () => 'JHN.3') })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { chapters: Array.from({ length: 1201 }, (_, i) => `X.${i}`) })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { title: 'x'.repeat(121) })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { takeaway: 'x'.repeat(501) })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { groupIds: Array.from({ length: 21 }, (_, i) => `g${i}`) })));
    await assertSucceeds(setDoc(doc(db, 'sessions/ok'), session('alice', { title: 'x'.repeat(120), takeaway: 'x'.repeat(500), durationSec: 28800 })));
  });
  it('rejects extra fields and missing required ones', async () => {
    const db = as('alice');
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { xp: 9999 })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { note: 'inline private note' })));
    await assertFails(setDoc(doc(db, 'sessions/f1'), session('alice', { churchIds: ['c1'] })));
    for (const k of ['type', 'source', 'passages', 'chapters', 'localDate', 'title', 'takeaway', 'groupIds', 'friends', 'share', 'auto', 'createdAt', 'updatedAt']) {
      const d: Record<string, unknown> = session('alice');
      delete d[k];
      await assertFails(setDoc(doc(db, 'sessions/f1'), d));
    }
  });
});

describe('sessions/{id} update and delete', () => {
  it('owner edits a session (createdAt untouched), with or without a note', async () => {
    const db = as('alice');
    await assertSucceeds(updateDoc(doc(db, 'sessions/s1'), edit('alice', { title: 'Morning reading', takeaway: 'Light came' })));
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions/s1'), edit('alice', { title: 'Again' }));
    batch.set(doc(db, 'sessions/s1/private/note'), note('alice'));
    await assertSucceeds(batch.commit());
  });
  it('owner edits a session that never had a note: the batch clears the (missing) note and still commits', async () => {
    // saveSession() always adds batch.delete(noteRef) on edit when the note field is empty.
    const db = as('alice');
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions/s2'), edit('alice', { title: 'Edited' }));
    batch.delete(doc(db, 'sessions/s2/private/note'));
    await assertSucceeds(batch.commit());
  });
  it('owner cannot give the session away, backdate createdAt, or skip validation on update', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'sessions/s1'), edit('bob')));
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { uid: 'bob', updatedAt: now() }));
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { ...edit('alice'), createdAt: now() }));
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { createdAt: deleteField(), updatedAt: now() }));
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { title: 'No timestamp' })); // updatedAt must be server time
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { durationSec: 999999, updatedAt: now() }));
    await assertFails(updateDoc(doc(db, 'sessions/s1'), { xp: 100, updatedAt: now() }));
  });
  it("nobody else can edit, take over, or delete someone's session", async () => {
    await assertFails(updateDoc(doc(as('bob'), 'sessions/s1'), edit('alice', { title: 'Vandalised' })));
    await assertFails(updateDoc(doc(as('bob'), 'sessions/s1'), edit('bob')));
    await assertFails(setDoc(doc(as('bob'), 'sessions/s1'), session('bob')));
    await assertFails(deleteDoc(doc(as('bob'), 'sessions/s1')));
    await assertFails(deleteDoc(doc(asAdmin(), 'sessions/s1')));
    await assertFails(deleteDoc(doc(anon(), 'sessions/s1')));
  });
  it('owner deletes a session and its note', async () => {
    const db = as('alice');
    await assertSucceeds(deleteDoc(doc(db, 'sessions/s1/private/note')));
    await assertSucceeds(deleteDoc(doc(db, 'sessions/s1')));
  });
});

describe('sessions/{id}/private/note', () => {
  it('owner reads, writes, and deletes the note', async () => {
    const db = as('alice');
    await assertSucceeds(getDoc(doc(db, 'sessions/s1/private/note')));
    await assertSucceeds(setDoc(doc(db, 'sessions/s1/private/note'), note('alice', { text: 'Changed my mind' })));
    await assertSucceeds(setDoc(doc(db, 'sessions/s2/private/note'), note('alice')));
    await assertSucceeds(deleteDoc(doc(db, 'sessions/s1/private/note')));
  });
  it('owner can ask for the note of a session that has none', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'sessions/s2/private/note')));
    await assertSucceeds(deleteDoc(doc(as('alice'), 'sessions/s2/private/note')));
  });
  it('the private note is never readable by anyone else', async () => {
    for (const db of [as('bob'), as('gina'), as('ivan'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'sessions/s1/private/note')));
      await assertFails(getDocs(collection(db, 'sessions/s1/private')));
      await assertFails(getDoc(doc(db, 'sessions/s2/private/note'))); // not even "there is none"
    }
  });
  it('rejects bad shapes', async () => {
    const db = as('alice');
    const ref = doc(db, 'sessions/s1/private/note');
    await assertFails(setDoc(ref, note('alice', { text: 'x'.repeat(10001) })));
    await assertFails(setDoc(ref, note('alice', { text: 5 })));
    await assertFails(setDoc(ref, note('alice', { updatedAt: T0 })));
    await assertFails(setDoc(ref, note('alice', { shared: true })));
    await assertFails(setDoc(ref, note('bob')));
  });
  it("nobody can plant, overwrite, or delete a note on someone else's session", async () => {
    const db = as('bob');
    await assertFails(setDoc(doc(db, 'sessions/s1/private/note'), note('bob')));
    await assertFails(setDoc(doc(db, 'sessions/s1/private/note'), note('alice')));
    await assertFails(setDoc(doc(db, 'sessions/s2/private/note'), note('bob')));
    await assertFails(deleteDoc(doc(db, 'sessions/s1/private/note')));
    await assertFails(deleteDoc(doc(db, 'sessions/s2/private/note')));
    await assertFails(deleteDoc(doc(asAdmin(), 'sessions/s1/private/note')));
  });
  it('a note needs a session of mine', async () => {
    await assertFails(setDoc(doc(as('alice'), 'sessions/ghost/private/note'), note('alice')));
    await assertFails(getDoc(doc(as('alice'), 'sessions/ghost/private/note')));
  });
  it('only private/note exists under a session', async () => {
    await assertFails(setDoc(doc(as('alice'), 'sessions/s1/private/other'), note('alice')));
    await assertFails(setDoc(doc(as('alice'), 'sessions/s1/extras/x'), { a: 1 }));
  });
});
