/**
 * Deleting an account (§4.4), so that it always finishes. It is written down as a job before anything is touched, and
 * the sign-in and the profile go first: from then on nobody can get back into a half-deleted account. The rest is
 * swept step by step. A step that fails does not stop the others, and a job that was cut off or left something behind
 * is picked up again every hour until nothing is left. Every step can therefore be repeated.
 */
import { FieldPath } from 'firebase-admin/firestore';
import { auth, db, deleteQuery, deleteTree, friendUids, friendshipId, getMemberIndex, now, FieldValue, Timestamp } from './core';
import { clearJoinRequest, leaveGroupInternal } from './groups';
import { leaveChurchInternal } from './churches';
import { leaveRun } from './plans';
import { deletePrayerInternal, prayedMarkRef } from './prayer';

interface DeletionJob {
  keepPublicPlans: boolean;
  /** As they were at the start: the person's own index shrinks while the job runs. */
  groupIds: string[];
  churchIds: string[];
  requestedGroupIds: string[];
  attempts: number;
  startedAt: Timestamp;
  lastRunAt: Timestamp;
}

/** After this many tries the person's own records go regardless, and an administrator is told which step failed. */
const MAX_ATTEMPTS = 6;
/** A run still going cannot be older than this: the longest function stops after nine minutes. */
const RETRY_AFTER_MS = 15 * 60_000;
/** The person's own records that say where else to look. Kept until those places have been dealt with. */
const SIGNPOSTS = new Set(['prayerFeed', 'enrollments', 'reacted', 'prayedLog']);

const jobRef = (uid: string) => db.doc(`deletions/${uid}`);

export const isBeingDeleted = async (uid: string) => (await jobRef(uid).get()).exists;

/** Removes the sign-in. Already gone is fine; anything else is a failure to try again. */
const removeSignIn = (uid: string) =>
  auth.deleteUser(uid).catch((e: { code?: string }) => {
    if (e.code !== 'auth/user-not-found') throw e;
  });

/** Writes the job down and, with it, takes away the profile, the username, and the sign-in. Harmless to repeat. */
export async function beginDeletion(uid: string, keepPublicPlans: boolean) {
  const idx = await getMemberIndex(uid);
  await db.runTransaction(async (tx) => {
    const userRef = db.doc(`users/${uid}`);
    const [job, profile] = await Promise.all([tx.get(jobRef(uid)), tx.get(userRef)]);
    if (!job.exists) tx.set(jobRef(uid), { keepPublicPlans, groupIds: idx.groupIds, churchIds: idx.churchIds ?? [], requestedGroupIds: idx.requestedGroupIds ?? [], attempts: 0, startedAt: now(), lastRunAt: now() });
    if (!profile.exists) return;
    // From here on the session and post triggers see that the account is gone and leave its derived data alone,
    // instead of writing it back while it is being removed.
    tx.delete(userRef);
    tx.delete(db.doc(`usernames/${profile.data()!.usernameLower}`));
    tx.set(db.doc('adminData/counters'), { users: FieldValue.increment(-1) }, { merge: true });
  });
  await removeSignIn(uid).catch((e) => console.error('delete account: sign-in, to be tried again', e));
}

