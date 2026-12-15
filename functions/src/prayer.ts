/**
 * Prayer requests (§9A). The request document is a card that is safe to show to its audience: for an anonymous
 * request it carries no author. The real author lives in prayerRequests/{id}/private/author, which only Functions,
 * the author, and moderators (through a callable) can see. Lists are served from small index collections.
 */
import { z } from 'zod';
import { LIMITS, XP, audienceSchema, idSchema, toLocalDate, utcDate, type Group, type PrayerRequest } from '@app/shared';
import { FieldValue, Timestamp, action, areFriends, commitInChunks, db, ensure, friendUids, getMemberIndex, getProfile, getSettings, now, type Ctx } from './core';
import { addGroupXp } from './groupProgress';
import { notify, notifyMany } from './notify';
import { canModerateGroup } from './social';

type Op = (b: FirebaseFirestore.WriteBatch) => void;
type Aud = { groupIds: string[]; churchIds: string[]; friends: boolean };

export async function authorOf(id: string): Promise<string | null> {
  return ((await db.doc(`prayerRequests/${id}/private/author`).get()).data()?.uid as string | undefined) ?? null;
}

/**
 * Everyone whose own prayer list shows the request. People who have blocked the author, or whom the author blocked,
 * are left out of a named request. An anonymous request goes to every member of its groups, exactly as the group's
 * own list does: leaving someone out of one list and not the other would tell them the author is a person they have
 * a block with.
 */
async function audienceUids(author: string, a: Aud, anonymous: boolean): Promise<Set<string>> {
  const users = new Set<string>([author]);
  if (a.friends) for (const f of await friendUids(author)) users.add(f);
  for (const g of a.groupIds) for (const m of (await db.collection(`groups/${g}/members`).select().get()).docs) users.add(m.id);
  if (anonymous) return users;
  const [x, y] = await Promise.all([db.collection('blocks').where('blocker', '==', author).get(), db.collection('blocks').where('blocked', '==', author).get()]);
  for (const d of x.docs) users.delete(d.data().blocked);
  for (const d of y.docs) users.delete(d.data().blocker);
  return users;
}

const entry = (id: string, r: Pick<PrayerRequest, 'status' | 'createdAt'>, a: Aud) => ({ requestId: id, status: r.status, createdAt: r.createdAt, groupIds: a.groupIds, churchIds: a.churchIds, friends: a.friends });

/** Rewrites the list entries for a request so they match its audience and status. */
async function syncIndexes(id: string, author: string, anonymous: boolean, before: Aud | null, after: (Aud & Pick<PrayerRequest, 'status' | 'createdAt'>) | null) {
  const ops: Op[] = [];
  const [was, is] = await Promise.all([before ? audienceUids(author, before, anonymous) : new Set<string>(), after ? audienceUids(author, after, anonymous) : new Set<string>()]);
  for (const u of was) if (!is.has(u)) ops.push((b) => b.delete(db.doc(`users/${u}/prayerFeed/${id}`)));
  for (const g of before?.groupIds ?? []) if (!after?.groupIds.includes(g)) ops.push((b) => b.delete(db.doc(`groups/${g}/prayers/${id}`)));
  for (const c of before?.churchIds ?? []) if (!after?.churchIds.includes(c)) ops.push((b) => b.delete(db.doc(`churches/${c}/prayers/${id}`)));
  if (after) {
    const e = entry(id, after, after);
    for (const u of is) ops.push((b) => b.set(db.doc(`users/${u}/prayerFeed/${id}`), { ...e, mine: u === author }));
    for (const g of after.groupIds) ops.push((b) => b.set(db.doc(`groups/${g}/prayers/${id}`), e));
    for (const c of after.churchIds) ops.push((b) => b.set(db.doc(`churches/${c}/prayers/${id}`), e));
  }
  await commitInChunks(ops);
}

async function cleanPrayerAudience(uid: string, a: Aud, anonymous: boolean): Promise<Aud> {
  const idx = await getMemberIndex(uid);
  return {
    groupIds: [...new Set(a.groupIds)].filter((g) => idx.groupIds.includes(g)),
    // Anonymous requests go to groups only: friends and church audiences are tied to the author's identity.
    churchIds: anonymous ? [] : [...new Set(a.churchIds)].filter((c) => (idx.churchIds ?? []).includes(c)),
    friends: anonymous ? false : a.friends,
  };
}

