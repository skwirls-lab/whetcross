/**
 * Readings that are over but not yet logged. One is added the moment the app would ask about it and leaves only when
 * it is saved or deliberately discarded, so closing the question, locking the phone, or not coming back until the
 * next evening loses nothing. No browser APIs beyond the storage passed in, so the rules are unit-testable.
 */
import { LIMITS } from '@app/shared';
import type { SittingSummary } from './tracker';

export interface PendingReading {
  /** The account it was read under. It is only ever offered to, or logged for, that account. */
  uid: string;
  sum: SittingSummary;
  /** The question was put off: it waits on Home and is not asked again by itself. */
  later?: boolean;
}

export const PENDING_KEY = 'app.tracker.pending.v2';
/** Held one reading only, `{ uid, sum }`. Read once and moved over. */
const OLD_KEY = 'app.tracker.pending.v1';
const MAX = 20;
/** An entry can be dated at most this far back, so an older reading could not be saved anyway. */
export const PENDING_MAX_AGE_MS = LIMITS.sessionBackdateDays * 86_400_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function valid(x: unknown): x is PendingReading {
  const p = x as Partial<PendingReading> | null;
  const s = p?.sum as Partial<SittingSummary> | undefined;
  return Boolean(p && typeof p.uid === 'string' && p.uid && s && typeof s.id === 'string' && Array.isArray(s.passages) && Number.isFinite(s.durationSec) && Number.isFinite(s.startedAt) && Number.isFinite(s.endedAt));
}

function parse(raw: string | null): unknown {
  try {
    return JSON.parse(raw || 'null');
  } catch {
    return null;
  }
}

function write(store: Store, list: PendingReading[]) {
  if (list.length) store.setItem(PENDING_KEY, JSON.stringify(list));
  else store.removeItem(PENDING_KEY);
}

/** Everything still waiting, oldest first. Malformed, ownerless, and too-old entries are dropped. */
export function readPending(store: Store, now: number): PendingReading[] {
  const stored = parse(store.getItem(PENDING_KEY));
  const list = (Array.isArray(stored) ? stored : []).filter(valid);
  const old = parse(store.getItem(OLD_KEY));
  if (valid(old) && !list.some((p) => p.sum.id === old.sum.id)) list.push({ uid: old.uid, sum: old.sum });
  return list.filter((p) => now - p.sum.endedAt <= PENDING_MAX_AGE_MS).sort((a, b) => a.sum.endedAt - b.sum.endedAt);
}

/** Adds a reading, or replaces the shorter version of the same one (a sitting that was picked up again). */
export function keepPending(store: Store, p: PendingReading, now: number): PendingReading[] {
  const list = [...readPending(store, now).filter((x) => x.sum.id !== p.sum.id), p].sort((a, b) => a.sum.endedAt - b.sum.endedAt).slice(-MAX);
  write(store, list);
  store.removeItem(OLD_KEY);
  return list;
}

export function dropPending(store: Store, id: string, now: number): PendingReading[] {
  const list = readPending(store, now).filter((x) => x.sum.id !== id);
  write(store, list);
  store.removeItem(OLD_KEY);
  return list;
}
