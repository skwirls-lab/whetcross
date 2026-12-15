import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, comment, group, member, now, oldComment, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'groups/g1/feed/p1': { postId: 'p1', authorUid: 'alice', createdAt: T0 },
    'groups/g1/days/2026-01-14': { date: '2026-01-14', activeCount: 2, memberCount: 4, xp: 40, prayerXp: 5 },
    'groups/g1/badges/b1': { key: 'first_week', title: 'First week', detail: '', emoji: '🎉', earnedAt: T0 },
    'groups/g1/prayers/r1': { status: 'active', createdAt: T0, groupIds: ['g1'], churchIds: [], friends: false },
    'groups/g1/internal/2026-01-14': { activeUids: ['alice', 'bob'] },
    'groups/g1/internal/nt': { lastNudge: {} },
    'groups/g1/joinRequests/erin': { displayName: 'erin', username: 'erin', photoURL: null, createdAt: T0 },
    'groups/g1/planRuns/run1': { planId: 'pl1', planTitle: 'Plan', planEmoji: '🌱', revision: 1, dayCount: 3, startDate: '2026-01-10', startedBy: 'alice', completedCounts: {}, finishedCount: 0, status: 'active', createdAt: T0 },
    'groups/g1/planRuns/run1/days/1/comments/c_bob': oldComment('bob'),
  }),
);

const members = ['alice', 'bob', 'carol', 'gina'];
const outsiders = ['dave', 'erin', 'frank', 'ivan'];

describe('groups/{gid} get', () => {
  it('members can read their group', async () => {
    for (const u of members) await assertSucceeds(getDoc(doc(as(u), 'groups/g1')));
  });
  it('members of the church can read a group that is listed there', async () => {
    await assertSucceeds(getDoc(doc(as('erin'), 'groups/g1')));
    await assertSucceeds(getDoc(doc(as('frank'), 'groups/g1')));
  });
  it('church members cannot read an unlisted group of their church', async () => {
    await assertFails(getDoc(doc(as('erin'), 'groups/g3')));
    await assertFails(getDoc(doc(as('alice'), 'groups/g3')));
  });
  it('the admin of a church can read a group that has asked to join it; ordinary church members cannot', async () => {
    await assertSucceeds(getDoc(doc(as('frank'), 'groups/g2')));
    await assertFails(getDoc(doc(as('erin'), 'groups/g2')));
    await assertFails(getDoc(doc(as('alice'), 'groups/g2')));
  });
  it('strangers and visitors cannot read a group', async () => {
    await assertFails(getDoc(doc(as('dave'), 'groups/g1')));
    await assertFails(getDoc(doc(as('ivan'), 'groups/g1')));
    await assertFails(getDoc(doc(anon(), 'groups/g1')));
    await assertFails(getDoc(doc(as('bob'), 'groups/g2')));
  });
  it('a listed flag without a church opens nothing', async () => {
    await seedOne('groups/g9', group('dave', { listedInChurch: true, churchId: null }));
    await assertFails(getDoc(doc(as('erin'), 'groups/g9')));
  });
  it('site admins can read any group', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'groups/g2')));
  });
});