action(
  'createPrayer',
  z.object({ text: z.string().trim().min(1).max(LIMITS.prayerTextMax), audience: audienceSchema, anonymous: z.boolean().default(false) }),
  { verified: true, rate: [20, 86400] },
  async (ctx, d) => {
    const a = await cleanPrayerAudience(ctx.uid, d.audience, d.anonymous);
    ensure(!d.anonymous || a.groupIds.length, 'invalid-argument', 'Anonymous requests can only be shared with a group.');
    const p = (await getProfile(ctx.uid))!;
    const ref = db.collection('prayerRequests').doc();
    const createdAt = Timestamp.now();
    const card = {
      authorUid: d.anonymous ? null : ctx.uid,
      authorName: d.anonymous ? 'Someone in this group' : p.displayName,
      authorPhoto: d.anonymous ? null : p.photoURL,
      anonymous: d.anonymous,
      text: d.text,
      status: 'active' as const,
      answeredNote: '',
      prayedCount: 0,
      commentCount: 0,
      ...a,
      lastActivityAt: createdAt,
      createdAt,
    };
    const batch = db.batch();
    batch.set(ref, card);
    batch.set(ref.collection('private').doc('author'), { uid: ctx.uid });
    await batch.commit();
    await syncIndexes(ref.id, ctx.uid, d.anonymous, null, card);

    const others = [...(await audienceUids(ctx.uid, { ...a, friends: false }, d.anonymous))].filter((u) => u !== ctx.uid);
    await notifyMany(others, { type: 'prayer_request', title: d.anonymous ? 'Someone in your group asked for prayer' : `${p.displayName} asked for prayer`, body: d.text.slice(0, 140), link: `/prayer/${ref.id}`, pref: 'prayer', tag: `pr_${ref.id}` });
    return { id: ref.id };
  },
);

async function ownRequest(ctx: Ctx, id: string) {
  const ref = db.doc(`prayerRequests/${id}`);
  const [snap, author] = await Promise.all([ref.get(), authorOf(id)]);
  ensure(snap.exists, 'not-found', 'That prayer request is no longer there.');
  ensure(author === ctx.uid, 'permission-denied', 'Only the person who asked can change this request.');
  return { ref, req: snap.data() as PrayerRequest };
}

action('updatePrayer', z.object({ id: idSchema, text: z.string().trim().min(1).max(LIMITS.prayerTextMax).optional(), audience: audienceSchema.optional(), renew: z.boolean().optional() }), {}, async (ctx, d) => {
  const { ref, req } = await ownRequest(ctx, d.id);
  const patch: Record<string, unknown> = {};
  if (d.text) patch.text = d.text;
  if (d.renew) Object.assign(patch, { lastActivityAt: now(), archiveWarnedAt: FieldValue.delete(), status: req.status === 'archived' ? 'active' : req.status });
  let after: Aud = req;
  if (d.audience) {
    after = await cleanPrayerAudience(ctx.uid, d.audience, req.anonymous);
    ensure(!req.anonymous || after.groupIds.length, 'invalid-argument', 'Anonymous requests can only be shared with a group.');
    Object.assign(patch, after);
  }
  await ref.update(patch);
  const status = (patch.status as PrayerRequest['status'] | undefined) ?? req.status;
  if (d.audience || status !== req.status) await syncIndexes(d.id, ctx.uid, req.anonymous, req, { ...after, status, createdAt: req.createdAt });
});

