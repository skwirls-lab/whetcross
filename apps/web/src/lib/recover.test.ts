import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isMissingPart, reloadAfresh, reloadOnce } from './recover';

const reload = vi.fn();
let store: Map<string, string>;

beforeEach(() => {
  reload.mockReset();
  store = new Map();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('navigator', { onLine: true });
});

describe('recovering from a broken screen', () => {
  it('knows a part of the app that could not be fetched, in every browser, from an ordinary fault', () => {
    for (const m of ['Failed to fetch dynamically imported module: https://x/assets/MePage-1.js', 'error loading dynamically imported module', 'Importing a module script failed.', "'text/html' is not a valid JavaScript MIME type.", 'Unable to preload CSS for /assets/a.css']) expect(isMissingPart(new TypeError(m))).toBe(true);
    for (const e of [new TypeError("Cannot read properties of null (reading 'split')"), null, undefined, 'x']) expect(isMissingPart(e)).toBe(false);
  });

  it('reloads by itself once, and not again and again', () => {
    expect(reloadOnce()).toBe(true);
    expect(reloadOnce()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    store.set('app.reloadedAt', String(Date.now() - 10 * 60_000));
    expect(reloadOnce()).toBe(true);
  });

  it('does not reload by itself offline, or where it could not remember having done so', () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(reloadOnce()).toBe(false);
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(reloadOnce()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('the button moves to a newer version first if there is one, and reloads either way', async () => {
    // No worker at all.
    await reloadAfresh();
    expect(reload).toHaveBeenCalledTimes(1);

    // A worker with nothing newer.
    const update = vi.fn(async () => {});
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => ({ update, installing: null, waiting: null }) } });
    await reloadAfresh();
    expect(update).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(2);

    // A newer one, still downloading: it is waited for, told to take over, and only then is the page loaded again.
    const seen: string[] = [];
    const next = Object.assign(new EventTarget(), {
      state: 'installing',
      postMessage: (m: { type: string }) => {
        seen.push(m.type);
        next.state = 'activated';
        next.dispatchEvent(new Event('statechange'));
      },
    });
    reload.mockImplementation(() => void seen.push('reload'));
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => ({ update, installing: next, waiting: null }) } });
    const going = reloadAfresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([]);
    next.state = 'installed';
    next.dispatchEvent(new Event('statechange'));
    await going;
    expect(seen).toEqual(['SKIP_WAITING', 'reload']);
  });

  it('a worker that never answers does not keep the button from working', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: () => new Promise(() => {}) } });
    const going = reloadAfresh();
    await vi.advanceTimersByTimeAsync(8000);
    await going;
    expect(reload).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