describe('groups list', () => {
  const groups = (u: string) => collection(as(u), 'groups');
  it('church members list the groups listed in their church', async () => {
    for (const u of ['erin', 'alice', 'frank']) await assertSucceeds(getDocs(query(groups(u), where('churchId', '==', 'c1'), where('listedInChurch', '==', true))));
  });
  it('church admins list every group of their church, listed or not', async () => {
    await assertSucceeds(getDocs(query(groups('frank'), where('churchId', '==', 'c1'))));
  });
  it('ordinary members cannot list the unlisted groups of their church', async () => {
    await assertFails(getDocs(query(groups('erin'), where('churchId', '==', 'c1'))));
    await assertFails(getDocs(query(groups('erin'), where('churchId', '==', 'c1'), where('listedInChurch', '==', false))));
  });
  it('church admins list the groups waiting to join (churchPending)', async () => {
    await assertSucceeds(getDocs(query(groups('frank'), where('churchPending', '==', 'c1'))));
  });
  it('ordinary church members and outsiders cannot list pending groups', async () => {
    await assertFails(getDocs(query(groups('erin'), where('churchPending', '==', 'c1'))));
    await assertFails(getDocs(query(groups('alice'), where('churchPending', '==', 'c1'))));
    await assertFails(getDocs(query(groups('dave'), where('churchPending', '==', 'c1')))); // admin of another church
    await assertFails(getDocs(query(collection(anon(), 'groups'), where('churchPending', '==', 'c1'))));
  });
  it("an admin of one church cannot list another church's groups", async () => {
    await assertFails(getDocs(query(groups('dave'), where('churchId', '==', 'c1'))));
    await assertFails(getDocs(query(groups('dave'), where('churchId', '==', 'c1'), where('listedInChurch', '==', true))));
  });
  it('nobody can list all groups, or search them by owner or name', async () => {
    await assertFails(getDocs(groups('alice')));
    await assertFails(getDocs(query(groups('alice'), where('ownerUid', '==', 'alice'))));
    await assertFails(getDocs(query(groups('frank'), where('listedInChurch', '==', true))));
    await assertFails(getDocs(query(groups('alice'), where('name', '==', 'G2'))));
    await assertFails(getDocs(query(collection(anon(), 'groups'), where('churchId', '==', 'c1'), where('listedInChurch', '==', true))));
  });
});

describe('groups are written only by Functions', () => {
  it('nobody creates a group directly', async () => {
    await assertFails(setDoc(doc(as('alice'), 'groups/new'), group('alice')));
    await assertFails(addDoc(collection(as('alice'), 'groups'), group('alice')));
    await assertFails(setDoc(doc(anon(), 'groups/new'), group('ghost')));
  });
  it('the owner cannot edit XP, level, counts, church link, or ownership directly', async () => {
    const db = as('alice');
    await assertFails(updateDoc(doc(db, 'groups/g1'), { xp: 999999, level: 50 }));
    await assertFails(updateDoc(doc(db, 'groups/g1'), { memberCount: 100 }));
    await assertFails(updateDoc(doc(db, 'groups/g1'), { 'totals.streak': 365 }));
    await assertFails(updateDoc(doc(db, 'groups/g1'), { churchId: 'c2', listedInChurch: true }));
    await assertFails(updateDoc(doc(db, 'groups/g1'), { name: 'Renamed' }));
    await assertFails(deleteDoc(doc(db, 'groups/g1')));
  });
  it('members, outsiders, church admins, and site admins cannot write a group', async () => {
    await assertFails(updateDoc(doc(as('bob'), 'groups/g1'), { ownerUid: 'bob' }));
    await assertFails(updateDoc(doc(as('dave'), 'groups/g1'), { ownerUid: 'dave' }));
    await assertFails(updateDoc(doc(as('frank'), 'groups/g2'), { churchId: 'c1', churchPending: null })); // approving goes through a callable
    await assertFails(deleteDoc(doc(asAdmin(), 'groups/g1')));
  });
});

