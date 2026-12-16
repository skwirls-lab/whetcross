/**
 * Open accountability: groups/{gid}/memberDays (each member's day: read, minutes, chapters) is readable by members
 * of the group only while the group's owner has it switched on, and is written only by Functions. The switch itself
 * is not client-writable. Groups that are off, or that predate the setting, show nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, deleteDoc, doc, documentId, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, group, member, removeOne, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

const day = (uid: string, date: string) => ({ uid, date, read: true, minutes: 15, chapters: 2, sessions: 1, updatedAt: T0 });

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    // g1 (alice owner, gina leader, bob and carol members) has it on.
    'groups/g1': group('alice', { name: 'G1', churchId: 'c1', listedInChurch: true, memberCount: 4, openAccountability: true, openAccountabilitySince: '2026-01-10' }),
    'groups/g1/memberDays/bob_2026-01-14': day('bob', '2026-01-14'),
    'groups/g1/memberDays/alice_2026-01-14': day('alice', '2026-01-14'),
    'groups/g1/internal/2026-01-14': { members: { bob: { active: true } } },
    // g2 (dave) predates the setting: no field at all. g3 (dave) has it explicitly off. Both hold a stray day.
    'groups/g2/memberDays/dave_2026-01-14': day('dave', '2026-01-14'),
    'groups/g3': group('dave', { name: 'G3', churchId: 'c1', listedInChurch: false, openAccountability: false, openAccountabilitySince: null }),
    'groups/g3/memberDays/dave_2026-01-14': day('dave', '2026-01-14'),
  }),
);

const members = ['alice', 'gina', 'bob', 'carol'];
const outsiders = ['dave', 'erin', 'frank', 'ivan'];
const days = (u: string, g = 'g1') => collection(as(u), `groups/${g}/memberDays`);

describe('memberDays while open accountability is on', () => {
  it('every member can read every member\'s day, their own included', async () => {
    for (const u of members) {
      await assertSucceeds(getDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14')));
      await assertSucceeds(getDoc(doc(as(u), 'groups/g1/memberDays/alice_2026-01-14')));
      await assertSucceeds(getDoc(doc(as(u), 'groups/g1/memberDays/carol_2026-01-15'))); // a day with nothing logged
    }
  });
  it('the app\'s queries work for members: the last week, and one member\'s days by id range', async () => {
    await assertSucceeds(getDocs(query(days('bob'), where('date', '>=', '2026-01-08'))));
    await assertSucceeds(getDocs(query(days('carol'), where(documentId(), '>=', 'bob_2026-01-01'), where(documentId(), '<=', 'bob_2026-01-14'))));
    await assertSucceeds(getDocs(days('gina')));
  });
  it('non-members cannot read: strangers, members of the group\'s church, its admin, a site admin, a visitor', async () => {
    for (const u of outsiders) {
      await assertFails(getDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14')));
      await assertFails(getDocs(days(u)));
      await assertFails(getDocs(query(days(u), where('date', '>=', '2026-01-08'))));
      await assertFails(getDocs(query(days(u), where('uid', '==', u))));
    }
    await assertFails(getDoc(doc(asAdmin(), 'groups/g1/memberDays/bob_2026-01-14')));
    await assertFails(getDocs(collection(asAdmin(), 'groups/g1/memberDays')));
    await assertFails(getDoc(doc(anon(), 'groups/g1/memberDays/bob_2026-01-14')));
    await assertFails(getDocs(collection(anon(), 'groups/g1/memberDays')));
  });
  it('someone removed from the group can no longer read, not even their own days', async () => {
    await assertSucceeds(getDoc(doc(as('carol'), 'groups/g1/memberDays/bob_2026-01-14')));
    await removeOne('groups/g1/members/carol');
    await assertFails(getDoc(doc(as('carol'), 'groups/g1/memberDays/bob_2026-01-14')));
    await assertFails(getDoc(doc(as('carol'), 'groups/g1/memberDays/carol_2026-01-14')));
    await assertFails(getDocs(days('carol')));
    await assertFails(getDocs(query(days('carol'), where('uid', '==', 'carol'))));
  });
  it('being a member of one open group opens no other group', async () => {
    await seedOne('groups/g9', group('dave', { openAccountability: true, openAccountabilitySince: '2026-01-10' }));
    await seedOne('groups/g9/members/dave', member('dave', 'owner'));
    await seedOne('groups/g9/memberDays/dave_2026-01-14', day('dave', '2026-01-14'));
    await assertSucceeds(getDoc(doc(as('dave'), 'groups/g9/memberDays/dave_2026-01-14')));
    await assertFails(getDoc(doc(as('alice'), 'groups/g9/memberDays/dave_2026-01-14')));
    await assertFails(getDocs(days('bob', 'g9')));
  });
  it('who was active (internal) stays closed to everyone, on or not', async () => {
    for (const db of [as('alice'), as('gina'), as('bob'), asAdmin()]) {
      await assertFails(getDoc(doc(db, 'groups/g1/internal/2026-01-14')));
      await assertFails(getDocs(collection(db, 'groups/g1/internal')));
    }
  });
});

describe('memberDays while it is off', () => {
  it('a group that predates the setting shows nothing, even to its owner, even if a document exists', async () => {
    await assertFails(getDoc(doc(as('dave'), 'groups/g2/memberDays/dave_2026-01-14')));
    await assertFails(getDocs(days('dave', 'g2')));
    await assertFails(getDocs(query(days('dave', 'g2'), where('date', '>=', '2026-01-08'))));
  });
  it('a group with it explicitly off shows nothing', async () => {
    await assertFails(getDoc(doc(as('dave'), 'groups/g3/memberDays/dave_2026-01-14')));
    await assertFails(getDocs(days('dave', 'g3')));
    await assertFails(getDoc(doc(asAdmin(), 'groups/g3/memberDays/dave_2026-01-14')));
  });
  it('switching off closes it at once for every member, and switching on opens it', async () => {
    await assertSucceeds(getDocs(days('bob')));
    await seedOne('groups/g1', group('alice', { name: 'G1', churchId: 'c1', listedInChurch: true, memberCount: 4, openAccountability: false, openAccountabilitySince: null }));
    for (const u of members) {
      await assertFails(getDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14')));
      await assertFails(getDocs(days(u)));
    }
    await seedOne('groups/g1', group('alice', { name: 'G1', churchId: 'c1', listedInChurch: true, memberCount: 4, openAccountability: true, openAccountabilitySince: '2026-01-15' }));
    await assertSucceeds(getDocs(days('bob')));
  });
  it('only the value true opens it', async () => {
    for (const v of ['true', 1, null, { on: true }]) {
      await seedOne('groups/g3', group('dave', { openAccountability: v, openAccountabilitySince: '2026-01-10' }));
      await assertFails(getDoc(doc(as('dave'), 'groups/g3/memberDays/dave_2026-01-14')));
    }
  });
});

describe('memberDays are written only by Functions', () => {
  it('nobody creates, changes, or deletes a day: not the owner, a leader, the member it is about, or a site admin', async () => {
    for (const u of ['alice', 'gina', 'bob', 'dave']) {
      await assertFails(setDoc(doc(as(u), `groups/g1/memberDays/${u}_2026-01-15`), day(u, '2026-01-15')));
      await assertFails(setDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14'), day('bob', '2026-01-14')));
      await assertFails(updateDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14'), { minutes: 600 }));
      await assertFails(updateDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14'), { read: false }));
      await assertFails(deleteDoc(doc(as(u), 'groups/g1/memberDays/bob_2026-01-14')));
    }
    await assertFails(setDoc(doc(asAdmin(), 'groups/g1/memberDays/root_2026-01-15'), day('root', '2026-01-15')));
    await assertFails(deleteDoc(doc(asAdmin(), 'groups/g1/memberDays/bob_2026-01-14')));
    await assertFails(setDoc(doc(as('dave'), 'groups/g2/memberDays/dave_2026-01-15'), day('dave', '2026-01-15')));
  });
});

describe('the switch is not client-writable', () => {
  it('nobody turns it on directly: not the owner of a group that is off, a leader, a member, or a site admin', async () => {
    await assertFails(updateDoc(doc(as('dave'), 'groups/g2'), { openAccountability: true }));
    await assertFails(updateDoc(doc(as('dave'), 'groups/g2'), { openAccountability: true, openAccountabilitySince: '2026-01-01' }));
    await assertFails(updateDoc(doc(as('dave'), 'groups/g3'), { openAccountability: true }));
    await assertFails(updateDoc(doc(asAdmin(), 'groups/g2'), { openAccountability: true }));
    await assertFails(updateDoc(doc(as('erin'), 'groups/g1'), { openAccountability: false }));
  });
  it('nobody turns it off or moves its date directly', async () => {
    for (const u of ['alice', 'gina', 'bob']) {
      await assertFails(updateDoc(doc(as(u), 'groups/g1'), { openAccountability: false }));
      await assertFails(updateDoc(doc(as(u), 'groups/g1'), { openAccountabilitySince: '2025-01-01' }));
      await assertFails(updateDoc(doc(as(u), 'groups/g1'), { openAccountabilitySince: null }));
    }
  });
  it('nobody creates a group with it on directly', async () => {
    await assertFails(setDoc(doc(as('ivan'), 'groups/new'), group('ivan', { openAccountability: true, openAccountabilitySince: '2026-01-01' })));
  });
});
