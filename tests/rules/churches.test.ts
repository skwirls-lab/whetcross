import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, church, comment, member, now, oldComment, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'churches/c1/prayers/r1': { status: 'active', createdAt: T0, groupIds: [], churchIds: ['c1'], friends: false },
    'churches/c1/announcements/a1': { authorUid: 'frank', authorName: 'frank', text: 'Service at ten', reactionCounts: {}, commentCount: 1, createdAt: T0 },
    'churches/c1/announcements/a1/comments/c_erin': oldComment('erin'),
    'churches/c1/announcements/a1/reactions/erin': { type: 'amen', createdAt: T0 },
  }),
);

const inC1 = ['alice', 'erin', 'frank'];
const notInC1 = ['bob', 'dave', 'ivan', 'gina']; // bob and gina are in g1, which belongs to c1, but are not church members

describe('churches/{cid}', () => {
  it('any signed-in person can get a church by id', async () => {
    await assertSucceeds(getDoc(doc(as('erin'), 'churches/c1')));
    await assertSucceeds(getDoc(doc(as('bob'), 'churches/c1')));
  });
  it('visitors cannot', async () => {
    await assertFails(getDoc(doc(anon(), 'churches/c1')));
    await assertFails(getDocs(collection(anon(), 'churches')));
  });
  it('only site admins can list churches (the documents carry invite codes)', async () => {
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'churches'), limit(300))));
    await assertFails(getDocs(query(collection(as('dave'), 'churches'), limit(300))));
    await assertFails(getDocs(collection(as('erin'), 'churches')));
    await assertFails(getDocs(collection(as('frank'), 'churches')));
  });
  it('churches are written only by Functions', async () => {
    await assertFails(setDoc(doc(as('alice'), 'churches/new'), church('alice')));
    await assertFails(updateDoc(doc(as('frank'), 'churches/c1'), { verified: true, name: 'Renamed' }));
    await assertFails(updateDoc(doc(as('frank'), 'churches/c1'), { memberCount: 5000, totalXp: 1 }));
    await assertFails(updateDoc(doc(as('erin'), 'churches/c1'), { createdBy: 'erin' }));
    await assertFails(deleteDoc(doc(as('frank'), 'churches/c1')));
    await assertFails(updateDoc(doc(asAdmin(), 'churches/c1'), { verified: true }));
    await assertFails(setDoc(doc(anon(), 'churches/new'), church('ghost')));
  });
});

describe('churches/{cid}/members', () => {
  it('church members read the member list and their own membership', async () => {
    for (const u of inC1) {
      await assertSucceeds(getDocs(collection(as(u), 'churches/c1/members')));
      await assertSucceeds(getDoc(doc(as(u), `churches/c1/members/${u}`)));
    }
    await assertSucceeds(getDocs(collection(asAdmin(), 'churches/c1/members')));
  });
  it('anyone can ask whether they themselves are a member (the answer is "no" rather than a refusal)', async () => {
    for (const u of notInC1) await assertSucceeds(getDoc(doc(as(u), `churches/c1/members/${u}`)));
    await assertFails(getDoc(doc(anon(), 'churches/c1/members/dave')));
  });
  it('non-members cannot see who belongs to a church', async () => {
    for (const u of notInC1) {
      await assertFails(getDocs(collection(as(u), 'churches/c1/members')));
      await assertFails(getDoc(doc(as(u), 'churches/c1/members/erin')));
    }
    await assertFails(getDocs(collection(anon(), 'churches/c1/members')));
  });
  it('nobody can join, promote themselves, or remove others directly', async () => {
    await assertFails(setDoc(doc(as('dave'), 'churches/c1/members/dave'), member('dave', 'member')));
    await assertFails(setDoc(doc(as('dave'), 'churches/c1/members/dave'), member('dave', 'admin')));
    await assertFails(updateDoc(doc(as('erin'), 'churches/c1/members/erin'), { role: 'admin' }));
    await assertFails(updateDoc(doc(as('frank'), 'churches/c1/members/erin'), { role: 'admin' }));
    await assertFails(deleteDoc(doc(as('frank'), 'churches/c1/members/erin')));
    await assertFails(deleteDoc(doc(as('erin'), 'churches/c1/members/erin')));
    await assertFails(setDoc(doc(asAdmin(), 'churches/c1/members/root'), member('root', 'admin')));
  });
});