describe('groups/{gid}/members', () => {
  it('members can read the member list and their own membership', async () => {
    await assertSucceeds(getDocs(collection(as('bob'), 'groups/g1/members')));
    await assertSucceeds(getDoc(doc(as('bob'), 'groups/g1/members/bob')));
    await assertSucceeds(getDoc(doc(as('bob'), 'groups/g1/members/alice')));
    await assertSucceeds(getDocs(collection(asAdmin(), 'groups/g1/members')));
  });
  it('anyone can ask whether they themselves are a member (the answer is "no" rather than a refusal)', async () => {
    for (const u of outsiders) await assertSucceeds(getDoc(doc(as(u), `groups/g1/members/${u}`)));
    await assertFails(getDoc(doc(anon(), 'groups/g1/members/dave')));
  });
  it('non-members cannot see who is in a group, even one listed in their church', async () => {
    for (const u of outsiders) {
      await assertFails(getDocs(collection(as(u), 'groups/g1/members')));
      await assertFails(getDoc(doc(as(u), 'groups/g1/members/alice')));
    }
    await assertFails(getDocs(collection(anon(), 'groups/g1/members')));
  });
  it('nobody can add themselves, promote themselves, or remove others directly', async () => {
    await assertFails(setDoc(doc(as('dave'), 'groups/g1/members/dave'), member('dave', 'member')));
    await assertFails(setDoc(doc(as('dave'), 'groups/g1/members/dave'), member('dave', 'owner')));
    await assertFails(setDoc(doc(as('erin'), 'groups/g1/members/erin'), member('erin', 'member'))); // has a pending request
    await assertFails(updateDoc(doc(as('bob'), 'groups/g1/members/bob'), { role: 'owner' }));
    await assertFails(updateDoc(doc(as('gina'), 'groups/g1/members/gina'), { role: 'owner' }));
    await assertFails(deleteDoc(doc(as('alice'), 'groups/g1/members/bob')));
    await assertFails(deleteDoc(doc(as('bob'), 'groups/g1/members/bob')));
    await assertFails(setDoc(doc(asAdmin(), 'groups/g1/members/root'), member('root', 'owner')));
  });
});

describe('group feed, days, badges, and prayer index (members read; Functions write)', () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ['feed', 'p1', { postId: 'p2', authorUid: 'bob', createdAt: T0, pinned: true }],
    ['days', '2026-01-14', { date: '2026-01-14', activeCount: 4, memberCount: 4, xp: 4000, prayerXp: 0 }],
    ['badges', 'b1', { key: 'legend', title: 'Legends', detail: '', emoji: '🏆', earnedAt: T0 }],
    ['prayers', 'r1', { status: 'active', createdAt: T0, groupIds: ['g1'], churchIds: [], friends: false }],
  ];
  for (const [col, id, data] of cases) {
    it(`${col}: members can get and list`, async () => {
      for (const u of members) await assertSucceeds(getDoc(doc(as(u), `groups/g1/${col}/${id}`)));
      await assertSucceeds(getDocs(col === 'badges' ? collection(as('bob'), `groups/g1/${col}`) : query(collection(as('bob'), `groups/g1/${col}`), limit(20))));
    });
    it(`${col}: non-members cannot read`, async () => {
      for (const u of outsiders) {
        await assertFails(getDoc(doc(as(u), `groups/g1/${col}/${id}`)));
        await assertFails(getDocs(collection(as(u), `groups/g1/${col}`)));
      }
      await assertFails(getDoc(doc(anon(), `groups/g1/${col}/${id}`)));
      await assertFails(getDoc(doc(asAdmin(), `groups/g1/${col}/${id}`)));
    });
    it(`${col}: nobody can write`, async () => {
      for (const u of ['alice', 'gina', 'bob', 'dave']) {
        await assertFails(setDoc(doc(as(u), `groups/g1/${col}/${id}`), data));
        await assertFails(setDoc(doc(as(u), `groups/g1/${col}/new`), data));
        await assertFails(deleteDoc(doc(as(u), `groups/g1/${col}/${id}`)));
      }
      await assertFails(setDoc(doc(asAdmin(), `groups/g1/${col}/new`), data));
    });
  }
  it('app queries work for members', async () => {
    await assertSucceeds(getDocs(query(collection(as('bob'), 'groups/g1/feed'), orderBy('createdAt', 'desc'), limit(20))));
    await assertSucceeds(getDocs(query(collection(as('bob'), 'groups/g1/prayers'), orderBy('createdAt', 'desc'), limit(50))));
    await assertSucceeds(getDoc(doc(as('bob'), 'groups/g1/days/2026-01-15'))); // a day with no activity yet
  });
});

