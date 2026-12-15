import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, comment, expectAll, now, oldComment, post, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);

const POSTS = ['pg', 'pf', 'pc', 'pp', 'ps', 'pd'];
beforeEach(() => {
  const docs: Record<string, Record<string, unknown>> = {
    'posts/pg': post('alice', { groupIds: ['g1'] }), // group only
    'posts/pf': post('alice', { friends: true }), // friends only
    'posts/pc': post('alice', { churchIds: ['c1'] }), // church only
    'posts/pp': post('alice'), // no audience at all
    'posts/ps': post('system', { groupIds: ['g1'] }, { kind: 'group_event' }), // group event
    'posts/pd': post('dave', { groupIds: ['g2'], friends: true }), // a stranger's
  };
  for (const p of POSTS) {
    docs[`posts/${p}/comments/c_bob`] = oldComment('bob');
    docs[`posts/${p}/reactions/bob`] = { type: 'heart', createdAt: T0 };
  }
  return resetWorld(docs);
});

const everyone = ['alice', 'bob', 'carol', 'gina', 'ivan', 'judy', 'dave', 'erin', 'frank'];
/** Who may see each post. Everyone not listed must be refused. */
const audience: Record<string, string[]> = {
  pg: ['alice', 'bob', 'gina'], // carol is in g1 but alice blocked her
  pf: ['alice', 'bob', 'ivan'], // judy is a friend on paper but blocked alice
  pc: ['alice', 'erin', 'frank'],
  pp: ['alice'],
  ps: ['alice', 'bob', 'carol', 'gina'], // system posts have no author to block
  pd: ['dave'],
};

describe('posts/{id} get: the audience check', () => {
  for (const p of POSTS) {
    it(`${p}: visible to ${audience[p]!.join(', ')} only`, async () => {
      for (const u of everyone) {
        const req = getDoc(doc(as(u), `posts/${p}`));
        await (audience[p]!.includes(u) ? assertSucceeds(req) : assertFails(req));
      }
      await assertFails(getDoc(doc(anon(), `posts/${p}`)));
    });
  }
  it('blocking hides posts both ways', async () => {
    await seedOne('posts/pcarol', post('carol', { groupIds: ['g1'] }));
    await seedOne('posts/pjudy', post('judy', { friends: true }));
    await assertFails(getDoc(doc(as('alice'), 'posts/pcarol'))); // alice blocked carol
    await assertSucceeds(getDoc(doc(as('bob'), 'posts/pcarol')));
    await assertFails(getDoc(doc(as('alice'), 'posts/pjudy'))); // judy blocked alice
  });
  it('a friends flag alone does not open a post to group mates who are not friends', async () => {
    await assertFails(getDoc(doc(as('gina'), 'posts/pf')));
  });
  it('someone who has left the group loses access (memberIndex is the source of truth)', async () => {
    await seedOne('users/bob/private/memberIndex', { groupIds: [], churchIds: [], friendCount: 1 });
    await assertSucceeds(getDoc(doc(as('bob'), 'posts/pf'))); // still a friend
    await assertFails(getDoc(doc(as('bob'), 'posts/pg')));
  });
  it('a person with no memberIndex document sees only their own and their friends’ posts', async () => {
    await seedOne('friendships/alice_zed', { uids: ['alice', 'zed'], createdAt: T0 });
    await assertSucceeds(getDoc(doc(as('zed'), 'posts/pf')));
    await assertFails(getDoc(doc(as('zed'), 'posts/pg')));
    await assertFails(getDoc(doc(as('zed'), 'posts/pp')));
  });
  it('site admins can get any post (moderation)', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'posts/pp')));
    await assertSucceeds(getDoc(doc(asAdmin(), 'posts/pd')));
  });
  it('a claim that merely looks like admin does not count', async () => {
    await assertFails(getDoc(doc(as('mallory', { admin: 'true' }), 'posts/pp')));
    await assertFails(getDoc(doc(as('mallory', { admin: 1 }), 'posts/pp')));
    await assertFails(getDoc(doc(as('mallory', { role: 'admin' }), 'posts/pp')));
  });
});

describe('posts list', () => {
  it('an author can list their own posts', async () => {
    await assertSucceeds(getDocs(query(collection(as('alice'), 'posts'), where('authorUid', '==', 'alice'))));
  });
  it('nobody can list other people’s posts, by author, group, or at all', async () => {
    await assertFails(getDocs(collection(as('alice'), 'posts')));
    await assertFails(getDocs(query(collection(as('bob'), 'posts'), where('authorUid', '==', 'alice'))));
    await assertFails(getDocs(query(collection(as('bob'), 'posts'), where('groupIds', 'array-contains', 'g1'))));
    await assertFails(getDocs(query(collection(as('bob'), 'posts'), where('friends', '==', true))));
    await assertFails(getDocs(query(collection(asAdmin(), 'posts'), limit(10))));
    await assertFails(getDocs(query(collection(anon(), 'posts'), limit(1))));
  });
});

