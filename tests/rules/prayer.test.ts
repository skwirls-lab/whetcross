import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, comment, expectAll, now, oldComment, prayer, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);

/** id -> [card, real author] */
const REQUESTS: Record<string, [Record<string, unknown>, string]> = {
  rg: [prayer('alice', { groupIds: ['g1'] }), 'alice'], // named, to a group
  ra: [prayer(null, { groupIds: ['g1'] }), 'bob'], // anonymous, to a group; really bob's
  rf: [prayer('alice', { friends: true }), 'alice'],
  rc: [prayer('alice', { churchIds: ['c1'] }), 'alice'],
  rp: [prayer('alice', {}, { status: 'archived' }), 'alice'], // no audience left
  rd: [prayer('dave', { groupIds: ['g2'] }), 'dave'],
  rx: [prayer(null, { groupIds: ['g1'] }), 'dave'], // anonymous; its author has since left g1
};
const IDS = Object.keys(REQUESTS);

beforeEach(() => {
  const docs: Record<string, Record<string, unknown>> = {};
  for (const [id, [card, author]] of Object.entries(REQUESTS)) {
    docs[`prayerRequests/${id}`] = card;
    docs[`prayerRequests/${id}/private/author`] = { uid: author };
    docs[`prayerRequests/${id}/private/p_gina`] = { date: '2026-01-15', at: T0 }; // the once-a-day check for one person
    docs[`prayerRequests/${id}/prayed/h1`] = { uid: 'gina', name: 'gina', photoURL: null, date: '2026-01-15', createdAt: T0 };
    docs[`prayerRequests/${id}/prayed/h2`] = { uid: null, name: null, photoURL: null, date: '2026-01-15', createdAt: T0 };
    docs[`prayerRequests/${id}/comments/c_gina`] = oldComment('gina');
  }
  return resetWorld(docs);
});

const everyone = ['alice', 'bob', 'carol', 'gina', 'ivan', 'judy', 'dave', 'erin', 'frank'];
const audience: Record<string, string[]> = {
  rg: ['alice', 'bob', 'gina'], // carol is blocked by alice
  ra: ['alice', 'bob', 'carol', 'gina'], // an anonymous card reveals nothing about blocks
  rf: ['alice', 'bob', 'ivan'], // judy blocked alice
  rc: ['alice', 'erin', 'frank'],
  rp: ['alice'],
  rd: ['dave'],
  rx: ['alice', 'bob', 'carol', 'gina', 'dave'], // dave only because he is the real author
};

describe('prayerRequests/{id} get', () => {
  for (const id of IDS) {
    it(`${id}: visible to ${audience[id]!.join(', ')} only`, async () => {
      for (const u of everyone) {
        const req = getDoc(doc(as(u), `prayerRequests/${id}`));
        await (audience[id]!.includes(u) ? assertSucceeds(req) : assertFails(req));
      }
      await assertFails(getDoc(doc(anon(), `prayerRequests/${id}`)));
    });
  }
  it('site admins can get any request (moderation)', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'prayerRequests/rp')));
    await assertSucceeds(getDoc(doc(asAdmin(), 'prayerRequests/ra')));
  });
  it('the card of an anonymous request names nobody', async () => {
    const snap = await getDoc(doc(as('gina'), 'prayerRequests/ra'));
    if (snap.data()?.authorUid !== null) throw new Error('anonymous card must not carry the author');
  });
});

describe('prayerRequests cannot be listed', () => {
  it('not by audience, not by author, not by admins', async () => {
    await assertFails(getDocs(collection(as('alice'), 'prayerRequests')));
    await assertFails(getDocs(query(collection(as('alice'), 'prayerRequests'), where('authorUid', '==', 'alice'))));
    await assertFails(getDocs(query(collection(as('bob'), 'prayerRequests'), where('groupIds', 'array-contains', 'g1'))));
    await assertFails(getDocs(query(collection(as('bob'), 'prayerRequests'), where('anonymous', '==', true))));
    await assertFails(getDocs(query(collection(asAdmin(), 'prayerRequests'), limit(5))));
    await assertFails(getDocs(query(collection(anon(), 'prayerRequests'), limit(1))));
  });
});