describe('groups/{gid}/internal (who was active) is never client-readable', () => {
  it('nobody can get or list it: not the owner, a leader, a member, a site admin, or a visitor', async () => {
    for (const db of [as('alice'), as('gina'), as('bob'), as('dave'), as('frank'), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'groups/g1/internal/2026-01-14')));
      await assertFails(getDoc(doc(db, 'groups/g1/internal/nt')));
      await assertFails(getDoc(doc(db, 'groups/g1/internal/2026-01-15'))); // not even a missing day
      await assertFails(getDocs(collection(db, 'groups/g1/internal')));
      await assertFails(getDocs(query(collection(db, 'groups/g1/internal'), where('activeUids', 'array-contains', 'bob'))));
    }
  });
  it('nobody can write it', async () => {
    for (const db of [as('alice'), as('gina'), as('bob'), asAdmin()]) {
      await assertFails(setDoc(doc(db, 'groups/g1/internal/2026-01-14'), { activeUids: ['alice', 'bob', 'carol', 'gina'] }));
      await assertFails(setDoc(doc(db, 'groups/g1/internal/2026-01-16'), { activeUids: [] }));
      await assertFails(deleteDoc(doc(db, 'groups/g1/internal/2026-01-14')));
    }
  });
});

describe('groups/{gid}/joinRequests', () => {
  it('the person who asked can read their own request, and can check before asking', async () => {
    await assertSucceeds(getDoc(doc(as('erin'), 'groups/g1/joinRequests/erin')));
    await assertSucceeds(getDoc(doc(as('frank'), 'groups/g1/joinRequests/frank'))); // none yet
  });
  it('owners and leaders can read and list requests', async () => {
    await assertSucceeds(getDocs(query(collection(as('alice'), 'groups/g1/joinRequests'), orderBy('createdAt', 'asc'))));
    await assertSucceeds(getDocs(query(collection(as('gina'), 'groups/g1/joinRequests'), orderBy('createdAt', 'asc'))));
    await assertSucceeds(getDoc(doc(as('gina'), 'groups/g1/joinRequests/erin')));
  });
  it('ordinary members and outsiders cannot see who asked to join', async () => {
    for (const u of ['bob', 'carol', 'dave', 'frank']) {
      await assertFails(getDoc(doc(as(u), 'groups/g1/joinRequests/erin')));
      await assertFails(getDocs(collection(as(u), 'groups/g1/joinRequests')));
    }
    await assertFails(getDocs(collection(as('erin'), 'groups/g1/joinRequests')));
    await assertFails(getDoc(doc(anon(), 'groups/g1/joinRequests/erin')));
  });
  it("a leader of one group cannot read another group's requests", async () => {
    await seedOne('groups/g2/joinRequests/ivan', { displayName: 'ivan', username: 'ivan', photoURL: null, createdAt: T0 });
    await assertFails(getDoc(doc(as('alice'), 'groups/g2/joinRequests/ivan')));
  });
  it('requests are made and answered only through Functions', async () => {
    await assertFails(setDoc(doc(as('ivan'), 'groups/g1/joinRequests/ivan'), { displayName: 'ivan', username: 'ivan', photoURL: null, createdAt: now() }));
    await assertFails(deleteDoc(doc(as('erin'), 'groups/g1/joinRequests/erin')));
    await assertFails(deleteDoc(doc(as('alice'), 'groups/g1/joinRequests/erin')));
    await assertFails(updateDoc(doc(as('alice'), 'groups/g1/joinRequests/erin'), { accepted: true }));
  });
});

describe('groups/{gid}/planRuns', () => {
  it('members read plan runs', async () => {
    await assertSucceeds(getDocs(collection(as('bob'), 'groups/g1/planRuns')));
    await assertSucceeds(getDoc(doc(as('carol'), 'groups/g1/planRuns/run1')));
  });
  it('non-members cannot', async () => {
    for (const u of outsiders) {
      await assertFails(getDoc(doc(as(u), 'groups/g1/planRuns/run1')));
      await assertFails(getDocs(collection(as(u), 'groups/g1/planRuns')));
    }
    await assertFails(getDoc(doc(asAdmin(), 'groups/g1/planRuns/run1')));
    await assertFails(getDoc(doc(anon(), 'groups/g1/planRuns/run1')));
  });
  it('nobody writes plan runs directly (no forged completion counts)', async () => {
    await assertFails(updateDoc(doc(as('alice'), 'groups/g1/planRuns/run1'), { finishedCount: 4, status: 'finished' }));
    await assertFails(updateDoc(doc(as('bob'), 'groups/g1/planRuns/run1'), { 'completedCounts.1': 4 }));
    await assertFails(setDoc(doc(as('alice'), 'groups/g1/planRuns/run2'), { planId: 'pl1', status: 'active', createdAt: now() }));
    await assertFails(deleteDoc(doc(as('alice'), 'groups/g1/planRuns/run1')));
  });
});

