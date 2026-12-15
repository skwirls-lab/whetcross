/** Browser bindings for the reading tracker: timers, visibility, persistence, and the log prompt. */
import { create } from 'zustand';
import { formatRanges, parseRangeId, toLocalDate, type ChapterId, type PlanRef } from '@app/shared';
import { toast } from '@/components/ui';
import { useSession } from '@/lib/session';
import { saveSession, deleteSession } from '@/features/sessions/api';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { TrackerCore, type Sitting, type SittingSummary } from './tracker';

const KEY = 'app.tracker.v1';
/** A sitting that ended while the reader stayed open (hidden or idle too long) and still waits to be logged. */
const PENDING_KEY = 'app.tracker.pending.v1';
/** A leftover sitting older than this is dropped rather than offered. */
const STALE_MS = 12 * 3600_000;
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
    const pending = readPending();
    // An entry that cannot be read as owned (older format) is dropped.
    if (!pending) localStorage.removeItem(PENDING_KEY);
    if (pending) void offer(pending.sum, pending.uid, true);
    else if (core.sitting && core.isFinished(now())) void finish(true);
  },
};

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

const readPending = () => readOwned<'sum', SittingSummary>(PENDING_KEY, 'sum');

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
  const forget = () => {
    if (readPending()?.sum.id === sum.id) localStorage.removeItem(PENDING_KEY);
    if (core.sitting?.id === sum.id) tracker.discard();
  };
  // Read under a different account (or unknown): never logged here, and not kept on the device.
  if (ownerUid !== user.uid) {
    forget();
    return;
  }
  if (settings.autoLog === 'never' || sum.durationSec < settings.minAutoLogSeconds || now() - sum.endedAt > STALE_MS) {
    // Too short to log. An undetached one is kept briefly in case the user comes straight back.
    if (detached || fromStart || core.isFinished(now())) forget();
    return;
  }
  // Remembered until it is saved or discarded, so closing the app with the question open loses nothing.
  if (detached) localStorage.setItem(PENDING_KEY, JSON.stringify({ uid: ownerUid, sum }));
  const what = sum.passages.length ? formatRanges(sum.passages.map((p) => parseRangeId(p)!)) : 'the Bible';
  const planRef = planDayFor(sum.passages);
  const clearPlan = () => planRef && sessionStorage.removeItem(PLAN_KEY);
  if (settings.autoLog === 'always') {
    const id = await saveSession({ id: sum.id, input: toInput(sum), startedAt: sum.startedAt, endedAt: sum.endedAt, planRef });
    clearPlan();
    forget();
    toast(`Logged ${Math.max(1, Math.round(sum.durationSec / 60))} min in ${what}`, { action: { label: 'Undo', run: () => void deleteSession(id) } });
    return;
  }
  openQuickLog({
    ...toInput(sum),
    autoId: sum.id,
    startedAt: sum.startedAt,
    endedAt: sum.endedAt,
    planRef,
    onDone: (saved) => {
      if (saved) clearPlan();
      forget();
    },
  });
}