describe('prayerRequests are written only by Functions', () => {
  it('nobody can create one directly', async () => {
    await assertFails(setDoc(doc(as('alice'), 'prayerRequests/new'), prayer('alice', { groupIds: ['g1'] })));
    await assertFails(addDoc(collection(as('bob'), 'prayerRequests'), prayer('alice', { groupIds: ['g1'] }))); // forged
    await assertFails(addDoc(collection(as('bob'), 'prayerRequests'), prayer(null, { groupIds: ['g1'] })));
    await assertFails(setDoc(doc(anon(), 'prayerRequests/new'), prayer(null)));
  });
  it('the author cannot edit, mark answered, widen the audience, fake counts, or delete directly', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'prayerRequests/rg'), { text: 'Changed' }));
    await assertFails(updateDoc(doc(db, 'prayerRequests/rg'), { status: 'answered', answeredNote: 'Thank God' }));
    await assertFails(updateDoc(doc(db, 'prayerRequests/rg'), { groupIds: ['g1', 'g2'], churchIds: ['c1', 'c2'] }));
    await assertFails(updateDoc(doc(db, 'prayerRequests/rg'), { prayedCount: 1000 }));
    await assertFails(deleteDoc(doc(db, 'prayerRequests/rg')));
  });
  it('readers and admins cannot write, and nobody can unmask an anonymous card by editing it', async () => {
    await assertFails(updateDoc(doc(as('gina'), 'prayerRequests/rg'), { prayedCount: 5 }));
    await assertFails(updateDoc(doc(as('gina'), 'prayerRequests/ra'), { anonymous: false, authorUid: 'bob', authorName: 'bob' }));
    await assertFails(updateDoc(doc(as('dave'), 'prayerRequests/rg'), { groupIds: ['g1', 'g2'] }));
    await assertFails(deleteDoc(doc(asAdmin(), 'prayerRequests/rg')));
  });
});

describe('prayerRequests/{id}/private/author (the real author) is never client-readable', () => {
  it('nobody can read it: not readers, leaders, admins, visitors, or even the author', async () => {
    for (const db of [as('alice'), as('gina'), as('carol'), as('dave'), as('bob'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'prayerRequests/ra/private/author')));
      await assertFails(getDocs(collection(db, 'prayerRequests/ra/private')));
      await assertFails(getDocs(query(collection(db, 'prayerRequests/ra/private'), where('uid', '==', 'bob'))));
    }
    await assertFails(getDoc(doc(as('gina'), 'prayerRequests/rg/private/author')));
  });
  it('nobody can write it (no claiming or reassigning a request)', async () => {
    for (const db of [as('alice'), as('bob'), as('gina'), asAdmin()]) {
      await assertFails(setDoc(doc(db, 'prayerRequests/ra/private/author'), { uid: 'gina' }));
      await assertFails(updateDoc(doc(db, 'prayerRequests/ra/private/author'), { uid: 'gina' }));
      await assertFails(deleteDoc(doc(db, 'prayerRequests/ra/private/author')));
      await assertFails(setDoc(doc(db, 'prayerRequests/ra/private/other'), { uid: 'gina' }));
    }
    await assertFails(setDoc(doc(as('gina'), 'prayerRequests/fresh/private/author'), { uid: 'gina' }));
  });
});

describe('prayerRequests/{id}/private/p_{uid} (the once-a-day check, keyed by who prayed)', () => {
  it('nobody reads it: not the person who asked, not the person it is about, not admins', async () => {
    for (const db of [as('alice'), as('gina'), as('bob'), asAdmin()]) {
      await assertFails(getDoc(doc(db, 'prayerRequests/rg/private/p_gina')));
      await assertFails(getDoc(doc(db, 'prayerRequests/ra/private/p_gina')));
      await assertFails(setDoc(doc(db, 'prayerRequests/rg/private/p_gina'), { date: '2020-01-01' }));
      await assertFails(deleteDoc(doc(db, 'prayerRequests/rg/private/p_gina')));
    }
  });
});