action('markPrayerAnswered', z.object({ id: idSchema, note: z.string().trim().max(LIMITS.prayerTextMax).default(''), celebrate: z.boolean().default(true) }), { rate: [20, 3600] }, async (ctx, d) => {
  const { ref, req } = await ownRequest(ctx, d.id);
  // Only the call that changes the status announces it: the transaction lets exactly one through.
  const first = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as PrayerRequest | undefined;
    if (!cur) return false;
    if (cur.status === 'answered') {
      // Already answered. The note can still be corrected; nobody is told again and the celebration post is left alone.
      if (cur.answeredNote !== d.note) tx.update(ref, { answeredNote: d.note });
      return false;
    }
    tx.update(ref, { status: 'answered', answeredNote: d.note, lastActivityAt: now() });
    return true;
  });
  if (!first) return { already: true };
  await syncIndexes(d.id, ctx.uid, req.anonymous, req, { ...req, status: 'answered' });
  // A celebration post goes to the same people, unless the author declines or asked anonymously.
  if (d.celebrate && !req.anonymous && (req.groupIds.length || req.churchIds.length || req.friends)) {
    const p = (await getProfile(ctx.uid))!;
    await db.doc(`posts/pa_${d.id}`).set({ authorUid: ctx.uid, authorName: p.displayName, authorPhoto: p.photoURL, kind: 'prayer_answered', text: d.note || 'A prayer was answered. Thank you for praying.', emoji: '🙌', prayerId: d.id, groupIds: req.groupIds, churchIds: req.churchIds ?? [], friends: req.friends, reactionCounts: {}, commentCount: 0, createdAt: now(), updatedAt: now() });
  }
  const prayed = await ref.collection('prayed').select('uid').limit(300).get();
  const who = [...new Set(prayed.docs.map((x) => x.data().uid as string | null).filter((u): u is string => Boolean(u) && u !== ctx.uid))];
  await notifyMany(who, { type: 'prayer_answered', title: 'A prayer you prayed was answered', body: (d.note || req.text).slice(0, 140), link: `/prayer/${d.id}`, pref: 'prayer', tag: `pa_${d.id}` });
});

export async function deletePrayerInternal(id: string) {
  const ref = db.doc(`prayerRequests/${id}`);
  const [snap, author] = await Promise.all([ref.get(), authorOf(id)]);
  if (!snap.exists) return;
  if (author) await syncIndexes(id, author, (snap.data() as PrayerRequest).anonymous, snap.data() as PrayerRequest, null);
  await db.recursiveDelete(ref);
}

/**
 * Takes a request out of some of its audiences (a leader or church admin moderating their own space). The request
 * is deleted only when nobody is left to see it. Returns false if it was not shared with any of them.
 */
export async function removePrayerFromAudiences(id: string, drop: { groupIds?: string[]; churchIds?: string[] }): Promise<boolean> {
  const ref = db.doc(`prayerRequests/${id}`);
  const [snap, author] = await Promise.all([ref.get(), authorOf(id)]);
  const req = snap.data() as PrayerRequest | undefined;
  if (!req) return false;
  const after = { ...req, groupIds: req.groupIds.filter((g) => !(drop.groupIds ?? []).includes(g)), churchIds: (req.churchIds ?? []).filter((c) => !(drop.churchIds ?? []).includes(c)) };
  if (after.groupIds.length === req.groupIds.length && after.churchIds.length === (req.churchIds ?? []).length) return false;
  if (!author || (!after.groupIds.length && !after.friends && !after.churchIds.length) || (req.anonymous && !after.groupIds.length)) {
    await deletePrayerInternal(id);
    return true;
  }
  await ref.update({ groupIds: after.groupIds, churchIds: after.churchIds });
  await syncIndexes(id, author, req.anonymous, req, after);
  return true;
}

action('deletePrayer', z.object({ id: idSchema, groupId: idSchema.optional(), churchId: idSchema.optional() }), {}, async (ctx, d) => {
  const author = await authorOf(d.id);
  if (author === ctx.uid || ctx.admin) return void (await deletePrayerInternal(d.id));
  // A group leader or a church admin removes it from their own group or church only.
  const req = (await db.doc(`prayerRequests/${d.id}`).get()).data() as PrayerRequest | undefined;
  const viaGroup = Boolean(req && d.groupId && req.groupIds.includes(d.groupId) && (await canModerateGroup(ctx, d.groupId)));
  const viaChurch = Boolean(req && d.churchId && (req.churchIds ?? []).includes(d.churchId) && (await db.doc(`churches/${d.churchId}/members/${ctx.uid}`).get()).data()?.role === 'admin');
  ensure(viaGroup || viaChurch, 'permission-denied', 'You cannot remove this request.');
  await removePrayerFromAudiences(d.id, { groupIds: viaGroup ? [d.groupId!] : [], churchIds: viaChurch ? [d.churchId!] : [] });
});

