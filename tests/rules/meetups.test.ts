/**
 * Meetups (groups/{gid}/meetups and the replies under each) are readable by members of the group and written only
 * by Functions. A group's feed can be listed by kind, for the discussions filter, by members only.
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { Timestamp, collection, deleteDoc, doc, getDoc, getDocs, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, resetWorld, setupEnv, teardownEnv } from './helpers';

const meetup = (by: string) => ({ title: 'Thursday study', kind: 'in_person', place: 'Hall', note: '', startsAt: T0, createdBy: by, createdByName: by, goingCount: 1, noCount: 0, remindAt: null, createdAt: T0, updatedAt: T0 });
const reply = (status: string) => ({ status, displayName: 'x', photoURL: null, updatedAt: T0 });

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    // g1: alice owner, gina leader, bob and carol members.
    'groups/g1/meetups/m1': meetup('bob'),
    'groups/g1/meetups/m1/rsvps/bob': reply('going'),
    'groups/g1/meetups/m1/rsvps/alice': reply('no'),
    'groups/g1/feed/p1': { postId: 'p1', kind: 'discussion', authorUid: 'bob', createdAt: T0, groupIds: ['g1'], churchIds: [], friends: false },
  }),
);

const members = ['alice', 'gina', 'bob', 'carol'];
const outsiders = ['dave', 'erin', 'frank', 'ivan'];

describe('meetups', () => {
  it('members read a meetup, the list the app asks for, and who is coming', async () => {
    for (const u of members) {
      await assertSucceeds(getDoc(doc(as(u), 'groups/g1/meetups/m1')));
      await assertSucceeds(getDocs(query(collection(as(u), 'groups/g1/meetups'), where('startsAt', '>=', Timestamp.fromMillis(0)), orderBy('startsAt', 'asc'))));
      await assertSucceeds(getDocs(collection(as(u), 'groups/g1/meetups/m1/rsvps')));
      await assertSucceeds(getDoc(doc(as(u), 'groups/g1/meetups/m1/rsvps/alice')));
    }
  });
  it('nobody outside the group reads any of it: strangers, church members, a site admin, a visitor', async () => {
    for (const db of [...outsiders.map((u) => as(u)), asAdmin(), anon()]) {
      await assertFails(getDoc(doc(db, 'groups/g1/meetups/m1')));
      await assertFails(getDocs(collection(db, 'groups/g1/meetups')));
      await assertFails(getDocs(collection(db, 'groups/g1/meetups/m1/rsvps')));
      await assertFails(getDoc(doc(db, 'groups/g1/meetups/m1/rsvps/bob')));
    }
  });
  it('no client writes a meetup or a reply, not the planner, the owner, or the person replying', async () => {
    for (const u of [...members, 'dave']) {
      const db = as(u);
      await assertFails(setDoc(doc(db, 'groups/g1/meetups/new'), meetup(u)));
      await assertFails(updateDoc(doc(db, 'groups/g1/meetups/m1'), { title: 'Changed' }));
      await assertFails(updateDoc(doc(db, 'groups/g1/meetups/m1'), { goingCount: 99 }));
      await assertFails(deleteDoc(doc(db, 'groups/g1/meetups/m1')));
      await assertFails(setDoc(doc(db, `groups/g1/meetups/m1/rsvps/${u}`), reply('going')));
      await assertFails(deleteDoc(doc(db, 'groups/g1/meetups/m1/rsvps/bob')));
    }
    await assertFails(setDoc(doc(asAdmin(), 'groups/g1/meetups/new'), meetup('root')));
  });
});

describe('the discussions filter on a group feed', () => {
  const discussions = (u: string) => query(collection(as(u), 'groups/g1/feed'), where('kind', '==', 'discussion'), orderBy('createdAt', 'desc'));
  it('works for members and for nobody else, and the feed stays read-only', async () => {
    for (const u of members) await assertSucceeds(getDocs(discussions(u)));
    for (const u of outsiders) await assertFails(getDocs(discussions(u)));
    await assertFails(getDocs(query(collection(anon(), 'groups/g1/feed'), where('kind', '==', 'discussion'))));
    await assertFails(setDoc(doc(as('bob'), 'groups/g1/feed/p2'), { postId: 'p2', kind: 'discussion', authorUid: 'bob', createdAt: T0 }));
    await assertFails(updateDoc(doc(as('bob'), 'groups/g1/feed/p1'), { kind: 'text' }));
  });
});
