import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { T0, anon, as, asAdmin, assertFails, assertSucceeds, expectAll, now, plan, resetWorld, seedOne, setupEnv, teardownEnv } from './helpers';

beforeAll(setupEnv);
afterAll(teardownEnv);

const PLANS: Record<string, Record<string, unknown>> = {
  priv: plan('alice', { scope: 'private', liveRevision: 1 }),
  pub: plan('dave', { scope: 'public', status: 'published', listed: true, liveRevision: 2, latestRevision: 3 }), // revision 3 is in review
  hidden: plan('dave', { scope: 'public', status: 'in_review', listed: false, liveRevision: null }), // not yet through review
  pulled: plan('dave', { scope: 'public', status: 'unpublished', listed: false, liveRevision: 1 }), // taken down
  grp: plan('alice', { scope: 'group', groupId: 'g1', status: 'published', liveRevision: 1, latestRevision: 2 }),
  grpDraft: plan('alice', { scope: 'group', groupId: 'g1', liveRevision: null }),
  ch: plan('alice', { scope: 'church', churchId: 'c1', churchName: 'C1', status: 'published', liveRevision: 1, latestRevision: 2 }),
  chWait: plan('erin', { scope: 'church', churchId: 'c1', churchName: 'C1', status: 'in_review', liveRevision: null }), // waiting for the church admin
  builtin: plan(null, { scope: 'builtin', status: 'published', liveRevision: 1 }),
  // Revision 1 was published, revision 2 was rejected by a reviewer, revision 3 is live now.
  revised: plan('dave', { scope: 'public', status: 'published', listed: true, liveRevision: 3, latestRevision: 3 }),
};

/** Revisions that went through publishing carry the flag Functions set (publishRevision). */
const PUBLISHED: Record<string, number[]> = { pub: [1, 2], revised: [1, 3], grp: [1], ch: [1], priv: [1], pulled: [1], builtin: [1] };

beforeEach(() => {
  const docs: Record<string, Record<string, unknown>> = {};
  for (const [id, p] of Object.entries(PLANS)) {
    docs[`plans/${id}`] = p;
    for (const rev of [1, 2, 3]) {
      docs[`plans/${id}/revisions/${rev}`] = { number: rev, createdAt: T0, ...(PUBLISHED[id]?.includes(rev) ? { published: true } : {}) };
      docs[`plans/${id}/revisions/${rev}/days/1`] = { n: 1, title: 'Day one', passages: ['JHN.1'], blocks: [] };
    }
    docs[`plans/${id}/reviews/mech`] = { revision: 1, stage: 'mechanical', verdict: 'flag', categories: [], findings: [], summary: 'Fix day 2', model: null, createdAt: T0 };
    docs[`plans/${id}/reviews/ai`] = { revision: 1, stage: 'ai', verdict: 'flag', categories: ['doctrine'], findings: [], summary: 'Reviewer notes', model: 'm', createdAt: T0 };
    docs[`plans/${id}/reviews/err`] = { revision: 1, stage: 'error', verdict: 'error', categories: [], findings: [], summary: 'Timeout', model: 'm', createdAt: T0 };
  }
  docs['plans/pub/revisions/draft'] = { number: null, createdAt: T0 }; // an id that is not a number
  docs['plans/pub/internal/moderation'] = { needsHuman: true, decidedRevision: 1 };
  return resetWorld(docs);
});

const everyone = ['alice', 'bob', 'carol', 'gina', 'ivan', 'dave', 'erin', 'frank'];
const readers: Record<string, string[]> = {
  priv: ['alice'],
  pub: everyone,
  hidden: ['dave'],
  pulled: ['dave'],
  grp: ['alice', 'bob', 'carol', 'gina'],
  grpDraft: ['alice'],
  ch: ['alice', 'erin', 'frank'],
  chWait: ['erin', 'frank'], // author, and the church admin who must approve it
  builtin: [],
  revised: everyone,
};

describe('plans/{id} get', () => {
  for (const id of Object.keys(PLANS)) {
    it(`${id}: readable by ${readers[id]!.join(', ') || 'no ordinary user'}`, async () => {
      for (const u of everyone) {
        const req = getDoc(doc(as(u), `plans/${id}`));
        await (readers[id]!.includes(u) ? assertSucceeds(req) : assertFails(req));
      }
      await assertFails(getDoc(doc(anon(), `plans/${id}`)));
      await assertSucceeds(getDoc(doc(asAdmin(), `plans/${id}`)));
    });
  }
});