/** Removes one group or church from everything a user asked prayer for there (they left, or were removed). */
export async function removePrayerAudience(uid: string, where: { groupId?: string; churchId?: string }) {
  const mine = await db.collection(`users/${uid}/prayerFeed`).where('mine', '==', true).get();
  for (const e of mine.docs) {
    const ref = db.doc(`prayerRequests/${e.id}`);
    const req = (await ref.get()).data() as PrayerRequest | undefined;
    if (!req) continue;
    const after = { ...req, groupIds: req.groupIds.filter((g) => g !== where.groupId), churchIds: req.churchIds.filter((c) => c !== where.churchId) };
    if (after.groupIds.length === req.groupIds.length && after.churchIds.length === req.churchIds.length) continue;
    if (req.anonymous && !after.groupIds.length) await deletePrayerInternal(e.id);
    else {
      await ref.update({ groupIds: after.groupIds, churchIds: after.churchIds });
      await syncIndexes(e.id, uid, req.anonymous, req, after);
    }
  }
  // Their own list of other people's requests from that group.
  if (where.groupId) {
    const idx = await getMemberIndex(uid);
    const seen = await db.collection(`users/${uid}/prayerFeed`).where('groupIds', 'array-contains', where.groupId).get();
    const ops: Op[] = [];
    for (const e of seen.docs) {
      const x = e.data() as { mine?: boolean; groupIds: string[]; friends: boolean };
      if (x.mine || x.groupIds.some((g) => g !== where.groupId && idx.groupIds.includes(g))) continue;
      // "Shared with friends" keeps it only for people who really are the author's friends.
      const author = x.friends ? await authorOf(e.id) : null;
      if (author && (await areFriends(uid, author))) continue;
      ops.push((b) => b.delete(e.ref));
    }
    await commitInChunks(ops);
  }
}

/** Gives a new group member the group's current requests. */
export async function backfillPrayers(gid: string, uid: string) {
  const recent = await db.collection(`groups/${gid}/prayers`).where('status', '==', 'active').orderBy('createdAt', 'desc').limit(30).get();
  await commitInChunks(recent.docs.map((e) => (b: FirebaseFirestore.WriteBatch) => b.set(db.doc(`users/${uid}/prayerFeed/${e.id}`), { ...e.data(), mine: false }, { merge: true })));
}

/** Where the once-a-day check for one person's "I prayed" is kept: under `private`, which no client can read. */
export const prayedMarkRef = (requestId: string, uid: string) => db.doc(`prayerRequests/${requestId}/private/p_${uid}`);

export async function canSeePrayer(uid: string, req: PrayerRequest, author: string | null): Promise<boolean> {
  if (author === uid) return true;
  const idx = await getMemberIndex(uid);
  if (req.groupIds.some((g) => idx.groupIds.includes(g))) return true;
  if (req.churchIds.some((c) => (idx.churchIds ?? []).includes(c))) return true;
  return Boolean(req.friends && author && (await areFriends(uid, author)));
}

