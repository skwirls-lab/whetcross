/**
 * Demo data for local development: a few users, friendships, two groups (one with open accountability), a church,
 * sessions, a prayer request,
 * and a plan. Runs only against the emulators (it refuses otherwise) and goes through the real callables,
 * so everything the triggers derive (streaks, feeds, group XP) is produced the same way as in production.
 *
 * Sign in to any demo account with the password below.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { chaptersForPassages, toLocalDate } from '../packages/shared/src/index';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-app';
const FUNCTIONS = process.env.FUNCTIONS_EMULATOR_HOST || '127.0.0.1:5001';
export const DEMO_PASSWORD = 'password123';
const TZ = 'America/Chicago';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('seed: emulator hosts are not set. This script only runs against the emulators.');
  process.exit(1);
}

initializeApp({ projectId: PROJECT });
const auth = getAuth();
const db = getFirestore();

const USERS = [
  { key: 'admin', email: 'admin@example.com', name: 'Avery Admin', username: 'avery' },
  { key: 'ruth', email: 'ruth@example.com', name: 'Ruth Carter', username: 'ruthc' },
  { key: 'sam', email: 'sam@example.com', name: 'Sam Ortiz', username: 'samo' },
  { key: 'lydia', email: 'lydia@example.com', name: 'Lydia Park', username: 'lydiap' },
] as const;
type Key = (typeof USERS)[number]['key'];

const uids = {} as Record<Key, string>;
const tokens = {} as Record<Key, string>;

async function signIn(email: string): Promise<string> {
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_PASSWORD, returnSecureToken: true }),
  });
  const json = (await res.json()) as { idToken?: string };
  if (!json.idToken) throw new Error(`sign-in failed for ${email}`);
  return json.idToken;
}

async function api<T = unknown>(who: Key, action: string, data: unknown = {}): Promise<T> {
  const res = await fetch(`http://${FUNCTIONS}/${PROJECT}/us-central1/api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[who]}` },
    body: JSON.stringify({ data: { action, data } }),
  });
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(`${action} (${who}): ${json.error.message}`);
  return json.result as T;
}

const day = (offset: number) => toLocalDate(new Date(Date.now() - offset * 86_400_000), TZ);

async function logSession(who: Key, offset: number, passages: string[], minutes: number, opts: { takeaway?: string; groupIds?: string[]; friends?: boolean } = {}) {
  const ref = db.collection('sessions').doc(`seed_${who}_${offset}_${passages[0] ?? 'x'}`.replace(/[^\w-]/g, '_'));
  const at = Timestamp.fromMillis(Date.now() - offset * 86_400_000);
  await ref.set({
    uid: uids[who],
    type: 'bible',
    source: 'physical',
    passages,
    chapters: chaptersForPassages(passages),
    durationSec: minutes * 60,
    localDate: day(offset),
    title: '',
    takeaway: opts.takeaway ?? '',
    groupIds: opts.groupIds ?? [],
    friends: opts.friends ?? true,
    share: { duration: true, passages: true, takeaway: true },
    auto: false,
    startedAt: null,
    endedAt: null,
    planRef: null,
    createdAt: at,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

async function main() {
  if ((await db.doc('usernames/ruthc').get()).exists) {
    console.log('seed: demo data already present.');
    return;
  }
  for (const u of USERS) {
    const rec = await auth.createUser({ email: u.email, password: DEMO_PASSWORD, displayName: u.name, emailVerified: true });
    uids[u.key] = rec.uid;
    tokens[u.key] = await signIn(u.email);
    await api(u.key, 'completeOnboarding', {
      displayName: u.name,
      username: u.username,
      age13: true,
      acceptTerms: true,
      timeZone: TZ,
      translation: 'KJV',
      autoLog: 'ask',
      dailyReminder: false,
      reminderMinutes: 420,
    });
    await api(u.key, 'syncClaims').catch(() => {});
    tokens[u.key] = await signIn(u.email);
  }

  // Friends: Ruth with Sam and Lydia.
  for (const other of ['sam', 'lydia'] as const) {
    await api('ruth', 'sendFriendRequest', { uid: uids[other] });
    await api(other, 'respondFriendRequest', { from: uids.ruth, accept: true });
  }

  // A group with three members, joined through its invite link.
  const group = await api<{ id: string; inviteCode: string }>('ruth', 'createGroup', { name: 'Tuesday Morning Group', description: 'Reading through John together.', emoji: '🌅', color: 'amber', timeZone: TZ });
  // The code is not on the group document (members can read that); creating the group returns it.
  const invite = group.inviteCode;
  for (const other of ['sam', 'lydia'] as const) await api(other, 'joinByInvite', { code: invite });

  // An accountability pair: Ruth and Sam see each other's daily reading. Open accountability shows nothing from
  // before it was switched on or before a member joined, so for the demo both are moved back a few days here,
  // before any reading is logged; the session trigger then writes the member days as it would in production.
  const pair = await api<{ id: string; inviteCode: string }>('ruth', 'createGroup', { name: 'Ruth and Sam', description: 'Keeping each other in the Word, every day.', emoji: '🤝', color: 'sky', timeZone: TZ, openAccountability: true });
  await api('sam', 'joinByInvite', { code: pair.inviteCode, toldOpenAccountability: true });
  await db.doc(`groups/${pair.id}`).update({ openAccountabilitySince: day(5) });
  for (const who of ['ruth', 'sam'] as const) await db.doc(`groups/${pair.id}/members/${uids[who]}`).update({ joinedAt: Timestamp.fromMillis(Date.now() - 6 * 86_400_000) });

  // A church that the group belongs to.
  const church = await api<{ id: string }>('admin', 'createChurch', { name: 'Grace Community Church', description: 'A demo church.', city: 'Springfield', emoji: '⛪', color: 'stone' }).catch((e) => {
    console.warn(String(e));
    return null;
  });

  // Two weeks of reading for Ruth, a few days for the others.
  const john = (c: number) => `JHN.${c}.1-JHN.${c}.${[51, 25, 36, 54, 47, 71, 53, 59, 41, 42, 57, 50, 38, 31][c - 1]}`;
  for (let i = 13; i >= 0; i--) {
    if (i === 9) continue; // one missed day, covered by a grace day
    await logSession('ruth', i, [john(14 - i)], 12 + (i % 4) * 3, { groupIds: [group.id], takeaway: i === 0 ? 'Peace I leave with you. A good word for a busy week.' : '' });
  }
  for (const i of [3, 1, 0]) await logSession('sam', i, [`PSA.${23 + i}.1-PSA.${23 + i}.6`], 8, { groupIds: [group.id] });
  for (const i of [2, 0]) await logSession('lydia', i, [`ROM.${8 - i}.1-ROM.${8 - i}.25`], 15, { groupIds: [group.id], takeaway: i === 0 ? 'Nothing can separate us from the love of God.' : '' });

  await api('sam', 'createPrayer', { text: 'Please pray for my dad, who has surgery on Thursday.', audience: { groupIds: [group.id], churchIds: [], friends: true }, anonymous: false });
  await api('ruth', 'startPlan', { planId: 'b_gospels-30' });

  console.log(`seed: done. Sign in as ${USERS.map((u) => u.email).join(', ')} with password "${DEMO_PASSWORD}".`);
  console.log(`seed: group ${group.id}, open-accountability group ${pair.id}${church ? `, church ${church.id}` : ''}.`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error('seed failed:', e);
    process.exit(1);
  },
);