describe('churches/{cid}/prayers (index)', () => {
  it('church members read it', async () => {
    for (const u of inC1) await assertSucceeds(getDocs(query(collection(as(u), 'churches/c1/prayers'), orderBy('createdAt', 'desc'), limit(50))));
    await assertSucceeds(getDoc(doc(as('erin'), 'churches/c1/prayers/r1')));
  });
  it('non-members cannot', async () => {
    for (const u of notInC1) {
      await assertFails(getDocs(collection(as(u), 'churches/c1/prayers')));
      await assertFails(getDoc(doc(as(u), 'churches/c1/prayers/r1')));
    }
    await assertFails(getDoc(doc(asAdmin(), 'churches/c1/prayers/r1')));
    await assertFails(getDoc(doc(anon(), 'churches/c1/prayers/r1')));
  });
  it('nobody writes it', async () => {
    for (const u of ['frank', 'erin', 'dave']) {
      await assertFails(setDoc(doc(as(u), 'churches/c1/prayers/r2'), { status: 'active', createdAt: now(), groupIds: [], churchIds: ['c1'], friends: false }));
      await assertFails(deleteDoc(doc(as(u), 'churches/c1/prayers/r1')));
    }
  });
});

describe('churches/{cid}/announcements', () => {
  it('church members read announcements', async () => {
    for (const u of inC1) {
      await assertSucceeds(getDocs(query(collection(as(u), 'churches/c1/announcements'), orderBy('createdAt', 'desc'), limit(30))));
      await assertSucceeds(getDoc(doc(as(u), 'churches/c1/announcements/a1')));
    }
  });
  it('non-members, site admins, and visitors cannot', async () => {
    for (const db of [...notInC1.map((u) => as(u)), asAdmin(), anon()]) {
      await assertFails(getDocs(collection(db, 'churches/c1/announcements')));
      await assertFails(getDoc(doc(db, 'churches/c1/announcements/a1')));
    }
  });
  it('announcements are posted and removed only through Functions, even by church admins', async () => {
    const a = { authorUid: 'frank', authorName: 'frank', text: 'New', reactionCounts: {}, commentCount: 0, createdAt: now() };
    await assertFails(setDoc(doc(as('frank'), 'churches/c1/announcements/a2'), a));
    await assertFails(addDoc(collection(as('erin'), 'churches/c1/announcements'), { ...a, authorUid: 'erin' }));
    await assertFails(updateDoc(doc(as('frank'), 'churches/c1/announcements/a1'), { text: 'Changed' }));
    await assertFails(updateDoc(doc(as('erin'), 'churches/c1/announcements/a1'), { reactionCounts: { amen: 99 } }));
    await assertFails(deleteDoc(doc(as('frank'), 'churches/c1/announcements/a1')));
    await assertFails(setDoc(doc(as('dave'), 'churches/c1/announcements/spam'), { ...a, authorUid: 'dave' }));
  });
});

