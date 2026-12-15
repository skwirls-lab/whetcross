/**
 * Reading tracker core (no browser APIs, so it is unit-testable).
 * Counts active reading time only, decides which chapters count as read, and summarizes a sitting.
 */
import { TRACKER, normalizeRanges, parseChapterId, rangeId, wholeChapters, type ChapterId } from '@app/shared';

export interface ChapterProgress {
  activeMs: number;
  maxScroll: number;
  reachedEnd: boolean;
  order: number;
}

export interface Sitting {
  id: string;
  startedAt: number;
  /** Last time active reading was observed. */
  lastActiveAt: number;
  activeMs: number;
  chapters: Record<string, ChapterProgress>;
  current: ChapterId | null;
  /** Set when the user left the reader; cleared if they come back within the gap. */
  endedAt: number | null;
  paused: boolean;
}

export interface SittingSummary {
  id: string;
  durationSec: number;
  passages: string[];
  startedAt: number;
  endedAt: number;
}

export function newSitting(id: string, now: number): Sitting {
  return { id, startedAt: now, lastActiveAt: now, activeMs: 0, chapters: {}, current: null, endedAt: null, paused: false };
}

export class TrackerCore {
  sitting: Sitting | null;
  private lastTick: number | null = null;
  private lastInteraction = 0;
  private visible = true;

  constructor(
    private makeId: () => string,
    restored: Sitting | null = null,
  ) {
    this.sitting = restored;
  }

  /** The user opened a chapter in the reader. Starts a sitting, or resumes one that ended moments ago. */
  enter(chapter: ChapterId, now: number) {
    this.tick(now);
    const s = this.sitting;
    if (!s || now - s.lastActiveAt > TRACKER.sittingGapMs) this.sitting = newSitting(this.makeId(), now);
    const cur = this.sitting!;
    cur.endedAt = null;
    cur.current = chapter;
    cur.chapters[chapter] ??= { activeMs: 0, maxScroll: 0, reachedEnd: false, order: Object.keys(cur.chapters).length };
    this.lastTick = now;
    this.lastInteraction = now;
  }

  interaction(now: number) {
    this.tick(now);
    this.lastInteraction = now;
  }

  scroll(progress: number, now: number) {
    this.interaction(now);
    const c = this.currentProgress();
    if (!c) return;
    c.maxScroll = Math.max(c.maxScroll, Math.min(1, progress));
    if (progress >= 0.98) c.reachedEnd = true;
  }

  setVisible(visible: boolean, now: number) {
    this.tick(now);
    this.visible = visible;
    this.lastTick = now;
    if (visible) this.lastInteraction = now;
  }

  setPaused(paused: boolean, now: number) {
    this.tick(now);
    if (this.sitting) this.sitting.paused = paused;
    this.lastTick = now;
  }

  /** Adds elapsed time if the reader is visible, not paused, and the user was active recently. */
  tick(now: number) {
    const s = this.sitting;
    if (!s || s.endedAt !== null || this.lastTick === null) {
      this.lastTick = now;
      return;
    }
    const idleAt = this.lastInteraction + TRACKER.idleMs;
    const end = Math.min(now, idleAt);
    const delta = end - this.lastTick;
    if (this.visible && !s.paused && delta > 0) {
      s.activeMs += delta;
      s.lastActiveAt = end;
      const c = this.currentProgress();
      if (c) c.activeMs += delta;
    }
    this.lastTick = now;
  }

  /** The user left the reader. */
  leave(now: number) {
    this.tick(now);
    if (this.sitting && this.sitting.endedAt === null) this.sitting.endedAt = now;
    this.lastTick = null;
  }

  /** True when the sitting is over for good: the user left, or went quiet, longer ago than the gap. */
  isFinished(now: number): boolean {
    const s = this.sitting;
    if (!s) return false;
    return now - s.lastActiveAt > TRACKER.sittingGapMs;
  }

  summary(): SittingSummary | null {
    const s = this.sitting;
    if (!s) return null;
    const read = Object.entries(s.chapters)
      .filter(([, c]) => c.activeMs >= TRACKER.chapterMinActiveMs && (c.maxScroll >= TRACKER.chapterMinScroll || c.reachedEnd))
      .sort((a, b) => a[1].order - b[1].order)
      .map(([id]) => parseChapterId(id))
      .filter((c) => c !== null);
    const passages = normalizeRanges(read.map((c) => wholeChapters(c.book, c.chapter))).map(rangeId);
    return { id: s.id, durationSec: Math.round(s.activeMs / 1000), passages, startedAt: s.startedAt, endedAt: s.lastActiveAt };
  }

  clear() {
    this.sitting = null;
    this.lastTick = null;
  }

  private currentProgress(): ChapterProgress | null {
    const s = this.sitting;
    return s?.current ? (s.chapters[s.current] ?? null) : null;
  }
}
