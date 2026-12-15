/** A stopwatch for reading away from the app (a paper Bible, a sermon). Survives reloads. */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { SessionType } from '@app/shared';

interface StopwatchState {
  /** When the current run began (ms), or null when paused or idle. */
  runningSince: number | null;
  /** Milliseconds accumulated before the current run. */
  banked: number;
  /** When the stopwatch was first started (ms); null means idle. */
  startedAt: number | null;
  type: SessionType;
}

const KEY = 'app.stopwatch.v1';
const idle: StopwatchState = { runningSince: null, banked: 0, startedAt: null, type: 'bible' };

function load(): StopwatchState {
  try {
    return { ...idle, ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<StopwatchState>) };
  } catch {
    return idle;
  }
}

export const useStopwatch = create<StopwatchState>(() => load());
useStopwatch.subscribe((s) => localStorage.setItem(KEY, JSON.stringify(s)));

export const elapsedMs = (s: StopwatchState, now = Date.now()) => s.banked + (s.runningSince ? now - s.runningSince : 0);

export const stopwatch = {
  start(type: SessionType = 'bible') {
    const now = Date.now();
    useStopwatch.setState({ runningSince: now, banked: 0, startedAt: now, type });
  },
  pause() {
    const s = useStopwatch.getState();
    if (s.runningSince) useStopwatch.setState({ banked: elapsedMs(s), runningSince: null });
  },
  resume() {
    const s = useStopwatch.getState();
    if (s.startedAt && !s.runningSince) useStopwatch.setState({ runningSince: Date.now() });
  },
  reset() {
    useStopwatch.setState(idle);
  },
};

/** Elapsed whole seconds, re-rendering once a second while running. */
export function useElapsedSeconds(): number {
  const s = useStopwatch();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!s.runningSince) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [s.runningSince]);
  return Math.floor(elapsedMs(s) / 1000);
}

export function clock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
