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
  /** The chapter open in the reader right now, if the reader is open. */
  private open: ChapterId | null = null;
  /** Last moment the person was known to be with the reader: reading, touching it, or just switching away. */
  private lastPresent = 0;

  constructor(
    private makeId: () => string,
    restored: Sitting | null = null,
  ) {
    this.sitting = restored;
  }

  /**
   * The user opened a chapter in the reader. Starts a sitting, or resumes one that ended moments ago.
   * Returns the summary of a sitting that ran out while the reader was still open (see `expire`).
   */
  enter(chapter: ChapterId, now: number): SittingSummary | null {
    this.tick(now);
    const ended = this.rollover(now);
    this.open = chapter;
    // A sitting the user left longer ago than the gap was already offered for logging when they left.
    if (this.sitting && now - this.quietSince(this.sitting) > TRACKER.sittingGapMs) this.sitting = null;
    this.begin(chapter, now);
    return ended;
  }

  /** Returns the summary of a sitting that this activity found to be over; a fresh one has then begun. */
  interaction(now: number): SittingSummary | null {
    this.tick(now);
    const ended = this.rollover(now);
    if (this.open && !this.sitting) this.begin(this.open, now);
    this.lastInteraction = now;
    if (this.visible && this.open) this.lastPresent = now;
    return ended;
  }

  scroll(progress: number, now: number): SittingSummary | null {
    const ended = this.interaction(now);
    const c = this.currentProgress();
    if (c) {
      c.maxScroll = Math.max(c.maxScroll, Math.min(1, progress));
      if (progress >= 0.98) c.reachedEnd = true;
    }
    return ended;
  }

  /**
   * The tab was hidden or shown. Coming back after more than the gap ends the old sitting (its summary is
   * returned) and starts a new one on the same chapter, even though the reader never closed.
   */
  setVisible(visible: boolean, now: number): SittingSummary | null {
    this.tick(now);
    let ended: SittingSummary | null = null;
    if (visible) {
      ended = this.rollover(now);
      if (this.open && !this.sitting) this.begin(this.open, now);
      this.lastInteraction = now;
    }
    // Hiding counts as presence too: the five minutes run from the moment the reader went out of view.
    if (this.open) this.lastPresent = now;
    this.visible = visible;
    this.lastTick = now;
    return ended;
  }

  setPaused(paused: boolean, now: number) {
    this.tick(now);
    if (this.sitting) this.sitting.paused = paused;
    this.lastTick = now;
  }

  /**
   * Ends a sitting that is still open in the reader but has been hidden or idle for longer than the gap, and
   * returns its summary. Nothing new starts until the user is back (`interaction`, `setVisible`, `enter`).
   */
  expire(now: number): SittingSummary | null {
    this.tick(now);
    return this.rollover(now);
  }

  private quietSince(s: Sitting): number {
    return Math.max(s.lastActiveAt, this.lastPresent);
  }

  private begin(chapter: ChapterId, now: number) {
    this.sitting ??= newSitting(this.makeId(), now);
    const cur = this.sitting;
    cur.endedAt = null;
    cur.current = chapter;
    cur.chapters[chapter] ??= { activeMs: 0, maxScroll: 0, reachedEnd: false, order: Object.keys(cur.chapters).length };
    this.lastTick = now;
    this.lastInteraction = now;
    this.lastPresent = now;
  }

  /** Detaches a sitting that was never left but has been quiet for longer than the gap. */
  private rollover(now: number): SittingSummary | null {
    const s = this.sitting;
    if (!s || s.endedAt !== null || now - this.quietSince(s) <= TRACKER.sittingGapMs) return null;
    const sum = this.summary();
    this.sitting = null;
    this.lastTick = null;
    return sum;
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
    this.open = null;
  }

  /** True when the sitting is over for good: the user left, or went quiet, longer ago than the gap. */
  isFinished(now: number): boolean {
    const s = this.sitting;
    if (!s) return false;
    return now - this.quietSince(s) > TRACKER.sittingGapMs;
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

  /** Drops the sitting and stops tracking until a chapter is entered again. */
  clear() {
    this.sitting = null;
    this.lastTick = null;
    this.open = null;
  }

  private currentProgress(): ChapterProgress | null {
    const s = this.sitting;
    return s?.current ? (s.chapters[s.current] ?? null) : null;
  }
}