describe('plan-run day discussions: groups/{gid}/planRuns/{run}/days/{n}/comments', () => {
  const col = (u: string, n = 1) => collection(as(u), `groups/g1/planRuns/run1/days/${n}/comments`);
  it('members read and write the discussion', async () => {
    for (const u of members) {
      await assertSucceeds(getDocs(query(col(u), orderBy('createdAt', 'asc'), limit(200))));
      await assertSucceeds(addDoc(col(u), comment(u)));
    }
    await assertSucceeds(addDoc(col('bob', 2), comment('bob'))); // a day nobody has discussed yet
  });
  it('non-members can neither read nor write', async () => {
    for (const u of outsiders) {
      await assertFails(getDocs(col(u)));
      await assertFails(getDoc(doc(col(u), 'c_bob')));
      await assertFails(addDoc(col(u), comment(u)));
    }
    await assertFails(getDocs(collection(asAdmin(), 'groups/g1/planRuns/run1/days/1/comments')));
    await assertFails(getDocs(collection(anon(), 'groups/g1/planRuns/run1/days/1/comments')));
    await assertFails(addDoc(collection(anon(), 'groups/g1/planRuns/run1/days/1/comments'), comment('ghost')));
  });
  it('rejects forged or malformed comments', async () => {
    await assertFails(addDoc(col('bob'), comment('alice')));
    await assertFails(addDoc(col('bob'), comment('bob', { createdAt: T0 })));
    await assertFails(addDoc(col('bob'), comment('bob', { text: '' })));
    await assertFails(addDoc(col('bob'), comment('bob', { text: 'x'.repeat(1001) })));
    await assertFails(addDoc(col('bob'), comment('bob', { likes: 5 })));
  });
  it('the commenter edits and deletes their own; nobody else does', async () => {
    await assertFails(updateDoc(doc(col('alice'), 'c_bob'), { text: 'Rewritten', editedAt: now() }));
    await assertFails(deleteDoc(doc(col('gina'), 'c_bob')));
    await assertFails(updateDoc(doc(col('bob'), 'c_bob'), { text: 'Edited', editedAt: now(), authorName: 'Alice' }));
    await assertSucceeds(updateDoc(doc(col('bob'), 'c_bob'), { text: 'Edited', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('bob'), 'c_bob')));
  });
  it('someone removed from the group cannot keep editing there, but can delete their comment', async () => {
    await seedOne('groups/g1/planRuns/run1/days/1/comments/c_dave', oldComment('dave'));
    await assertFails(updateDoc(doc(col('dave'), 'c_dave'), { text: 'Still here', editedAt: now() }));
    await assertSucceeds(deleteDoc(doc(col('dave'), 'c_dave')));
  });
  it('the day document itself and other paths under a run are closed', async () => {
    await assertFails(setDoc(doc(as('bob'), 'groups/g1/planRuns/run1/days/1'), { done: true }));
    await assertFails(getDoc(doc(as('bob'), 'groups/g1/planRuns/run1/days/1')));
  });
});

describe('default deny under groups', () => {
  it('an unknown subcollection is closed', async () => {
    await seedOne('groups/g1/secrets/s1', { x: 1 });
    await assertFails(getDoc(doc(as('alice'), 'groups/g1/secrets/s1')));
    await assertFails(setDoc(doc(as('alice'), 'groups/g1/secrets/s2'), { x: 1 }));
  });
});