describe('posts are written only by Functions', () => {
  it('nobody can create a post, not even about themselves', async () => {
    await assertFails(setDoc(doc(as('alice'), 'posts/new'), post('alice', { groupIds: ['g1'] })));
    await assertFails(addDoc(collection(as('alice'), 'posts'), post('alice', { friends: true })));
    await assertFails(setDoc(doc(as('bob'), 'posts/new'), post('alice', { groupIds: ['g1'] })));
    await assertFails(setDoc(doc(as('bob'), 'posts/new'), post('system', { groupIds: ['g1'] })));
    await assertFails(setDoc(doc(asAdmin(), 'posts/new'), post('root')));
    await assertFails(setDoc(doc(anon(), 'posts/new'), post(null)));
  });
  it('an author cannot widen the audience, edit, fake counts, or delete directly', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'posts/pp'), { groupIds: ['g1', 'g2'], friends: true }));
    await assertFails(updateDoc(doc(db, 'posts/pg'), { text: 'Edited' }));
    await assertFails(updateDoc(doc(db, 'posts/pg'), { reactionCounts: { heart: 1000 }, commentCount: 50 }));
    await assertFails(updateDoc(doc(db, 'posts/pg'), { pinnedIn: ['g1'] }));
    await assertFails(deleteDoc(doc(db, 'posts/pg')));
  });
  it('a reader cannot add themselves to the audience, and admins moderate through Functions', async () => {
    await assertFails(updateDoc(doc(as('dave'), 'posts/pg'), { groupIds: ['g1', 'g2'] }));
    await assertFails(updateDoc(doc(as('bob'), 'posts/pg'), { authorUid: 'bob' }));
    await assertFails(deleteDoc(doc(as('gina'), 'posts/pg')));
    await assertFails(deleteDoc(doc(asAdmin(), 'posts/pg')));
  });
});

describe('posts/{id}/comments', () => {
  const col = (u: string, p: string) => collection(as(u), `posts/${p}/comments`);

  for (const p of POSTS) {
    it(`${p}: comments are readable by the post's audience only`, async () => {
      for (const u of everyone) {
        await expectAll(
          audience[p]!.includes(u),
          () => getDocs(query(col(u, p), orderBy('createdAt', 'asc'), limit(200))),
          () => getDoc(doc(col(u, p), 'c_bob')),
        );
      }
      await assertFails(getDocs(collection(anon(), `posts/${p}/comments`)));
    });
    it(`${p}: only the audience can comment`, async () => {
      for (const u of everyone) {
        const req = addDoc(col(u, p), comment(u));
        await (audience[p]!.includes(u) ? assertSucceeds(req) : assertFails(req));
      }
      await assertFails(addDoc(collection(anon(), `posts/${p}/comments`), comment('ghost')));
    });
  }
  it('admins can read comments for moderation but cannot comment unseen', async () => {
    await assertSucceeds(getDocs(collection(asAdmin(), 'posts/pp/comments')));
    await assertFails(addDoc(collection(asAdmin(), 'posts/pp/comments'), comment('root')));
  });
  it('rejects forged authorship and timestamps', async () => {
    const c = col('bob', 'pg');
    await assertFails(addDoc(c, comment('alice')));
    await assertFails(addDoc(c, comment('system')));
    await assertFails(addDoc(c, comment('bob', { createdAt: T0 })));
    await assertFails(addDoc(c, comment('bob', { editedAt: now() })));
    await assertFails(addDoc(c, comment('bob', { editedAt: T0 })));
  });
  it('rejects bad shapes and sizes', async () => {
    const c = col('bob', 'pg');
    await assertFails(addDoc(c, comment('bob', { text: '' })));
    await assertFails(addDoc(c, comment('bob', { text: 'x'.repeat(1001) })));
    await assertFails(addDoc(c, comment('bob', { text: 42 })));
    await assertFails(addDoc(c, comment('bob', { authorName: '' })));
    await assertFails(addDoc(c, comment('bob', { authorName: 'x'.repeat(41) })));
    await assertFails(addDoc(c, comment('bob', { authorPhoto: 'x'.repeat(1001) })));
    await assertFails(addDoc(c, comment('bob', { authorPhoto: 7 })));
    await assertFails(addDoc(c, comment('bob', { pinned: true })));
    const { editedAt: _drop, ...noEdited } = comment('bob');
    await assertFails(addDoc(c, noEdited));
    await assertSucceeds(addDoc(c, comment('bob', { text: 'x'.repeat(1000), authorPhoto: 'https://example.com/p.png' })));
  });
  it('a comment cannot be added to a post that does not exist', async () => {
    await assertFails(addDoc(col('bob', 'nope'), comment('bob')));
  });
  it('the commenter can edit the text and delete their comment', async () => {
    const ref = doc(col('bob', 'pg'), 'c_bob');
    await assertSucceeds(updateDoc(ref, { text: 'Edited', editedAt: now() }));
    await assertSucceeds(deleteDoc(ref));
  });
  it('an edit cannot change anything but the text, and must be stamped', async () => {
    const ref = doc(col('bob', 'pg'), 'c_bob');
    await assertFails(updateDoc(ref, { text: 'Edited' }));
    await assertFails(updateDoc(ref, { text: 'Edited', editedAt: T0 }));
    await assertFails(updateDoc(ref, { text: 'Edited', editedAt: now(), authorName: 'Alice' }));
    await assertFails(updateDoc(ref, { text: 'Edited', editedAt: now(), authorUid: 'alice' }));
    await assertFails(updateDoc(ref, { text: 'Edited', editedAt: now(), createdAt: now() }));
    await assertFails(updateDoc(ref, { text: '', editedAt: now() }));
    await assertFails(updateDoc(ref, { text: 'x'.repeat(1001), editedAt: now() }));
  });
  it("nobody else can edit or delete a comment, not even the post's author", async () => {
    await assertFails(updateDoc(doc(col('alice', 'pg'), 'c_bob'), { text: 'Rewritten', editedAt: now() }));
    await assertFails(deleteDoc(doc(col('alice', 'pg'), 'c_bob'))); // goes through a callable
    await assertFails(deleteDoc(doc(col('gina', 'pg'), 'c_bob')));
    await assertFails(setDoc(doc(col('gina', 'pg'), 'c_bob'), comment('gina')));
    await assertFails(deleteDoc(doc(col('dave', 'pg'), 'c_bob')));
    await assertFails(deleteDoc(doc(collection(asAdmin(), 'posts/pg/comments'), 'c_bob')));
    await assertFails(deleteDoc(doc(collection(anon(), 'posts/pg/comments'), 'c_bob')));
  });
  it('someone who can no longer see the post cannot keep editing their comment there', async () => {
    await seedOne('users/bob/private/memberIndex', { groupIds: [], churchIds: [], friendCount: 1 });
    await assertFails(updateDoc(doc(col('bob', 'pg'), 'c_bob'), { text: 'Still here', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('bob', 'pg'), 'c_bob'))); // but may always take it down
  });
});

