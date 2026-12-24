import { describe, expect, it } from 'vitest';
import { PENDING_KEY, PENDING_MAX_AGE_MS, dropPending, keepPending, readPending, type PendingReading } from './pending';

const HOUR = 3600_000;
const NOW = Date.UTC(2026, 2, 10, 20);

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), keys: () => [...m.keys()] };
}
const reading = (id: string, endedAt: number, over: Partial<PendingReading> = {}, durationSec = 1200): PendingReading => ({ uid: 'u1', sum: { id, durationSec, passages: ['JHN.3.1-JHN.3.36'], startedAt: endedAt - durationSec * 1000, endedAt }, ...over });

describe('readings waiting to be logged', () => {
  it('last evening’s reading is still there the next evening, and for as long as it could be logged', () => {
    const s = memory();
    keepPending(s, reading('a', NOW), NOW);
    expect(readPending(s, NOW + 23 * HOUR).map((p) => p.sum.id)).toEqual(['a']);
    expect(readPending(s, NOW + PENDING_MAX_AGE_MS)).toHaveLength(1);
    expect(readPending(s, NOW + PENDING_MAX_AGE_MS + 1)).toHaveLength(0);
  });

  it('holds several, oldest first; one replaces only an earlier version of itself', () => {
    const s = memory();
    keepPending(s, reading('late', NOW), NOW);
    keepPending(s, reading('early', NOW - 5 * HOUR), NOW);
    expect(readPending(s, NOW).map((p) => p.sum.id)).toEqual(['early', 'late']);
    keepPending(s, reading('early', NOW - 4 * HOUR, { later: true }, 2400), NOW);
    expect(readPending(s, NOW).map((p) => [p.sum.id, p.sum.durationSec, p.later])).toEqual([['early', 2400, true], ['late', 1200, undefined]]);
  });

  it('removes only the one asked for, and leaves nothing behind when the last goes', () => {
    const s = memory();
    keepPending(s, reading('a', NOW), NOW);
    keepPending(s, reading('b', NOW + 1), NOW);
    expect(dropPending(s, 'a', NOW).map((p) => p.sum.id)).toEqual(['b']);
    expect(dropPending(s, 'missing', NOW)).toHaveLength(1);
    dropPending(s, 'b', NOW);
    expect(s.keys()).toEqual([]);
  });

  it('moves over the single reading an earlier version of the app stored', () => {
    const old = reading('old', NOW - HOUR);
    const s = memory({ 'app.tracker.pending.v1': JSON.stringify({ uid: old.uid, sum: old.sum }) });
    expect(readPending(s, NOW).map((p) => p.sum.id)).toEqual(['old']);
    keepPending(s, reading('new', NOW), NOW);
    expect(s.keys()).toEqual([PENDING_KEY]);
    expect(readPending(s, NOW).map((p) => p.sum.id)).toEqual(['old', 'new']);
  });

  it('ignores what cannot be read or has no owner, and keeps at most twenty', () => {
    expect(readPending(memory({ [PENDING_KEY]: '{broken' }), NOW)).toEqual([]);
    expect(readPending(memory({ [PENDING_KEY]: '{"uid":"u1"}', 'app.tracker.pending.v1': '{"sum":{}}' }), NOW)).toEqual([]);
    expect(readPending(memory({ [PENDING_KEY]: JSON.stringify([null, { ...reading('x', NOW), uid: '' }, { uid: 'u1', sum: { id: 'y' } }, reading('ok', NOW)]) }), NOW).map((p) => p.sum.id)).toEqual(['ok']);
    const s = memory();
    for (let i = 0; i < 25; i++) keepPending(s, reading(`r${i}`, NOW + i), NOW + i);
    expect(readPending(s, NOW + 25)).toHaveLength(20);
    expect(readPending(s, NOW + 25)[0]!.sum.id).toBe('r5');
  });
});
