/**
 * Shared setup for the Firestore rules tests.
 *
 * The emulator's host and port come from FIRESTORE_EMULATOR_HOST, which `firebase emulators:exec` sets
 * (see `npm run test:rules`). Every test file gets the same small "world" of people, groups, and churches;
 * it is seeded with rules disabled, the way Functions (Admin SDK) would write it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Timestamp, doc, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';

export { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';

/**
 * Runs requests one at a time and expects each to be allowed (`ok`) or refused. Takes functions, not promises:
 * a request started early that is refused before anyone awaits it would surface as an unhandled rejection.
 */
export async function expectAll(ok: boolean, ...requests: (() => Promise<unknown>)[]) {
  const { assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing');
  for (const r of requests) await (ok ? assertSucceeds(r()) : assertFails(r()));
}

export const PROJECT_ID = 'demo-app';

let env: RulesTestEnvironment | undefined;

export async function setupEnv(): Promise<RulesTestEnvironment> {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(import.meta.dirname, '../../firestore.rules'), 'utf8') },
  });
  return env;
}

export async function teardownEnv() {
  await env?.cleanup();
  env = undefined;
}

const need = () => {
  if (!env) throw new Error('Call setupEnv() first');
  return env;
};

/** Firestore as a signed-in user. Site admins are recognised by the `admin: true` custom claim (see isAdmin() in the rules). */
export const as = (uid: string, claims: Record<string, unknown> = {}): Firestore => need().authenticatedContext(uid, { email_verified: true, ...claims }).firestore() as unknown as Firestore;
/** Signed in with a password account whose email address has not been verified yet. */
export const asUnverified = (uid: string): Firestore => as(uid, { email_verified: false });
export const asAdmin = (uid = 'root'): Firestore => as(uid, { admin: true });
export const anon = (): Firestore => need().unauthenticatedContext().firestore() as unknown as Firestore;

/** Writes documents the way Functions would: rules disabled. Keys are document paths. */
export async function seed(docs: Record<string, Record<string, unknown>>) {
  await need().withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    const entries = Object.entries(docs);
    for (let i = 0; i < entries.length; i += 400) {
      const batch = writeBatch(db);
      for (const [path, data] of entries.slice(i, i + 400)) batch.set(doc(db, path), data);
      await batch.commit();
    }
  });
}

/** Deletes a document the way Functions would: rules disabled. */
export async function removeOne(path: string) {
  const { deleteDoc } = await import('firebase/firestore');
  await need().withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore() as unknown as Firestore, path)));
}

export async function seedOne(path: string, data: Record<string, unknown>) {
  await need().withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore() as unknown as Firestore, path), data));
}

/** Today's date (UTC), which is what a session written now would carry. */
export const TODAY = new Date().toISOString().slice(0, 10);
export const dayOffset = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
export const T0 = Timestamp.fromMillis(Date.UTC(2026, 0, 15, 12));
export const now = serverTimestamp;
export const friendshipId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

// ---------- document factories (shapes follow packages/shared/src/types.ts) ----------

export const profile = (name: string, over: Record<string, unknown> = {}) => ({
  displayName: name,
  username: name,
  usernameLower: name.toLowerCase(),
  photoURL: null,
  bio: '',
  discoverable: true,
  showStatsToFriends: false,
  createdAt: T0,
  onboarded: true,
  ...over,
});

export const settings = (over: Record<string, unknown> = {}) => ({
  timeZone: 'America/Chicago',
  translation: 'BSB',
  autoLog: 'ask',
  minAutoLogSeconds: 60,
  defaultGroupIds: [],
  defaultShareFriends: false,
  shareDuration: true,
  shareTakeaway: false,
  countPrivateForGroups: true,
  aiUseHistory: false,
  notifications: { dailyReminder: true, reminderMinutes: 420, verseOfDay: false, planReminder: true, reactions: true, groupPosts: false, groupDigest: false, prayer: true, nudges: true, friends: true, groupProgress: true, groupTalk: true, partners: true, quietStart: null, quietEnd: null },
  reader: { fontSize: 18, font: 'serif', lineHeight: 1.6, theme: 'system', verseNumbers: true, versePerLine: false },
  ageConfirmedAt: T0,
  termsAcceptedAt: T0,
  ...over,
});

export const stats = () => ({ currentStreak: 3, longestStreak: 9, totalActiveDays: 20, graceBanked: 1, graceDays: [], lastActive: '2026-01-14', activeDays: ['2026-01-14'], totalSeconds: 9000, totalSessions: 20, totalChapters: 31, secondsByType: {}, secondsByHour: [] });