/** Removes everything the account owns or left in other people's spaces. Returns the steps that failed. */
async function sweep(uid: string, job: DeletionJob, lastTry: boolean): Promise<string[]> {
  const userRef = db.doc(`users/${uid}`);
  const failed: string[] = [];
  const attempt = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      failed.push(what);
      console.error('delete account:', what, e);
    }
  };
  const del = async (q: FirebaseFirestore.Query) => {
    for (const d of (await q.get()).docs) await deleteTree(d.ref);
  };

  await attempt('sign-in', () => removeSignIn(uid));

  // Their prayer requests go while their groups and friendships still exist: those are how the copies in other
  // people's lists are found.
  await attempt('prayer requests', async () => {
    for (const e of (await userRef.collection('prayerFeed').where('mine', '==', true).get()).docs) await deletePrayerInternal(e.id);
  });

  // Things in other people's spaces that can only be found from this account's own records.
  for (const e of (await userRef.collection('enrollments').get()).docs) {
    const x = e.data() as { runId?: string | null; groupId?: string | null };
    if (x.runId && x.groupId) await attempt('plan run counts', () => leaveRun(x.groupId!, x.runId!, uid));
  }
  for (const r of (await userRef.collection('reacted').get()).docs) await attempt('reactions', () => db.doc(r.data().path as string).delete());
  for (const p of (await userRef.collection('prayedLog').get()).docs) {
    // The prayer still happened, so the count stays; only the name comes off it.
    await attempt('prayed markers', async () => {
      const marks = await db.collection(`prayerRequests/${p.id}/prayed`).where('uid', '==', uid).get();
      await Promise.all(marks.docs.map((m) => m.ref.update({ uid: null, name: null, photoURL: null })));
      // The once-a-day check is keyed by their uid; the request may be gone already.
      await prayedMarkRef(p.id, uid).delete();
    });
  }
  for (const g of job.requestedGroupIds) await attempt('join requests', () => clearJoinRequest(g, uid));

  for (const g of job.groupIds) {
    const groupRef = db.doc(`groups/${g}`);
    await attempt('group internals', async () => {
      // Which days they were active on is kept only as a count from here on.
      const internal = await groupRef.collection('internal').get();
      await Promise.all(
        internal.docs.map((d) => {
          const x = d.data();
          if (x.members && uid in (x.members as object)) return d.ref.update(new FieldPath('members', uid), FieldValue.delete());
          if (Array.isArray(x.uids) && x.uids.includes(uid)) return d.ref.update({ uids: FieldValue.arrayRemove(uid) });
          return null;
        }),
      );
      const runs = await groupRef.collection('planRuns').where('startedBy', '==', uid).get();
      await Promise.all(runs.docs.map((r) => r.ref.update({ startedBy: null })));
    });
    await attempt('groups', () => leaveGroupInternal(g, uid, { deleting: true }));
  }
  for (const c of job.churchIds) {
    await attempt('announcements', () => del(db.collection(`churches/${c}/announcements`).where('authorUid', '==', uid)));
    await attempt('churches', () => leaveChurchInternal(c, uid));
  }
  await attempt('churches created', async () => {
    const made = await db.collection('churches').where('createdBy', '==', uid).get();
    await Promise.all(made.docs.map((c) => c.ref.update({ createdBy: null })));
  });

  for (const f of await friendUids(uid)) {
    // Friends' feeds and inboxes first: once the friendship is gone, nothing knows to look there any more.
    await attempt('friends', async () => {
      await deleteQuery(db.collection(`users/${f}/feed`).where('authorUid', '==', uid));
      await deleteQuery(db.collection(`users/${f}/notifications`).where('link', '==', `/u/${uid}`));
      await db.doc(`users/${f}/notifications/fr_${uid}`).delete();
      // The friendship and the friend's count change together, so a repeat cannot take one off twice.
      const friendship = db.doc(`friendships/${friendshipId(uid, f)}`);
      await db.runTransaction(async (tx) => {
        if (!(await tx.get(friendship)).exists) return;
        tx.delete(friendship);
        tx.set(db.doc(`users/${f}/private/memberIndex`), { friendCount: FieldValue.increment(-1) }, { merge: true });
      });
    });
  }
  await attempt('friend requests', async () => {
    const asked = await db.collection('friendRequests').where('from', '==', uid).get();
    await Promise.all(asked.docs.map((r) => db.doc(`users/${r.data().to}/notifications/fr_${uid}`).delete()));
    for (const col of ['friendRequests', 'friendAsks', 'nudges']) for (const side of ['from', 'to']) await deleteQuery(db.collection(col).where(side, '==', uid));
    for (const side of ['blocker', 'blocked']) await deleteQuery(db.collection('blocks').where(side, '==', uid));
  });

  await attempt('sessions', () => del(db.collection('sessions').where('uid', '==', uid)));
  await attempt('posts', () => del(db.collection('posts').where('authorUid', '==', uid)));
  await attempt('comments', () => deleteQuery(db.collectionGroup('comments').where('authorUid', '==', uid)));
  // Reports they made, and reports about them or their things (which are gone now), with their admin queue entries.
  await attempt('reports', async () => {
    for (const field of ['reporter', 'targetOwner']) {
      const reports = await db.collection('reports').where(field, '==', uid).get();
      await Promise.all(reports.docs.flatMap((r) => [db.doc(`adminQueue/rep_${r.id}`).delete(), r.ref.delete()]));
    }
  });
  await attempt('feedback', () => deleteQuery(db.collection('feedback').where('uid', '==', uid)));
  await attempt('plans', async () => {
    for (const p of (await db.collection('plans').where('authorUid', '==', uid).get()).docs) {
      const d = p.data();
      if (job.keepPublicPlans && d.scope === 'public' && d.status === 'published') await p.ref.update({ authorUid: null, authorName: 'A former member' });
      else await deleteTree(p.ref);
    }
  });
  await attempt('settings', async () => {
    await db.doc(`reminders/${uid}`).delete();
    await db.doc('adminData/admins').set({ uids: FieldValue.arrayRemove(uid) }, { merge: true });
  });

  // Their own records last. If something above has to be tried again, only the ones that say where to look are kept.
  const again = failed.length > 0 && !lastTry;
  await attempt('own records', async () => {
    for (const col of await userRef.listCollections()) if (!again || !SIGNPOSTS.has(col.id)) await db.recursiveDelete(col);
    if (!again) await deleteTree(userRef);
  });
  // Rate-limit counters are keyed by uid; the counter of the call that started this is among them. The upper bound is
  // written as an escape on purpose: typed as the character itself it is invisible, and the range reads as empty.
  await attempt('rate limits', () => deleteQuery(db.collection('rateLimits').where(FieldPath.documentId(), '>=', `${uid}_`).where(FieldPath.documentId(), '<', `${uid}_\uf8ff`)));
  return [...new Set(failed)];
}

/** One run at a job. True once nothing is left to do. */
export async function runDeletion(uid: string): Promise<boolean> {
  const ref = jobRef(uid);
  const job = (await ref.get()).data() as DeletionJob | undefined;
  if (!job) return true;
  const attempts = job.attempts + 1;
  await ref.update({ attempts, lastRunAt: now() });
  const failed = await sweep(uid, job, attempts >= MAX_ATTEMPTS);
  if (failed.length && attempts < MAX_ATTEMPTS) return false;
  if (failed.length) {
    console.error(JSON.stringify({ event: 'account_deletion_incomplete', steps: failed }));
    const { alertAdmins } = await import('./admin');
    await alertAdmins('An account deletion left something behind', `The account and its own records are gone, but these steps kept failing: ${failed.join(', ')}. The function logs say why.`, `deletion_${Date.now()}`);
  }
  await ref.delete();
  return true;
}

/** Picks up deletions that were cut off or that left something behind. */
export async function resumeDeletions(at = Date.now()) {
  const due = await db.collection('deletions').where('lastRunAt', '<', Timestamp.fromMillis(at - RETRY_AFTER_MS)).orderBy('lastRunAt').limit(10).get();
  for (const d of due.docs) {
    // Leave room for the function to finish the one it is on; the rest wait an hour.
    if (Date.now() - at > 5 * 60_000) return;
    await runDeletion(d.id).catch((e) => console.error('resume deletion', e));
  }
}
