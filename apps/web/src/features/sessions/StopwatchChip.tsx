import { useLocation } from 'react-router-dom';
import { LIMITS } from '@app/shared';
import { cx } from '@/components/ui';
import { openQuickLog, useQuickLog } from './quickLogStore';
import { clock, stopwatch, useElapsedSeconds, useStopwatch } from './stopwatch';

/** Finishes the stopwatch and opens the log sheet with the time filled in. */
export function finishStopwatch() {
  const s = useStopwatch.getState();
  if (!s.startedAt) return;
  stopwatch.pause();
  const banked = useStopwatch.getState().banked;
  openQuickLog({
    type: s.type,
    source: s.type === 'prayer' ? 'none' : 'physical',
    durationSec: Math.min(LIMITS.sessionMaxSeconds, Math.max(1, Math.round(banked / 1000))),
    startedAt: s.startedAt,
    endedAt: Date.now(),
    // Closing the sheet leaves the stopwatch paused, with its time.
    onDone: () => stopwatch.reset(),
  });
}

/** A small floating control shown on every screen while the stopwatch is going. */
export function StopwatchChip() {
  const s = useStopwatch();
  const seconds = useElapsedSeconds();
  const sheetOpen = useQuickLog((q) => q.open);
  const loc = useLocation();
  if (!s.startedAt || sheetOpen) return null;
  const running = Boolean(s.runningSince);
  return (
    <div
      role="group"
      aria-label="Stopwatch"
      className={cx('fixed left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-4 pr-1 shadow-lg', loc.pathname.startsWith('/read') ? 'bottom-36 md:bottom-20' : 'bottom-24 md:bottom-6')}
    >
      <span className={cx('h-2 w-2 rounded-full', running ? 'bg-good' : 'bg-muted')} aria-hidden />
      <span className="min-w-14 px-1 text-center font-mono text-[15px] tabular-nums text-ink" aria-live="off">{clock(seconds)}</span>
      <button type="button" onClick={() => (running ? stopwatch.pause() : stopwatch.resume())} className="h-9 rounded-full px-3 text-sm font-medium text-ink hover:bg-raised">
        {running ? 'Pause' : 'Resume'}
      </button>
      <button type="button" onClick={finishStopwatch} className="h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink">
        Finish
      </button>
    </div>
  );
}
