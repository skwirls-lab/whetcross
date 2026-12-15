/** Rules added after the backend audit: invite secrecy, session dates, verified email, and blocked profiles. */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { T0, anon, as, asAdmin, asUnverified, assertFails, assertSucceeds, comment, dayOffset, now, post, prayer, resetWorld, session, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);
beforeEach(() =>
  resetWorld({
    'sessions/old': session('alice', { createdAt: T0, updatedAt: T0, localDate: '2026-01-15' }),
    'posts/p1': post('alice', { groupIds: ['g1'] }),
    'posts/p1/reactions/gina': { type: 'heart', createdAt: T0 },
    'prayerRequests/r1': prayer('alice', { groupIds: ['g1'] }),
    'prayerRequests/r1/private/author': { uid: 'alice' },
    'churches/c1/announcements/a1': { authorUid: 'frank', authorName: 'frank', authorPhoto: null, text: 'Welcome', reactionCounts: {}, commentCount: 0, createdAt: T0 },
    'groups/g1/planRuns/run1': { planId: 'pl1', planTitle: 'Plan', planEmoji: '🌱', revision: 1, dayCount: 3, startDate: '2026-01-10', startedBy: 'alice', completedCounts: {}, finishedCount: 0, status: 'active', createdAt: T0 },
  }),
);

describe('invite codes', () => {
  it('a group invite code is readable by its owner, its leaders, and site admins only', async () => {
    for (const db of [as('alice'), as('gina'), asAdmin()]) await assertSucceeds(getDoc(doc(db, 'groups/g1/private/invite')));
    // Ordinary members, church members who can see the listed group, outsiders, and visitors cannot.
    for (const db of [as('bob'), as('carol'), as('erin'), as('frank'), as('dave'), as('ivan'), anon()]) await assertFails(getDoc(doc(db, 'groups/g1/private/invite')));
    await assertSucceeds(getDoc(doc(as('dave'), 'groups/g2/private/invite')));
    await assertFails(getDoc(doc(as('frank'), 'groups/g2/private/invite'))); // admin of the church g2 asked to join
  });
  it('a church invite code is readable by church admins and site admins only', async () => {
    for (const db of [as('frank'), asAdmin()]) await assertSucceeds(getDoc(doc(db, 'churches/c1/private/invite')));
    for (const db of [as('erin'), as('alice'), as('dave'), as('ivan'), anon()]) await assertFails(getDoc(doc(db, 'churches/c1/private/invite')));
  });
  it('nobody can list, write, or delete an invite document, and nothing else lives under private', async () => {
    for (const db of [as('alice'), as('gina'), asAdmin()]) {
      await assertFails(getDocs(collection(db, 'groups/g1/private')));
      await assertFails(setDoc(doc(db, 'groups/g1/private/invite'), { code: 'mine' }));
      await assertFails(updateDoc(doc(db, 'groups/g1/private/invite'), { code: 'mine' }));
      await assertFails(deleteDoc(doc(db, 'groups/g1/private/invite')));
      await assertFails(getDoc(doc(db, 'groups/g1/private/other')));
    }
    for (const db of [as('frank'), asAdmin()]) {
      await assertFails(getDocs(collection(db, 'churches/c1/private')));
      await assertFails(setDoc(doc(db, 'churches/c1/private/invite'), { code: 'mine' }));
      await assertFails(deleteDoc(doc(db, 'churches/c1/private/invite')));
    }
  });
});

describe('session dates and content', () => {
  const edit = (over: Record<string, unknown> = {}) => {
    const { createdAt: _drop, ...rest } = session('alice', over);
    return rest;
  };
  it('a new session may be dated from 31 days ago up to tomorrow', async () => {
    const db = as('alice');
    for (const n of [0, 1, -1, -2, -30, -31]) await assertSucceeds(setDoc(doc(db, `sessions/n${n + 40}`), session('alice', { localDate: dayOffset(n) })));
  });
  it('a new session may not be dated further ahead or further back than that', async () => {
    const db = as('alice');
    for (const d of [dayOffset(2), dayOffset(3), dayOffset(400), dayOffset(-33), dayOffset(-60), '2020-01-01', '2999-12-31']) await assertFails(setDoc(doc(db, 'sessions/far'), session('alice', { localDate: d })));
  });
  it('a date that does not exist or is not a date is refused', async () => {
    const db = as('alice');
    const year = dayOffset(0).slice(0, 4);
    for (const d of [`${year}-13-01`, `${year}-00-10`, `${year}-02-31`, 'yesterday', '', 20261215, null]) await assertFails(setDoc(doc(db, 'sessions/bad'), session('alice', { localDate: d })));
  });
  it('an old session can still be edited, but only moved to a date within the limits', async () => {
    const db = as('alice');
    await assertSucceeds(updateDoc(doc(db, 'sessions/old'), edit({ localDate: '2026-01-15', takeaway: 'Looking back' })));
    await assertSucceeds(updateDoc(doc(db, 'sessions/old'), edit({ localDate: dayOffset(-1) })));
    await assertFails(updateDoc(doc(db, 'sessions/old'), edit({ localDate: '2026-01-14' })));
    await assertFails(updateDoc(doc(db, 'sessions/old'), edit({ localDate: dayOffset(5) })));
  });
  it('a session needs a passage, some time, or a title', async () => {
    const db = as('alice');
    const empty = { passages: [], chapters: [], durationSec: null, title: '' };
    await assertFails(setDoc(doc(db, 'sessions/e1'), session('alice', empty)));
    await assertFails(setDoc(doc(db, 'sessions/e2'), session('alice', { ...empty, durationSec: 0 })));
    await assertFails(updateDoc(doc(db, 'sessions/old'), edit({ ...empty, localDate: '2026-01-15' })));
    await assertSucceeds(setDoc(doc(db, 'sessions/ok1'), session('alice', { ...empty, title: 'Prayer walk' })));
    await assertSucceeds(setDoc(doc(db, 'sessions/ok2'), session('alice', { ...empty, durationSec: 60 })));
    await assertSucceeds(setDoc(doc(db, 'sessions/ok3'), session('alice', { ...empty, passages: ['JHN.3.16-JHN.3.21'], chapters: ['JHN.3'] })));
  });
});

