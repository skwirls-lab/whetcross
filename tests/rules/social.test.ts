import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, now, resetWorld, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'friendRequests/dave_alice': { from: 'dave', to: 'alice', fromName: 'dave', fromUsername: 'dave', fromPhoto: null, createdAt: T0 },
    'friendRequests/alice_erin': { from: 'alice', to: 'erin', fromName: 'alice', fromUsername: 'alice', fromPhoto: null, createdAt: T0 },
    'usernames/alice': { uid: 'alice' },
    'invites/secretcode': { type: 'group', id: 'g1' },
  }),
);

const request = (from: string, to: string) => ({ from, to, fromName: from, fromUsername: from, fromPhoto: null, createdAt: now() });

describe('friendRequests', () => {
  it('sender and recipient can read a request', async () => {
    await assertSucceeds(getDoc(doc(as('dave'), 'friendRequests/dave_alice')));
    await assertSucceeds(getDoc(doc(as('alice'), 'friendRequests/dave_alice')));
  });
  it('app queries: my incoming and outgoing requests', async () => {
    const db = as('alice');
    await assertSucceeds(getDocs(query(collection(db, 'friendRequests'), where('to', '==', 'alice'))));
    await assertSucceeds(getDocs(query(collection(db, 'friendRequests'), where('from', '==', 'alice'))));
  });
  it('the profile page can watch for a request between me and someone before one exists', async () => {
    // ProfilePage listens to friendRequests/{me}_{them} and {them}_{me}; a refused listener would never see the request arrive.
    await assertSucceeds(getDoc(doc(as('alice'), 'friendRequests/alice_gina')));
    await assertSucceeds(getDoc(doc(as('alice'), 'friendRequests/gina_alice')));
  });
  it('third parties cannot read a request, or probe whether one exists between two other people', async () => {
    await assertFails(getDoc(doc(as('bob'), 'friendRequests/dave_alice')));
    await assertFails(getDoc(doc(as('bob'), 'friendRequests/alice_gina'))); // does not exist
    await assertFails(getDoc(doc(asAdmin(), 'friendRequests/dave_alice')));
    await assertFails(getDoc(doc(anon(), 'friendRequests/dave_alice')));
    await assertFails(getDoc(doc(anon(), 'friendRequests/x_y')));
  });
  it("nobody can list requests that are not theirs", async () => {
    await assertFails(getDocs(collection(as('alice'), 'friendRequests')));
    await assertFails(getDocs(query(collection(as('bob'), 'friendRequests'), where('to', '==', 'alice'))));
    await assertFails(getDocs(query(collection(as('bob'), 'friendRequests'), where('from', '==', 'alice'))));
    await assertFails(getDocs(query(collection(anon(), 'friendRequests'), where('to', '==', 'alice'))));
  });
  it('requests are sent, accepted, and withdrawn only through Functions', async () => {
    await assertFails(setDoc(doc(as('bob'), 'friendRequests/bob_dave'), request('bob', 'dave')));
    await assertFails(setDoc(doc(as('bob'), 'friendRequests/dave_bob'), request('dave', 'bob'))); // forged "they asked me"
    await assertFails(updateDoc(doc(as('alice'), 'friendRequests/dave_alice'), { accepted: true }));
    await assertFails(deleteDoc(doc(as('alice'), 'friendRequests/dave_alice')));
    await assertFails(deleteDoc(doc(as('dave'), 'friendRequests/dave_alice')));
  });
});

