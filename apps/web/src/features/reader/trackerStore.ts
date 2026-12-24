/** Browser bindings for the reading tracker: timers, visibility, persistence, and the log prompt. */
import { create } from 'zustand';
import { formatRanges, parseRangeId, toLocalDate, type ChapterId, type PlanRef } from '@app/shared';
import { toast } from '@/components/ui';
import { useSession } from '@/lib/session';
import { saveSession, deleteSession } from '@/features/sessions/api';
import { openQuickLog, useQuickLog } from '@/features/sessions/quickLogStore';
import { PENDING_KEY, PENDING_MAX_AGE_MS, dropPending, keepPending, readPending, type PendingReading } from './pending';
import { TrackerCore, type Sitting, type SittingSummary } from './tracker';

const KEY = 'app.tracker.v1';
const now = () => Date.now();

/**
 * A stored reading always carries the account it was read under, and is only ever logged for that account.
 * Anything stored without an owner (an older format) cannot be attributed and is dropped.
 */
function readOwned<K extends string, T>(key: string, field: K): ({ uid: string } & Record<K, T>) | null {
  try {
    const rec = JSON.parse(localStorage.getItem(key) || 'null') as ({ uid?: unknown } & Partial<Record<K, T>>) | null;
    if (rec && typeof rec.uid === 'string' && rec.uid && rec[field]) return rec as { uid: string } & Record<K, T>;
  } catch {
    /* ignore a malformed entry */
  }
  return null;
}

const restored = readOwned<'sitting', Sitting>(KEY, 'sitting');
const core = new TrackerCore(() => `auto_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`, restored?.sitting ?? null);
/** The account the current sitting belongs to. */
let owner: string | null = restored?.uid ?? null;
const me = () => useSession.getState().user?.uid ?? null;

export const useTracker = create<{ active: boolean; paused: boolean; seconds: number }>(() => ({ active: false, paused: false, seconds: 0 }));

/** Readings that are over and wait to be logged, whoever they belong to (see `usePendingReadings`). */
const pendingStore = create<{ list: PendingReading[] }>(() => ({ list: readPending(localStorage, now()) }));
const setPending = (list: PendingReading[]) => pendingStore.setState({ list });
// Saved or put off in another tab.
window.addEventListener('storage', (e) => {
  if (e.key === PENDING_KEY || e.key === null) setPending(readPending(localStorage, now()));
});

/** The signed-in person's readings that were put off and still wait to be logged. */
export function usePendingReadings(): PendingReading[] {
  const uid = useSession((s) => s.user?.uid);
  const list = pendingStore((s) => s.list);
  return list.filter((p) => p.uid === uid && p.later);
}

function persist() {
  if (core.sitting && owner) localStorage.setItem(KEY, JSON.stringify({ uid: owner, sitting: core.sitting }));
  else localStorage.removeItem(KEY);
  const s = core.sitting;
  useTracker.setState({ active: Boolean(s && s.endedAt === null), paused: Boolean(s?.paused), seconds: Math.round((s?.activeMs ?? 0) / 1000) });
}

let timer: ReturnType<typeof setInterval> | null = null;
let bound = false;

function bind() {
  if (bound) return;
  bound = true;
  const onActivity = () => ended(core.interaction(now()));
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(ev, onActivity, { passive: true });
  document.addEventListener('visibilitychange', () => {
    // Back after more than five minutes away: the earlier sitting is over, even on the same chapter.
    ended(core.setVisible(document.visibilityState === 'visible', now()));
    persist();
  });
  window.addEventListener('pagehide', () => {
    core.tick(now());
    persist();
  });
}

export const tracker = {
  enter(chapter: ChapterId) {
    if (useSession.getState().settings.autoLog === 'never' || !useSession.getState().profile) return;
    bind();
    // A sitting left by another account on this device is not continued under this one.
    if (core.sitting && owner !== me()) core.clear();
    owner = me();
    ended(core.enter(chapter, now()));
    timer ??= setInterval(() => {
      // Left open and untouched (or hidden) for five minutes: the sitting ends here.
      ended(core.expire(now()));
      persist();
    }, 5000);
    persist();
  },
  scroll(progress: number) {
    ended(core.scroll(progress, now()));
  },
  setPaused(paused: boolean) {
    core.setPaused(paused, now());
    persist();
  },
  discard() {
    core.clear();
    persist();
  },
  /** The reader unmounted. Offers to log the sitting (or logs it) according to the user's setting. */
  leave() {
    if (timer) clearInterval(timer);
    timer = null;
    if (!core.sitting) return;
    core.leave(now());
    persist();
    void finish(false);
  },
  /** On app start: a sitting left over from a closed tab is finished now. */
  resumeOnStart() {
    if (core.sitting && owner !== me()) tracker.discard();
    if (core.sitting && core.isFinished(now())) {
      // Asked about already (the question was open when the app closed, or was put off): the kept copy stands,
      // unless the sitting was picked up again afterwards and is longer now.
      const kept = readPending(localStorage, now()).find((p) => p.sum.id === core.sitting!.id);
      if (kept && kept.sum.durationSec >= (core.summary()?.durationSec ?? 0)) tracker.discard();
      else void finish(true);
    }
    // Questions that were still open when the app closed. The first is asked again; any others wait on Home. One that
    // belongs to a sitting being read right now is left alone: leaving the reader brings it up to date.
    for (const p of readPending(localStorage, now())) if (p.uid === me() && !p.later && p.sum.id !== core.sitting?.id) void offer(p.sum, p.uid, true);
  },
  /** Opens the log sheet for a reading that was put off. */
  logPending(id: string) {
    const p = pendingStore.getState().list.find((x) => x.sum.id === id);
    if (p && p.uid === me()) ask(p.sum, p.uid);
  },
  /** Throws a put-off reading away, with a way back. */
  discardPending(id: string) {
    const p = pendingStore.getState().list.find((x) => x.sum.id === id);
    if (!p) return;
    forget(id);
    toast('Reading discarded.', { action: { label: 'Undo', run: () => setPending(keepPending(localStorage, p, now())) } });
  },
};