describe('plans list', () => {
  const plans = (u: string) => collection(as(u), 'plans');
  const groupLive = (u: string, g = 'g1') => query(plans(u), where('scope', '==', 'group'), where('groupId', '==', g), where('liveRevision', '>', 0));
  const churchLive = (u: string, c = 'c1') => query(plans(u), where('scope', '==', 'church'), where('churchId', '==', c), where('liveRevision', '>', 0));
  const churchAll = (u: string, c = 'c1') => query(plans(u), where('scope', '==', 'church'), where('churchId', '==', c));

  it('authors list their own plans', async () => {
    await assertSucceeds(getDocs(query(plans('alice'), where('authorUid', '==', 'alice'))));
  });
  it("nobody lists another author's plans", async () => {
    await assertFails(getDocs(query(plans('bob'), where('authorUid', '==', 'alice'))));
    await assertFails(getDocs(query(plans('alice'), where('authorUid', '==', 'dave'))));
  });
  it('anyone signed in lists the public library', async () => {
    for (const u of ['alice', 'ivan']) await assertSucceeds(getDocs(query(plans(u), where('scope', '==', 'public'), where('listed', '==', true))));
    await assertSucceeds(getDocs(query(plans('ivan'), where('scope', '==', 'public'), where('listed', '==', true), limit(300))));
  });
  it('public plans that are not listed cannot be listed', async () => {
    await assertFails(getDocs(query(plans('ivan'), where('scope', '==', 'public'))));
    await assertFails(getDocs(query(plans('ivan'), where('scope', '==', 'public'), where('listed', '==', false))));
    await assertFails(getDocs(query(plans('ivan'), where('listed', '==', true))));
    await assertFails(getDocs(query(plans('ivan'), where('status', '==', 'in_review'))));
  });
  it('group members list the live plans shared with their group', async () => {
    for (const u of ['alice', 'bob', 'carol', 'gina']) await assertSucceeds(getDocs(groupLive(u)));
  });
  it('without the liveRevision filter the group query is refused, so drafts never leak', async () => {
    await assertFails(getDocs(query(plans('bob'), where('scope', '==', 'group'), where('groupId', '==', 'g1'))));
    await assertFails(getDocs(query(plans('bob'), where('groupId', '==', 'g1'))));
    await assertFails(getDocs(query(plans('bob'), where('scope', '==', 'group'), where('groupId', '==', 'g1'), where('liveRevision', '==', null))));
  });
  it("non-members cannot list a group's plans", async () => {
    for (const u of ['dave', 'erin', 'frank', 'ivan']) await assertFails(getDocs(groupLive(u)));
    await assertFails(getDocs(groupLive('bob', 'g2')));
    await assertFails(getDocs(query(collection(anon(), 'plans'), where('scope', '==', 'group'), where('groupId', '==', 'g1'), where('liveRevision', '>', 0))));
  });
  it('church members list the live plans of their church', async () => {
    for (const u of ['alice', 'erin', 'frank']) await assertSucceeds(getDocs(churchLive(u)));
  });
  it('church admins list every plan of their church, including those waiting for approval', async () => {
    await assertSucceeds(getDocs(churchAll('frank')));
  });
  it('ordinary church members cannot list plans that are not live', async () => {
    await assertFails(getDocs(churchAll('erin')));
    await assertFails(getDocs(churchAll('alice')));
  });
  it("non-members and other churches' admins cannot list a church's plans", async () => {
    for (const u of ['bob', 'ivan', 'dave']) {
      await assertFails(getDocs(churchLive(u)));
      await assertFails(getDocs(churchAll(u)));
    }
  });
  it('nobody but a site admin lists all plans', async () => {
    await assertFails(getDocs(plans('alice')));
    await assertFails(getDocs(query(plans('alice'), where('scope', '==', 'builtin'))));
    await assertFails(getDocs(query(plans('alice'), where('scope', '==', 'private'))));
    await assertFails(getDocs(collection(anon(), 'plans')));
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'plans'), limit(50))));
  });
});

