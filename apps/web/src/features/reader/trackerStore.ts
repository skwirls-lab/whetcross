/** Browser bindings for the reading tracker: timers, visibility, persistence, and the log prompt. */
import { create } from 'zustand';
import { formatRanges, parseRangeId, toLocalDate, type ChapterId, type PlanRef } from '@app/shared';
import { toast } from '@/components/ui';
import { useSession } from '@/lib/session';
import { saveSession, deleteSession } from '@/features/sessions/api';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { TrackerCore, type Sitting, type SittingSummary } from './tracker';

const KEY = 'app.tracker.v1';
const now = () => Date.now();

function restore(): Sitting | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

const core = new TrackerCore(() => `auto_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`, restore());

export const useTracker = create<{ active: boolean; paused: boolean; seconds: number }>(() => ({ active: false, paused: false, seconds: 0 }));

function persist() {
  if (core.sitting) localStorage.setItem(KEY, JSON.stringify(core.sitting));
  else localStorage.removeItem(KEY);
  const s = core.sitting;
  useTracker.setState({ active: Boolean(s && s.endedAt === null), paused: Boolean(s?.paused), seconds: Math.round((s?.activeMs ?? 0) / 1000) });
}

let timer: ReturnType<typeof setInterval> | null = null;
let bound = false;

function bind() {
  if (bound) return;
  bound = true;
  const onActivity = () => core.interaction(now());
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(ev, onActivity, { passive: true });
  document.addEventListener('visibilitychange', () => {
    core.setVisible(document.visibilityState === 'visible', now());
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
    core.enter(chapter, now());
    timer ??= setInterval(() => {
      core.tick(now());
      persist();
    }, 5000);
    persist();
  },
  scroll(progress: number) {
    if (core.sitting) core.scroll(progress, now());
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
    if (core.sitting && core.isFinished(now())) void finish(true);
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

async function finish(fromStart: boolean) {
  const { settings, profile } = useSession.getState();
  const sum = core.summary();
  if (!sum || !profile) return;
  if (settings.autoLog === 'never' || sum.durationSec < settings.minAutoLogSeconds) {
    // Too short to log. Keep it around briefly in case the user comes straight back.
    if (fromStart || core.isFinished(now())) tracker.discard();
    return;
  }
  const what = sum.passages.length ? formatRanges(sum.passages.map((p) => parseRangeId(p)!)) : 'the Bible';
  const planRef = planDayFor(sum.passages);
  const clearPlan = () => planRef && sessionStorage.removeItem(PLAN_KEY);
  if (settings.autoLog === 'always') {
    const id = await saveSession({ id: sum.id, input: toInput(sum), startedAt: sum.startedAt, endedAt: sum.endedAt, planRef });
    clearPlan();
    tracker.discard();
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
      tracker.discard();
    },
  });
}