describe('verified email for comments and reactions', () => {
  const reaction = () => ({ type: 'pray', createdAt: now() });
  it('an unverified member can read but cannot comment anywhere', async () => {
    const db = asUnverified('bob');
    await assertSucceeds(getDoc(doc(db, 'posts/p1')));
    await assertFails(setDoc(doc(db, 'posts/p1/comments/c1'), comment('bob')));
    await assertFails(setDoc(doc(db, 'prayerRequests/r1/comments/c1'), comment('bob')));
    await assertFails(setDoc(doc(db, 'groups/g1/planRuns/run1/days/1/comments/c1'), comment('bob')));
    await assertFails(setDoc(doc(asUnverified('erin'), 'churches/c1/announcements/a1/comments/c1'), comment('erin')));
  });
  it('an unverified member cannot react to a post or an announcement', async () => {
    await assertFails(setDoc(doc(asUnverified('bob'), 'posts/p1/reactions/bob'), reaction()));
    await assertFails(setDoc(doc(asUnverified('erin'), 'churches/c1/announcements/a1/reactions/erin'), reaction()));
    // Nor change one they made before (for instance, when their address changed and is unverified again).
    await assertFails(setDoc(doc(asUnverified('gina'), 'posts/p1/reactions/gina'), reaction()));
    await assertSucceeds(deleteDoc(doc(asUnverified('gina'), 'posts/p1/reactions/gina')));
  });
  it('the same people can once verified', async () => {
    await assertSucceeds(setDoc(doc(as('bob'), 'posts/p1/comments/c1'), comment('bob')));
    await assertSucceeds(setDoc(doc(as('bob'), 'prayerRequests/r1/comments/c1'), comment('bob')));
    await assertSucceeds(setDoc(doc(as('bob'), 'groups/g1/planRuns/run1/days/1/comments/c1'), comment('bob')));
    await assertSucceeds(setDoc(doc(as('erin'), 'churches/c1/announcements/a1/comments/c1'), comment('erin')));
    await assertSucceeds(setDoc(doc(as('bob'), 'posts/p1/reactions/bob'), reaction()));
    await assertSucceeds(setDoc(doc(as('erin'), 'churches/c1/announcements/a1/reactions/erin'), reaction()));
  });
  it('a token with no email_verified claim counts as unverified', async () => {
    await assertFails(setDoc(doc(as('bob', { email_verified: undefined }), 'posts/p1/comments/c2'), comment('bob')));
    await assertFails(setDoc(doc(as('bob', { email_verified: 'true' }), 'posts/p1/reactions/bob'), reaction()));
  });
});

describe('profiles between people who have blocked each other', () => {
  it('neither side can open the other\'s profile', async () => {
    await assertFails(getDoc(doc(as('carol'), 'users/alice'))); // alice blocked carol
    await assertFails(getDoc(doc(as('alice'), 'users/carol')));
    await assertFails(getDoc(doc(as('alice'), 'users/judy'))); // judy blocked alice
    await assertFails(getDoc(doc(as('judy'), 'users/alice')));
  });
  it('everyone else still can, and people always see their own', async () => {
    for (const u of ['bob', 'ivan', 'dave', 'erin']) await assertSucceeds(getDoc(doc(as(u), 'users/alice')));
    for (const u of ['alice', 'carol', 'judy']) await assertSucceeds(getDoc(doc(as(u), `users/${u}`)));
    await assertSucceeds(getDoc(doc(as('carol'), 'users/bob')));
    await assertSucceeds(getDoc(doc(as('bob'), 'users/nobody'))); // a missing profile is simply missing
  });
  it('site admins are not affected by blocks, and visitors still see nothing', async () => {
    await assertSucceeds(getDoc(doc(asAdmin(), 'users/alice')));
    await assertSucceeds(getDoc(doc(asAdmin(), 'users/carol')));
    await assertFails(getDoc(doc(anon(), 'users/alice')));
  });
});