describe('plans are written only by Functions', () => {
  it('an author cannot publish, list, feature, or re-scope their plan directly', async () => {
    const db = as('dave');
    await assertFails(updateDoc(doc(db, 'plans/hidden'), { listed: true, status: 'published', liveRevision: 1 }));
    await assertFails(updateDoc(doc(db, 'plans/pub'), { liveRevision: 3 })); // skipping review
    await assertFails(updateDoc(doc(db, 'plans/pub'), { featured: true, usedBy: 100000 }));
    await assertFails(updateDoc(doc(db, 'plans/pub'), { title: 'New title' }));
    await assertFails(deleteDoc(doc(db, 'plans/pub')));
    await assertFails(setDoc(doc(db, 'plans/new'), plan('dave', { scope: 'public', listed: true, liveRevision: 1 })));
  });
  it('readers, church admins, and site admins cannot write plans', async () => {
    await assertFails(updateDoc(doc(as('bob'), 'plans/grp'), { authorUid: 'bob' }));
    await assertFails(updateDoc(doc(as('frank'), 'plans/chWait'), { status: 'published', liveRevision: 1 })); // approving goes through a callable
    await assertFails(updateDoc(doc(asAdmin(), 'plans/hidden'), { listed: true }));
    await assertFails(setDoc(doc(anon(), 'plans/new'), plan(null)));
  });
});

describe('plans/{id}/revisions/{rev} and its days', () => {
  const rev = (u: string, id: string, n: number | string) => getDoc(doc(as(u), `plans/${id}/revisions/${n}`));
  const days = (u: string, id: string, n: number | string) => getDocs(collection(as(u), `plans/${id}/revisions/${n}/days`));
  const both = (ok: boolean, u: string, id: string, n: number | string) =>
    expectAll(ok, () => rev(u, id, n), () => days(u, id, n), () => getDoc(doc(as(u), `plans/${id}/revisions/${n}/days/1`)));

  it('a reader of a public plan reads the live revision and earlier ones that were published', async () => {
    await both(true, 'ivan', 'pub', 1);
    await both(true, 'ivan', 'pub', 2);
    await both(true, 'ivan', 'revised', 3);
    await both(true, 'ivan', 'revised', 1); // someone still part-way through the earlier published revision
  });
  it('a revision that was rejected is not readable just because a later one went live', async () => {
    await both(false, 'ivan', 'revised', 2);
    await both(false, 'alice', 'revised', 2);
    await both(true, 'dave', 'revised', 2); // its author
    await assertSucceeds(getDoc(doc(asAdmin(), 'plans/revised/revisions/2')));
  });
  it('the live revision is readable even without the published flag (older data)', async () => {
    await seedOne('plans/revised/revisions/3', { number: 3, createdAt: T0 });
    await both(true, 'ivan', 'revised', 3);
  });
  it('a reader cannot read a revision newer than the live one (unreviewed content)', async () => {
    await both(false, 'ivan', 'pub', 3);
    await both(false, 'alice', 'pub', 3);
    await both(false, 'ivan', 'pub', 'draft');
  });
  it('the author and site admins read every revision', async () => {
    await both(true, 'dave', 'pub', 3);
    await both(true, 'dave', 'hidden', 1);
    await assertSucceeds(getDoc(doc(asAdmin(), 'plans/pub/revisions/3')));
    await assertSucceeds(getDocs(collection(asAdmin(), 'plans/hidden/revisions/1/days')));
  });
  it('visitors read nothing', async () => {
    await assertFails(getDoc(doc(anon(), 'plans/pub/revisions/1')));
    await assertFails(getDocs(collection(anon(), 'plans/pub/revisions/1/days')));
  });
  it('plans that are private, in review, or taken down keep their content to the author', async () => {
    for (const id of ['priv', 'hidden', 'pulled', 'grpDraft', 'builtin']) for (const u of ['bob', 'ivan', 'frank']) await both(false, u, id, 1);
  });
  it('group plan: members read up to the live revision; non-members read nothing', async () => {
    await both(true, 'bob', 'grp', 1);
    await both(false, 'bob', 'grp', 2);
    await both(true, 'alice', 'grp', 2); // author
    for (const u of ['dave', 'erin', 'frank', 'ivan']) await both(false, u, 'grp', 1);
  });
  it('church plan: members read up to the live revision; the church admin reads pending revisions too', async () => {
    await both(true, 'erin', 'ch', 1);
    await both(false, 'erin', 'ch', 2);
    await both(true, 'frank', 'ch', 2);
    await both(true, 'frank', 'chWait', 1);
    await both(false, 'alice', 'chWait', 1); // ordinary member, plan not live
    for (const u of ['bob', 'dave', 'ivan']) await both(false, u, 'ch', 1);
    await both(false, 'dave', 'chWait', 1); // admin of a different church
  });
  it('listing all revisions of a plan is refused to readers', async () => {
    await assertFails(getDocs(collection(as('ivan'), 'plans/pub/revisions')));
    await assertSucceeds(getDocs(collection(as('dave'), 'plans/pub/revisions')));
  });
  it('nobody writes revisions or days directly, not even the author', async () => {
    for (const db of [as('dave'), as('ivan'), asAdmin()]) {
      await assertFails(setDoc(doc(db, 'plans/pub/revisions/2'), { number: 2, createdAt: now() }));
      await assertFails(setDoc(doc(db, 'plans/pub/revisions/4'), { number: 4, createdAt: now() }));
      await assertFails(setDoc(doc(db, 'plans/pub/revisions/2/days/1'), { n: 1, title: 'Swapped after review', passages: [], blocks: [] }));
      await assertFails(updateDoc(doc(db, 'plans/pub/revisions/2/days/1'), { title: 'Swapped after review' }));
      await assertFails(deleteDoc(doc(db, 'plans/pub/revisions/2/days/1')));
    }
  });
});