/** Saved or deliberately discarded: nothing about this reading is kept on the device any more. */
function forget(id: string) {
  setPending(dropPending(localStorage, id, now()));
  if (core.sitting?.id === id) tracker.discard();
}

function toInput(sum: SittingSummary) {
  const st = useSession.getState().settings;
  return {
    type: 'bible' as const,
    source: 'in_app' as const,
    passages: sum.passages,
    durationSec: sum.durationSec,
    localDate: toLocalDate(new Date(sum.endedAt), st.timeZone),
    title: '',
    takeaway: '',
    groupIds: st.defaultGroupIds,
    friends: st.defaultShareFriends,
    share: { duration: st.shareDuration, passages: true, takeaway: st.shareTakeaway },
    auto: true,
  };
}

const PLAN_KEY = 'app.planRead';

/** Called when a plan day's "Read" link is followed, so the reading that follows completes that day. */
export function rememberPlanDay(planRef: PlanRef, passages: string[]) {
  sessionStorage.setItem(PLAN_KEY, JSON.stringify({ planRef, passages, at: Date.now() }));
}

/** The remembered plan day, if this sitting touched one of its chapters within the last few hours. */
function planDayFor(read: string[]): PlanRef | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PLAN_KEY) ?? 'null') as { planRef: PlanRef; passages: string[]; at: number } | null;
    if (!raw || Date.now() - raw.at > 6 * 3600_000) return null;
    const chapters = (ids: string[]) => {
      const out = new Set<string>();
      for (const id of ids) {
        const r = parseRangeId(id);
        if (r) for (let c = r.c1; c <= r.c2; c++) out.add(`${r.book}.${c}`);
      }
      return out;
    };
    const want = chapters(raw.passages);
    for (const c of chapters(read)) if (want.has(c)) return raw.planRef;
  } catch {
    /* ignore a malformed entry */
  }
  return null;
}

/** A sitting ended by itself (hidden or idle for five minutes) while the reader stayed open. */
function ended(sum: SittingSummary | null) {
  if (!sum) return;
  persist();
  void offer(sum, owner, true);
}

async function finish(fromStart: boolean) {
  const sum = core.summary();
  if (sum) await offer(sum, owner, false, fromStart);
}

/**
 * Logs a finished sitting, or asks to, according to the user's setting. `detached` means the sitting is no
 * longer the tracker's current one, so a new sitting may already be running and must be left alone.
 * `ownerUid` is the account the sitting was read under.
 */
async function offer(sum: SittingSummary, ownerUid: string | null, detached: boolean, fromStart = false) {
  const { settings, profile, user } = useSession.getState();
  if (!profile || !user) return;
  // Read under a different account (or unknown): never logged here, and not kept on the device.
  if (ownerUid !== user.uid) return forget(sum.id);
  if (settings.autoLog === 'never' || sum.durationSec < settings.minAutoLogSeconds || now() - sum.endedAt > PENDING_MAX_AGE_MS) {
    // Too short to log. An undetached one is kept briefly in case the user comes straight back.
    if (detached || fromStart || core.isFinished(now())) forget(sum.id);
    return;
  }
  if (settings.autoLog === 'always') {
    const planRef = planDayFor(sum.passages);
    const id = await saveSession({ id: sum.id, input: toInput(sum), startedAt: sum.startedAt, endedAt: sum.endedAt, planRef });
    if (planRef) sessionStorage.removeItem(PLAN_KEY);
    forget(sum.id);
    toast(`Logged ${Math.max(1, Math.round(sum.durationSec / 60))} min in ${describeReading(sum)}`, { action: { label: 'Undo', run: () => void deleteSession(id) } });
    return;
  }
  // Another log sheet is open, perhaps half filled in: this one waits on Home instead of replacing it.
  const busy = useQuickLog.getState().open;
  setPending(keepPending(localStorage, { uid: ownerUid, sum, ...(busy ? { later: true } : {}) }, now()));
  if (!busy) ask(sum, ownerUid);
}

/** "John 3", or "the Bible" when no chapter was open long enough to count. */
export const describeReading = (sum: SittingSummary) => (sum.passages.length ? formatRanges(sum.passages.map((p) => parseRangeId(p)!)) : 'the Bible');

/** Opens "Log this reading?". Only saving or Discard ends it; closing the sheet keeps the reading for later. */
function ask(sum: SittingSummary, ownerUid: string) {
  const planRef = planDayFor(sum.passages);
  openQuickLog({
    ...toInput(sum),
    autoId: sum.id,
    startedAt: sum.startedAt,
    endedAt: sum.endedAt,
    planRef,
    onDone: (how) => {
      if (how === 'saved' && planRef) sessionStorage.removeItem(PLAN_KEY);
      forget(sum.id);
    },
    onLater: () => {
      setPending(keepPending(localStorage, { uid: ownerUid, sum, later: true }, now()));
      toast('Kept for later. You can log it from Home.');
    },
  });
}