/** A session as the web app writes it (apps/web/src/features/sessions/api.ts). */
export const session = (uid: string, over: Record<string, unknown> = {}) => ({
  uid,
  type: 'bible',
  source: 'in_app',
  passages: ['JHN.3.16-JHN.3.21'],
  chapters: ['JHN.3'],
  durationSec: 600,
  startedAt: null,
  endedAt: null,
  localDate: TODAY,
  title: 'Evening reading',
  takeaway: '',
  groupIds: [],
  friends: false,
  share: { duration: true, passages: true, takeaway: false },
  auto: false,
  planRef: null,
  createdAt: now(),
  updatedAt: now(),
  ...over,
});

export const post = (authorUid: string | null, audience: { groupIds?: string[]; churchIds?: string[]; friends?: boolean } = {}, over: Record<string, unknown> = {}) => ({
  authorUid,
  authorName: authorUid ?? 'Someone',
  authorPhoto: null,
  kind: 'text',
  text: 'Grateful today.',
  groupIds: audience.groupIds ?? [],
  churchIds: audience.churchIds ?? [],
  friends: audience.friends ?? false,
  reactionCounts: {},
  commentCount: 0,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

export const prayer = (authorUid: string | null, audience: { groupIds?: string[]; churchIds?: string[]; friends?: boolean } = {}, over: Record<string, unknown> = {}) => ({
  authorUid,
  authorName: authorUid ?? 'Someone in this group',
  authorPhoto: null,
  anonymous: authorUid === null,
  text: 'Please pray for my family.',
  status: 'active',
  answeredNote: '',
  prayedCount: 0,
  commentCount: 0,
  groupIds: audience.groupIds ?? [],
  churchIds: audience.churchIds ?? [],
  friends: audience.friends ?? false,
  lastActivityAt: T0,
  createdAt: T0,
  ...over,
});

/** A comment as the web app writes it (apps/web/src/features/social/Comments.tsx). */
export const comment = (uid: string, over: Record<string, unknown> = {}) => ({ authorUid: uid, authorName: uid, authorPhoto: null, text: 'Praying with you.', createdAt: now(), editedAt: null, ...over });
/** A comment that already exists (seeded). */
export const oldComment = (uid: string, over: Record<string, unknown> = {}) => ({ ...comment(uid), createdAt: T0, ...over });

export const group = (ownerUid: string, over: Record<string, unknown> = {}) => ({
  name: 'Group',
  description: '',
  emoji: '📖',
  color: 'blue',
  timeZone: 'America/Chicago',
  churchId: null,
  churchPending: null,
  listedInChurch: false,
  approveJoins: true,
  inviteEnabled: true,
  ownerUid,
  memberCount: 1,
  xp: 0,
  level: 1,
  totals: { chapters: 0, seconds: 0, sessions: 0, prayers: 0, plansCompleted: 0, fullHouseDays: 0, streak: 0, bestStreak: 0, lastActiveDate: null },
  createdAt: T0,
  ...over,
});

export const member = (uid: string, role: string) => ({ role, displayName: uid, username: uid, photoURL: null, joinedAt: T0 });

export const church = (createdBy: string, over: Record<string, unknown> = {}) => ({
  name: 'Church',
  city: 'Springfield',
  description: '',
  emoji: '⛪',
  color: 'blue',
  statementOfFaith: '',
  verified: true,
  autoJoinFromGroups: false,
  inviteEnabled: true,
  memberCount: 1,
  groupCount: 0,
  totalXp: 0,
  activeThisWeek: 0,
  createdBy,
  createdAt: T0,
  ...over,
});

export const plan = (authorUid: string | null, over: Record<string, unknown> = {}) => ({
  title: 'Plan',
  description: '',
  emoji: '🌱',
  color: 'green',
  topics: [],
  authorUid,
  authorName: authorUid ?? 'A member',
  churchId: null,
  churchName: null,
  groupId: null,
  scope: 'private',
  status: 'draft',
  dayCount: 3,
  hasContent: true,
  liveRevision: null,
  latestRevision: 1,
  listed: false,
  featured: false,
  usedBy: 0,
  reportCount: 0,
  rejectionReason: '',
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

/**
 * The cast:
 *   alice  owner of g1, member of church c1; friends with bob, ivan, judy; has blocked carol; judy has blocked her
 *   bob    member of g1, friend of alice
 *   carol  member of g1, blocked by alice
 *   gina   leader of g1
 *   ivan   friend of alice, in no group or church
 *   judy   friend of alice on paper, but has blocked alice
 *   dave   stranger to alice: owner of g2 and g3, admin of church c2
 *   erin   member of church c1 (in no group)
 *   frank  admin of church c1
 *   root   site admin (custom claim), in nothing
 * Groups: g1 belongs to c1 and is listed there; g2 has asked to join c1 (churchPending); g3 belongs to c1 unlisted.
 */
export const PEOPLE = ['alice', 'bob', 'carol', 'gina', 'ivan', 'judy', 'dave', 'erin', 'frank', 'root'];

export function world(): Record<string, Record<string, unknown>> {
  const index: Record<string, { groupIds: string[]; churchIds: string[]; friendCount: number }> = {
    alice: { groupIds: ['g1'], churchIds: ['c1'], friendCount: 3 },
    bob: { groupIds: ['g1'], churchIds: [], friendCount: 1 },
    carol: { groupIds: ['g1'], churchIds: [], friendCount: 0 },
    gina: { groupIds: ['g1'], churchIds: [], friendCount: 0 },
    ivan: { groupIds: [], churchIds: [], friendCount: 1 },
    judy: { groupIds: [], churchIds: [], friendCount: 1 },
    dave: { groupIds: ['g2', 'g3'], churchIds: ['c2'], friendCount: 0 },
    erin: { groupIds: [], churchIds: ['c1'], friendCount: 0 },
    frank: { groupIds: [], churchIds: ['c1'], friendCount: 0 },
    root: { groupIds: [], churchIds: [], friendCount: 0 },
  };
  const docs: Record<string, Record<string, unknown>> = {};
  for (const u of PEOPLE) {
    docs[`users/${u}`] = profile(u);
    docs[`users/${u}/private/settings`] = settings();
    docs[`users/${u}/private/stats`] = stats();
    docs[`users/${u}/private/standing`] = { suspended: true, suspendedFromPublishing: true };
    docs[`users/${u}/private/coverage`] = { chapters: {}, lastRead: {}, booksCompleted: {}, bibleCompletions: [] };
    docs[`users/${u}/private/memberIndex`] = index[u]!;
  }
  for (const f of ['bob', 'ivan', 'judy']) docs[`friendships/${friendshipId('alice', f)}`] = { uids: ['alice', f].sort(), createdAt: T0 };
  docs['blocks/alice_carol'] = { blocker: 'alice', blocked: 'carol', createdAt: T0 };
  docs['blocks/judy_alice'] = { blocker: 'judy', blocked: 'alice', createdAt: T0 };

  docs['groups/g1'] = group('alice', { name: 'G1', churchId: 'c1', listedInChurch: true, memberCount: 4 });
  docs['groups/g1/members/alice'] = member('alice', 'owner');
  docs['groups/g1/members/bob'] = member('bob', 'member');
  docs['groups/g1/members/carol'] = member('carol', 'member');
  docs['groups/g1/members/gina'] = member('gina', 'leader');
  docs['groups/g2'] = group('dave', { name: 'G2', churchPending: 'c1' });
  docs['groups/g2/members/dave'] = member('dave', 'owner');
  docs['groups/g3'] = group('dave', { name: 'G3', churchId: 'c1', listedInChurch: false });
  docs['groups/g3/members/dave'] = member('dave', 'owner');

  for (const g of ['g1', 'g2', 'g3']) docs[`groups/${g}/private/invite`] = { code: `secret${g}`, updatedAt: T0 };
  for (const c of ['c1', 'c2']) docs[`churches/${c}/private/invite`] = { code: `secret${c}`, updatedAt: T0 };
  docs['churches/c1'] = church('frank', { name: 'C1', memberCount: 3 });
  docs['churches/c1/members/frank'] = member('frank', 'admin');
  docs['churches/c1/members/erin'] = member('erin', 'member');
  docs['churches/c1/members/alice'] = member('alice', 'member');
  docs['churches/c2'] = church('dave', { name: 'C2' });
  docs['churches/c2/members/dave'] = member('dave', 'admin');
  return docs;
}

export const seedWorld = (extra: Record<string, Record<string, unknown>> = {}) => seed({ ...world(), ...extra });

export async function resetWorld(extra: Record<string, Record<string, unknown>> = {}) {
  await need().clearFirestore();
  await seedWorld(extra);
}