describe('churches/{cid}/announcements/{aid}/comments', () => {
  const col = (u: string) => collection(as(u), 'churches/c1/announcements/a1/comments');
  it('church members read and write comments', async () => {
    for (const u of inC1) {
      await assertSucceeds(getDocs(query(col(u), orderBy('createdAt', 'asc'), limit(200))));
      await assertSucceeds(addDoc(col(u), comment(u)));
    }
  });
  it('non-members can neither read nor write', async () => {
    for (const u of notInC1) {
      await assertFails(getDocs(col(u)));
      await assertFails(getDoc(doc(col(u), 'c_erin')));
      await assertFails(addDoc(col(u), comment(u)));
    }
    await assertFails(getDocs(collection(asAdmin(), 'churches/c1/announcements/a1/comments')));
    await assertFails(getDocs(collection(anon(), 'churches/c1/announcements/a1/comments')));
    await assertFails(addDoc(collection(anon(), 'churches/c1/announcements/a1/comments'), comment('ghost')));
  });
  it('a member of another church cannot comment here', async () => {
    await assertFails(addDoc(col('dave'), comment('dave'))); // dave admins c2
  });
  it('rejects forged or malformed comments', async () => {
    await assertFails(addDoc(col('erin'), comment('frank')));
    await assertFails(addDoc(col('erin'), comment('erin', { createdAt: T0 })));
    await assertFails(addDoc(col('erin'), comment('erin', { editedAt: now() })));
    await assertFails(addDoc(col('erin'), comment('erin', { text: '' })));
    await assertFails(addDoc(col('erin'), comment('erin', { text: 'x'.repeat(1001) })));
    await assertFails(addDoc(col('erin'), comment('erin', { official: true })));
  });
  it('the commenter edits and deletes their own; nobody else does directly', async () => {
    await assertFails(updateDoc(doc(col('frank'), 'c_erin'), { text: 'Rewritten', editedAt: now() }));
    await assertFails(deleteDoc(doc(col('frank'), 'c_erin'))); // church admins moderate through a callable
    await assertFails(deleteDoc(doc(col('alice'), 'c_erin')));
    await assertFails(updateDoc(doc(col('erin'), 'c_erin'), { text: 'Edited', editedAt: T0 }));
    await assertFails(updateDoc(doc(col('erin'), 'c_erin'), { text: 'Edited', editedAt: now(), authorUid: 'frank' }));
    await assertSucceeds(updateDoc(doc(col('erin'), 'c_erin'), { text: 'Edited', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('erin'), 'c_erin')));
  });
  it('someone who left the church cannot keep editing there, but can delete their comment', async () => {
    await seedOne('churches/c1/announcements/a1/comments/c_dave', oldComment('dave'));
    await assertFails(updateDoc(doc(col('dave'), 'c_dave'), { text: 'Still here', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('dave'), 'c_dave')));
  });
});

describe('churches/{cid}/announcements/{aid}/reactions/{uid}', () => {
  const ref = (u: string, who = u) => doc(as(u), `churches/c1/announcements/a1/reactions/${who}`);
  const reaction = (over: Record<string, unknown> = {}) => ({ type: 'amen', createdAt: now(), ...over });
  it('church members read reactions, react, change, and remove', async () => {
    for (const u of inC1) {
      await assertSucceeds(getDoc(ref(u))); // "my reaction", possibly missing
      await assertSucceeds(getDoc(ref(u, 'erin')));
      await assertSucceeds(setDoc(ref(u), reaction()));
      await assertSucceeds(setDoc(ref(u), reaction({ type: 'heart' })));
      await assertSucceeds(deleteDoc(ref(u)));
    }
  });
  it('non-members can neither read nor react', async () => {
    for (const u of notInC1) {
      await assertFails(getDoc(ref(u)));
      await assertFails(getDoc(ref(u, 'erin')));
      await assertFails(getDocs(collection(as(u), 'churches/c1/announcements/a1/reactions')));
      await assertFails(setDoc(ref(u), reaction()));
    }
    await assertFails(getDoc(doc(anon(), 'churches/c1/announcements/a1/reactions/erin')));
    await assertFails(setDoc(doc(anon(), 'churches/c1/announcements/a1/reactions/ghost'), reaction()));
  });
  it("nobody can react as someone else or remove another person's reaction", async () => {
    await assertFails(setDoc(ref('frank', 'erin'), reaction()));
    await assertFails(deleteDoc(ref('frank', 'erin')));
    await assertFails(deleteDoc(doc(asAdmin(), 'churches/c1/announcements/a1/reactions/erin')));
  });
  it('rejects bad shapes', async () => {
    await assertFails(setDoc(ref('erin'), reaction({ type: 'boo' })));
    await assertFails(setDoc(ref('erin'), reaction({ createdAt: T0 })));
    await assertFails(setDoc(ref('erin'), reaction({ weight: 10 })));
    await assertFails(setDoc(ref('erin'), { createdAt: now() }));
  });
});

describe('default deny under churches', () => {
  it('an unknown subcollection is closed', async () => {
    await seedOne('churches/c1/secrets/s1', { x: 1 });
    await assertFails(getDoc(doc(as('frank'), 'churches/c1/secrets/s1')));
    await assertFails(setDoc(doc(as('frank'), 'churches/c1/secrets/s2'), { x: 1 }));
  });
});
