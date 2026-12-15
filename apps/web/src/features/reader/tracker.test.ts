import { describe, expect, it } from 'vitest';
import { TrackerCore } from './tracker';

const S = 1000;
const MIN = 60 * S;
let n = 0;
const make = () => new TrackerCore(() => `sit${++n}`);

/** Simulates steady reading: a tick and an interaction every 10 seconds. */
function read(t: TrackerCore, from: number, ms: number, scrollTo?: number) {
  for (let at = from + 10 * S; at <= from + ms; at += 10 * S) {
    t.interaction(at);
    if (scrollTo !== undefined) t.scroll(scrollTo * ((at - from) / ms), at);
  }
  return from + ms;
}

describe('reading tracker', () => {
  it('counts active time and marks a chapter read after 20s and 60% scroll', () => {
    const t = make();
    t.enter('JHN.3', 0);
    read(t, 0, 5 * MIN, 1);
    const s = t.summary()!;
    expect(s.durationSec).toBe(300);
    expect(s.passages).toEqual(['JHN.3.1-JHN.3.36']);
  });

  it('does not count a chapter that was only glanced at', () => {
    const t = make();
    t.enter('JHN.3', 0);
    read(t, 0, 10 * S, 1);
    t.enter('JHN.4', 10 * S);
    read(t, 10 * S, 2 * MIN, 0.3);
    expect(t.summary()!.passages).toEqual([]);
  });

  it('merges consecutive chapters into one range', () => {
    const t = make();
    t.enter('JHN.3', 0);
    let at = read(t, 0, 2 * MIN, 1);
    t.enter('JHN.4', at);
    at = read(t, at, 2 * MIN, 1);
    expect(t.summary()!.passages).toEqual(['JHN.3.1-JHN.4.54']);
    expect(t.summary()!.durationSec).toBe(240);
  });

  it('stops counting after two idle minutes', () => {
    const t = make();
    t.enter('PSA.23', 0);
    t.scroll(1, 5 * S);
    t.tick(30 * MIN);
    expect(t.summary()!.durationSec).toBe(125); // 5s to the last interaction + 2 idle minutes
  });

  it('does not count time while hidden or paused', () => {
    const t = make();
    t.enter('PSA.23', 0);
    read(t, 0, MIN, 1);
    t.setVisible(false, MIN);
    t.setVisible(true, 3 * MIN);
    read(t, 3 * MIN, MIN);
    expect(t.summary()!.durationSec).toBe(120);
    t.setPaused(true, 4 * MIN);
    read(t, 4 * MIN, MIN);
    t.setPaused(false, 5 * MIN);
    expect(t.summary()!.durationSec).toBe(120);
  });

  it('keeps one sitting when the reader is re-entered within five minutes', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, 2 * MIN, 1);
    t.leave(2 * MIN);
    const id = t.sitting!.id;
    t.enter('ROM.9', 5 * MIN);
    expect(t.sitting!.id).toBe(id);
    expect(t.sitting!.endedAt).toBeNull();
    read(t, 5 * MIN, 2 * MIN, 1);
    expect(t.summary()!.durationSec).toBe(240);
  });

  it('starts a new sitting after a longer break', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, 2 * MIN, 1);
    t.leave(2 * MIN);
    const id = t.sitting!.id;
    expect(t.isFinished(4 * MIN)).toBe(false);
    expect(t.isFinished(8 * MIN)).toBe(true);
    t.enter('ROM.9', 10 * MIN);
    expect(t.sitting!.id).not.toBe(id);
  });

  it('restores a persisted sitting', () => {
    const a = make();
    a.enter('GEN.1', 0);
    read(a, 0, 3 * MIN, 1);
    const restored = new TrackerCore(() => 'x', JSON.parse(JSON.stringify(a.sitting)));
    expect(restored.summary()).toEqual(a.summary());
    expect(restored.isFinished(20 * MIN)).toBe(true);
  });
});