describe('prayerRequests/{id}/prayed (who prayed)', () => {
  const list = (u: string, id: string) => getDocs(query(collection(as(u), `prayerRequests/${id}/prayed`), orderBy('createdAt', 'desc'), limit(200)));
  it('the person who asked sees who prayed, named request or anonymous', async () => {
    await assertSucceeds(list('alice', 'rg'));
    await assertSucceeds(getDoc(doc(as('alice'), 'prayerRequests/rg/prayed/h1')));
    await assertSucceeds(list('bob', 'ra'));
    await assertSucceeds(list('dave', 'rx'));
  });
  it('nobody else does: not the audience, not the people who prayed, not admins', async () => {
    for (const u of ['bob', 'gina', 'carol', 'dave']) {
      await assertFails(list(u, 'rg'));
      await assertFails(getDoc(doc(as(u), 'prayerRequests/rg/prayed/h1')));
    }
    for (const u of ['alice', 'gina', 'carol']) await assertFails(list(u, 'ra')); // would otherwise tell the author apart
    await assertFails(getDocs(collection(asAdmin(), 'prayerRequests/rg/prayed')));
    await assertFails(getDocs(collection(anon(), 'prayerRequests/rg/prayed')));
  });
  it('"I prayed" goes through a callable: nobody writes markers directly', async () => {
    const mark = { uid: 'bob', name: 'bob', photoURL: null, date: '2026-01-16', createdAt: now() };
    await assertFails(setDoc(doc(as('bob'), 'prayerRequests/rg/prayed/bob_2026-01-16'), mark));
    await assertFails(setDoc(doc(as('alice'), 'prayerRequests/rg/prayed/fake'), mark));
    await assertFails(deleteDoc(doc(as('alice'), 'prayerRequests/rg/prayed/h1')));
    await assertFails(updateDoc(doc(as('gina'), 'prayerRequests/rg/prayed/h1'), { name: 'someone else' }));
  });
});

describe('prayerRequests/{id}/comments', () => {
  const col = (u: string, id: string) => collection(as(u), `prayerRequests/${id}/comments`);
  for (const id of IDS) {
    it(`${id}: only the audience (and the real author) can read and write comments`, async () => {
      for (const u of everyone) {
        await expectAll(
          audience[id]!.includes(u),
          () => getDocs(query(col(u, id), orderBy('createdAt', 'asc'), limit(200))),
          () => getDoc(doc(col(u, id), 'c_gina')),
          () => addDoc(col(u, id), comment(u)),
        );
      }
      await assertFails(getDocs(collection(anon(), `prayerRequests/${id}/comments`)));
      await assertFails(addDoc(collection(anon(), `prayerRequests/${id}/comments`), comment('ghost')));
    });
  }
  it('admins read comments for moderation but cannot write unseen', async () => {
    await assertSucceeds(getDocs(collection(asAdmin(), 'prayerRequests/rp/comments')));
    await assertFails(addDoc(collection(asAdmin(), 'prayerRequests/rp/comments'), comment('root')));
  });
  it('rejects forged or malformed comments', async () => {
    const c = col('bob', 'rg');
    await assertFails(addDoc(c, comment('alice')));
    await assertFails(addDoc(c, comment('bob', { createdAt: T0 })));
    await assertFails(addDoc(c, comment('bob', { editedAt: now() })));
    await assertFails(addDoc(c, comment('bob', { text: '' })));
    await assertFails(addDoc(c, comment('bob', { text: 'x'.repeat(1001) })));
    await assertFails(addDoc(c, comment('bob', { authorName: 'x'.repeat(41) })));
    await assertFails(addDoc(c, comment('bob', { anonymous: true })));
  });
  it('a comment cannot be added to a request that does not exist', async () => {
    await assertFails(addDoc(col('bob', 'nope'), comment('bob')));
  });
  it('the commenter edits and deletes their own; nobody else does directly', async () => {
    await assertFails(updateDoc(doc(col('alice', 'rg'), 'c_gina'), { text: 'Rewritten', editedAt: now() }));
    await assertFails(deleteDoc(doc(col('alice', 'rg'), 'c_gina'))); // moderation goes through a callable
    await assertFails(deleteDoc(doc(col('bob', 'rg'), 'c_gina')));
    await assertFails(deleteDoc(doc(collection(asAdmin(), 'prayerRequests/rg/comments'), 'c_gina')));
    await assertFails(updateDoc(doc(col('gina', 'rg'), 'c_gina'), { text: 'Edited' }));
    await assertFails(updateDoc(doc(col('gina', 'rg'), 'c_gina'), { text: 'Edited', editedAt: now(), authorUid: 'alice' }));
    await assertSucceeds(updateDoc(doc(col('gina', 'rg'), 'c_gina'), { text: 'Edited', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('gina', 'rg'), 'c_gina')));
  });
  it('someone who can no longer see the request cannot keep editing there, but can delete their comment', async () => {
    await seedOne('users/gina/private/memberIndex', { groupIds: [], churchIds: [], friendCount: 0 });
    await assertFails(updateDoc(doc(col('gina', 'rg'), 'c_gina'), { text: 'Still here', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('gina', 'rg'), 'c_gina')));
  });
});