describe('friendships', () => {
  it('either friend can read the friendship; the app lists mine with array-contains', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'friendships/alice_bob')));
    await assertSucceeds(getDoc(doc(as('bob'), 'friendships/alice_bob')));
    await assertSucceeds(getDocs(query(collection(as('alice'), 'friendships'), where('uids', 'array-contains', 'alice'))));
  });
  it('the profile page can watch a friendship with me that does not exist yet', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'friendships/alice_dave')));
    await assertSucceeds(getDoc(doc(as('dave'), 'friendships/alice_dave')));
  });
  it("nobody can read or probe other people's friendships (the friend graph is private)", async () => {
    await assertFails(getDoc(doc(as('carol'), 'friendships/alice_bob')));
    await assertFails(getDoc(doc(as('carol'), 'friendships/bob_dave'))); // does not exist
    await assertFails(getDoc(doc(asAdmin(), 'friendships/alice_bob')));
    await assertFails(getDoc(doc(anon(), 'friendships/alice_bob')));
    await assertFails(getDocs(collection(as('alice'), 'friendships')));
    await assertFails(getDocs(query(collection(as('carol'), 'friendships'), where('uids', 'array-contains', 'alice'))));
  });
  it('nobody can befriend someone by writing the document (that would open their friends-only posts)', async () => {
    await assertFails(setDoc(doc(as('dave'), 'friendships/alice_dave'), { uids: ['alice', 'dave'], createdAt: now() }));
    await assertFails(setDoc(doc(as('alice'), 'friendships/alice_dave'), { uids: ['alice', 'dave'], createdAt: now() }));
    await assertFails(updateDoc(doc(as('bob'), 'friendships/alice_bob'), { uids: ['alice', 'bob', 'dave'] }));
    await assertFails(deleteDoc(doc(as('bob'), 'friendships/alice_bob')));
    await assertFails(setDoc(doc(asAdmin(), 'friendships/alice_root'), { uids: ['alice', 'root'], createdAt: now() }));
  });
});

describe('blocks', () => {
  it('the blocker can read and list their blocks', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'blocks/alice_carol')));
    await assertSucceeds(getDocs(query(collection(as('alice'), 'blocks'), where('blocker', '==', 'alice'))));
  });
  it('the profile page can watch my block of someone before it exists', async () => {
    await assertSucceeds(getDoc(doc(as('alice'), 'blocks/alice_dave')));
  });
  it('the blocked person cannot find out', async () => {
    await assertFails(getDoc(doc(as('carol'), 'blocks/alice_carol')));
    await assertFails(getDoc(doc(as('carol'), 'blocks/dave_carol'))); // does not exist; still no answer
    await assertFails(getDocs(query(collection(as('carol'), 'blocks'), where('blocked', '==', 'carol'))));
    await assertFails(getDocs(query(collection(as('carol'), 'blocks'), where('blocker', '==', 'alice'))));
  });
  it('third parties, admins, and visitors cannot read blocks', async () => {
    await assertFails(getDoc(doc(as('bob'), 'blocks/alice_carol')));
    await assertFails(getDoc(doc(asAdmin(), 'blocks/alice_carol')));
    await assertFails(getDoc(doc(anon(), 'blocks/alice_carol')));
    await assertFails(getDocs(collection(as('alice'), 'blocks')));
  });
  it('blocks are written only by Functions (nobody can lift a block against them)', async () => {
    await assertFails(deleteDoc(doc(as('carol'), 'blocks/alice_carol')));
    await assertFails(deleteDoc(doc(as('alice'), 'blocks/alice_carol')));
    await assertFails(setDoc(doc(as('alice'), 'blocks/alice_dave'), { blocker: 'alice', blocked: 'dave', createdAt: now() }));
    await assertFails(updateDoc(doc(as('alice'), 'blocks/alice_carol'), { blocked: 'dave' }));
  });
});

describe('usernames and invites (Functions only)', () => {
  it('nobody can read, list, or write usernames', async () => {
    for (const db of [as('alice'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'usernames/alice')));
      await assertFails(getDocs(collection(db, 'usernames')));
      await assertFails(setDoc(doc(db, 'usernames/newname'), { uid: 'alice' }));
      await assertFails(setDoc(doc(db, 'usernames/alice'), { uid: 'bob' }));
      await assertFails(deleteDoc(doc(db, 'usernames/alice')));
    }
  });
  it('nobody can read, enumerate, or write invite codes', async () => {
    for (const db of [as('alice'), as('dave'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'invites/secretcode')));
      await assertFails(getDocs(collection(db, 'invites')));
      await assertFails(setDoc(doc(db, 'invites/mine'), { type: 'group', id: 'g1' }));
      await assertFails(updateDoc(doc(db, 'invites/secretcode'), { id: 'g2' }));
      await assertFails(deleteDoc(doc(db, 'invites/secretcode')));
    }
  });
});