/** "I prayed": once per person per day per request. */
action('prayFor', z.object({ id: idSchema, anonymous: z.boolean().default(false) }), { rate: [200, 86400] }, async (ctx, d) => {
  const ref = db.doc(`prayerRequests/${d.id}`);
  const [snap, author, settings, me] = await Promise.all([ref.get(), authorOf(d.id), getSettings(ctx.uid), getProfile(ctx.uid)]);
  ensure(snap.exists, 'not-found', 'That prayer request is no longer there.');
  const req = snap.data() as PrayerRequest;
  ensure(await canSeePrayer(ctx.uid, req, author), 'permission-denied', 'You cannot see this request.');
  const date = toLocalDate(new Date(), settings.timeZone);
  // Two records. The once-a-day check is keyed by person and kept where no client can read it. The entry the author
  // can read has a random id: an id worked out from the uid could be recomputed by the author for each member of the
  // group, which would name whoever prayed anonymously.
  const mark = prayedMarkRef(d.id, ctx.uid);
  const first = await db.runTransaction(async (tx) => {
    const last = (await tx.get(mark)).data()?.date as string | undefined;
    // "Not later than the last time" rather than "not the same": moving the clock's time zone back buys no second count.
    if (last && date <= last) return false;
    tx.set(mark, { date, at: now() });
    tx.set(ref.collection('prayed').doc(), { uid: d.anonymous ? null : ctx.uid, name: d.anonymous ? null : me!.displayName, photoURL: d.anonymous ? null : me!.photoURL, date: d.anonymous ? utcDate() : date, createdAt: now() });
    return true;
  });
  await db.doc(`users/${ctx.uid}/prayedLog/${d.id}`).set({ date, at: now() });
  if (!first) return { already: true };
  const count = (await ref.collection('prayed').count().get()).data().count;
  await ref.update({ prayedCount: count, lastActivityAt: now(), archiveWarnedAt: FieldValue.delete() });

  if (author && author !== ctx.uid) {
    await notify(author, { type: 'prayed', title: 'Someone prayed for you', body: count === 1 ? 'Your request was prayed for.' : `Your request has been prayed for ${count} times.`, link: `/prayer/${d.id}`, pref: 'prayer', tag: `prayed_${d.id}` });
    // Collective credit for the groups the request was shared with that this person belongs to.
    const idx = await getMemberIndex(ctx.uid);
    for (const gid of req.groupIds.filter((g) => idx.groupIds.includes(g))) {
      const group = (await db.doc(`groups/${gid}`).get()).data() as Group | undefined;
      if (!group) continue;
      const gDate = toLocalDate(new Date(), group.timeZone);
      const firstToday = await db.doc(`groups/${gid}/internal/prayer_${gDate}`).create({ at: now() }).then(() => true, () => false);
      await addGroupXp(gid, firstToday ? XP.prayerDay : 0, (t) => void (t.prayers += 1));
      if (firstToday) await db.doc(`groups/${gid}/days/${gDate}`).set({ date: gDate, prayerXp: XP.prayerDay }, { merge: true });
    }
  }
  return { already: false, prayedCount: count };
});

/** Leaders and admins may see who posted an anonymous request, for moderation only. */
action('revealPrayerAuthor', z.object({ id: idSchema, groupId: idSchema }), { rate: [30, 3600] }, async (ctx, d) => {
  const req = (await db.doc(`prayerRequests/${d.id}`).get()).data() as PrayerRequest | undefined;
  ensure(req?.groupIds.includes(d.groupId) && (await canModerateGroup(ctx, d.groupId)), 'permission-denied', 'Only group leaders can do that.');
  const uid = await authorOf(d.id);
  const p = uid ? await getProfile(uid) : null;
  console.log(JSON.stringify({ event: 'reveal_prayer_author', by: ctx.uid, request: d.id }));
  return { uid, displayName: p?.displayName ?? 'Unknown', username: p?.username ?? '' };
});

/** Daily job: ask before archiving quiet requests, then archive the ones nobody renewed. */
export async function archiveQuietPrayers() {
  const day = 86400_000;
  const warnAt = Timestamp.fromMillis(Date.now() - (LIMITS.prayerArchiveDays - 7) * day);
  const archiveAt = Timestamp.fromMillis(Date.now() - LIMITS.prayerArchiveDays * day);
  const quiet = await db.collection('prayerRequests').where('status', '==', 'active').where('lastActivityAt', '<', warnAt).limit(300).get();
  for (const doc of quiet.docs) {
    const req = doc.data() as PrayerRequest & { archiveWarnedAt?: Timestamp };
    const author = await authorOf(doc.id);
    if (!author) continue;
    // The notice promises a week. A request that was already overdue when the author was first asked (the job
    // missed some days) still gets it; six days allows for the job running a little earlier than the day it asked.
    const asked = req.archiveWarnedAt && req.archiveWarnedAt.toMillis() <= Date.now() - 6 * day;
    if (req.lastActivityAt.toMillis() < archiveAt.toMillis() && asked) {
      await doc.ref.update({ status: 'archived' });
      await syncIndexes(doc.id, author, req.anonymous, req, { ...req, status: 'archived' });
    } else if (!req.archiveWarnedAt) {
      await doc.ref.update({ archiveWarnedAt: now() });
      await notify(author, { type: 'prayer_archive', title: 'Still praying about this?', body: `“${req.text.slice(0, 80)}” will be archived in a week unless you keep it open.`, link: `/prayer/${doc.id}`, pref: 'prayer', tag: `arch_${doc.id}` });
    }
  }
}
