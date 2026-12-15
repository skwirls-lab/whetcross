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
    const at = read(t, 0, 2 * MIN, 1);
    t.enter('JHN.4', at);
    read(t, at, 2 * MIN, 1);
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

  it('ends the sitting after five minutes hidden, even when the user returns to the same chapter', () => {
    const t = make();
    t.enter('JHN.3', 0);
    read(t, 0, 2 * MIN, 1);
    const id = t.sitting!.id;
    expect(t.setVisible(false, 2 * MIN)).toBeNull();
    const ended = t.setVisible(true, 8 * MIN);
    expect(ended).toMatchObject({ id, durationSec: 120, passages: ['JHN.3.1-JHN.3.36'], endedAt: 2 * MIN });
    // A new sitting has begun on the chapter that is still open, and none of the old time carried over.
    expect(t.sitting!.id).not.toBe(id);
    expect(t.sitting!.current).toBe('JHN.3');
    read(t, 8 * MIN, MIN, 1);
    expect(t.summary()!.durationSec).toBe(60);
  });

  it('keeps the sitting when the app was hidden for less than five minutes', () => {
    const t = make();
    t.enter('JHN.3', 0);
    read(t, 0, 2 * MIN, 1);
    const id = t.sitting!.id;
    t.setVisible(false, 2 * MIN);
    expect(t.setVisible(true, 6 * MIN)).toBeNull();
    expect(t.sitting!.id).toBe(id);
    read(t, 6 * MIN, MIN);
    expect(t.summary()!.durationSec).toBe(180);
  });

  it('measures the hidden gap from the moment the app was hidden, not from the last activity', () => {
    const t = make();
    t.enter('JHN.3', 0);
    t.interaction(10 * S);
    // Idle from 0:10, hidden at 3:00, back at 7:00: four minutes hidden, so the sitting carries on.
    t.setVisible(false, 3 * MIN);
    expect(t.setVisible(true, 7 * MIN)).toBeNull();
    // Hidden again at 7:30 and back at 13:00: more than five minutes.
    t.setVisible(false, 7 * MIN + 30 * S);
    expect(t.setVisible(true, 13 * MIN)).not.toBeNull();
  });

  it('ends the sitting after five idle minutes on the same chapter, at the next activity', () => {
    const t = make();
    t.enter('PSA.23', 0);
    read(t, 0, MIN, 1);
    const id = t.sitting!.id;
    // Nothing for nine minutes with the page left open, then the user scrolls again.
    const ended = t.scroll(0.5, 10 * MIN);
    expect(ended).toMatchObject({ id, durationSec: 180 }); // one minute read + two idle minutes counted
    expect(t.sitting!.id).not.toBe(id);
    expect(t.sitting!.startedAt).toBe(10 * MIN);
  });

  it('expire() ends a quiet sitting without starting another until the user is back', () => {
    const t = make();
    t.enter('PSA.23', 0);
    read(t, 0, MIN, 1);
    const id = t.sitting!.id;
    expect(t.expire(4 * MIN)).toBeNull();
    expect(t.expire(9 * MIN)).toMatchObject({ id });
    expect(t.sitting).toBeNull();
    expect(t.expire(20 * MIN)).toBeNull();
    expect(t.interaction(21 * MIN)).toBeNull();
    expect(t.sitting!.current).toBe('PSA.23');
    expect(t.sitting!.id).not.toBe(id);
  });

  it('re-entering the same chapter after a long hidden gap reports the old sitting once', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, 2 * MIN, 1);
    const id = t.sitting!.id;
    t.setVisible(false, 2 * MIN);
    const ended = t.enter('ROM.8', 9 * MIN);
    expect(ended).toMatchObject({ id, durationSec: 120 });
    expect(t.sitting!.id).not.toBe(id);
    expect(t.setVisible(true, 9 * MIN)).toBeNull();
  });

  it('does not report a sitting again that ended when the user left the reader', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, 2 * MIN, 1);
    t.leave(2 * MIN);
    expect(t.enter('ROM.8', 12 * MIN)).toBeNull();
  });

  it('does not end a paused sitting while the user is still using the reader', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, MIN, 1);
    const id = t.sitting!.id;
    t.setPaused(true, MIN);
    read(t, MIN, 8 * MIN);
    expect(t.sitting!.id).toBe(id);
    expect(t.summary()!.durationSec).toBe(60);
  });

  it('stops tracking after a discard until a chapter is entered again', () => {
    const t = make();
    t.enter('ROM.8', 0);
    t.clear();
    t.interaction(10 * S);
    expect(t.sitting).toBeNull();
    t.enter('ROM.8', 20 * S);
    expect(t.sitting).not.toBeNull();
  });

  it('activity elsewhere in the app after leaving the reader does not keep the sitting alive', () => {
    const t = make();
    t.enter('ROM.8', 0);
    read(t, 0, 2 * MIN, 1);
    t.leave(2 * MIN);
    const id = t.sitting!.id;
    read(t, 2 * MIN, 8 * MIN);
    expect(t.isFinished(10 * MIN)).toBe(true);
    t.enter('ROM.9', 10 * MIN);
    expect(t.sitting!.id).not.toBe(id);
  });
});