describe('posts/{id}/reactions/{uid}', () => {
  const ref = (u: string, p: string, who = u) => doc(as(u), `posts/${p}/reactions/${who}`);
  const reaction = (over: Record<string, unknown> = {}) => ({ type: 'pray', createdAt: now(), ...over });

  for (const p of POSTS) {
    it(`${p}: only the audience can read reactions and react`, async () => {
      for (const u of everyone) {
        await expectAll(
          audience[p]!.includes(u),
          () => getDoc(ref(u, p)), // the app reads "my reaction", which usually does not exist yet
          () => getDoc(ref(u, p, 'bob')),
          () => getDocs(collection(as(u), `posts/${p}/reactions`)),
          () => setDoc(ref(u, p), reaction()),
        );
      }
      await assertFails(getDoc(doc(anon(), `posts/${p}/reactions/bob`)));
      await assertFails(setDoc(doc(anon(), `posts/${p}/reactions/ghost`), reaction()));
    });
  }
  it('a reader can change and remove their reaction', async () => {
    await assertSucceeds(setDoc(ref('bob', 'pg'), reaction({ type: 'fire' })));
    await assertSucceeds(setDoc(ref('bob', 'pg'), reaction({ type: 'amen' })));
    await assertSucceeds(deleteDoc(ref('bob', 'pg')));
  });
  it("nobody can react as someone else or remove someone else's reaction", async () => {
    await assertFails(setDoc(ref('gina', 'pg', 'bob'), reaction()));
    await assertFails(setDoc(ref('gina', 'pg', 'alice'), reaction()));
    await assertFails(deleteDoc(ref('gina', 'pg', 'bob')));
    await assertFails(deleteDoc(ref('alice', 'pg', 'bob')));
    await assertFails(deleteDoc(doc(asAdmin(), 'posts/pg/reactions/bob')));
  });
  it('rejects bad shapes', async () => {
    await assertFails(setDoc(ref('bob', 'pg'), reaction({ type: 'angry' })));
    await assertFails(setDoc(ref('bob', 'pg'), reaction({ createdAt: T0 })));
    await assertFails(setDoc(ref('bob', 'pg'), reaction({ count: 100 })));
    await assertFails(setDoc(ref('bob', 'pg'), { type: 'pray' }));
  });
  it('a reaction cannot be left on a post that does not exist', async () => {
    await assertFails(setDoc(ref('bob', 'nope'), reaction()));
  });
});

describe('default deny under posts', () => {
  it('an unknown subcollection is closed', async () => {
    await seedOne('posts/pg/views/bob', { at: T0 });
    await assertFails(getDoc(doc(as('alice'), 'posts/pg/views/bob')));
    await assertFails(setDoc(doc(as('alice'), 'posts/pg/views/alice'), { at: now() }));
  });
});