describe('plans/{id}/internal (what moderation remembers)', () => {
  it('nobody reads or writes it: not the author, not readers, not admins', async () => {
    for (const db of [as('dave'), as('ivan'), asAdmin()]) {
      await assertFails(getDoc(doc(db, 'plans/pub/internal/moderation')));
      await assertFails(getDocs(collection(db, 'plans/pub/internal')));
      await assertFails(setDoc(doc(db, 'plans/pub/internal/moderation'), { needsHuman: false }));
      await assertFails(deleteDoc(doc(db, 'plans/pub/internal/moderation')));
    }
  });
});

describe('plans/{id}/reviews', () => {
  const reviews = (u: string, id: string) => collection(as(u), `plans/${id}/reviews`);
  it('the author reads the mechanical notes, the way the app asks for them', async () => {
    await assertSucceeds(getDocs(query(reviews('dave', 'pub'), where('stage', '==', 'mechanical'))));
    await assertSucceeds(getDoc(doc(reviews('dave', 'pub'), 'mech')));
  });
  it("the author cannot read the reviewer's reports (stage other than mechanical)", async () => {
    await assertFails(getDoc(doc(reviews('dave', 'pub'), 'ai')));
    await assertFails(getDoc(doc(reviews('dave', 'pub'), 'err')));
    await assertFails(getDocs(reviews('dave', 'pub')));
    await assertFails(getDocs(query(reviews('dave', 'pub'), where('stage', '==', 'ai'))));
    await assertFails(getDocs(query(reviews('dave', 'pub'), where('stage', 'in', ['mechanical', 'ai']))));
    await assertFails(getDocs(query(reviews('dave', 'pub'), orderBy('createdAt', 'desc'), limit(6))));
  });
  it('readers who are not the author read no reviews at all', async () => {
    for (const u of ['ivan', 'alice']) {
      await assertFails(getDoc(doc(reviews(u, 'pub'), 'mech')));
      await assertFails(getDocs(query(reviews(u, 'pub'), where('stage', '==', 'mechanical'))));
    }
    await assertFails(getDoc(doc(reviews('bob', 'grp'), 'mech')));
    await assertFails(getDoc(doc(reviews('frank', 'chWait'), 'ai'))); // church admins approve, but the reports are for site admins
    await assertFails(getDoc(doc(collection(anon(), 'plans/pub/reviews'), 'mech')));
  });
  it('site admins read every report', async () => {
    await assertSucceeds(getDocs(query(collection(asAdmin(), 'plans/pub/reviews'), orderBy('createdAt', 'desc'), limit(6))));
    await assertSucceeds(getDoc(doc(asAdmin(), 'plans/pub/reviews/ai')));
  });
  it('nobody writes reviews (an author cannot pass their own plan)', async () => {
    const pass = { revision: 3, stage: 'ai', verdict: 'pass', categories: [], findings: [], summary: 'Fine', model: 'm', createdAt: now() };
    for (const db of [as('dave'), as('ivan'), asAdmin()]) {
      await assertFails(setDoc(doc(db, 'plans/pub/reviews/forged'), pass));
      await assertFails(updateDoc(doc(db, 'plans/pub/reviews/ai'), { verdict: 'pass' }));
      await assertFails(deleteDoc(doc(db, 'plans/pub/reviews/ai')));
    }
  });
});
