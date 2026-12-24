import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const KEY = 'app.scroll';
const KEPT = 60;
/** Lists arrive after their screen does, on a slow phone by several seconds. The place is held until the page has been
 * long enough, and the same length, for a moment: posts can still be arriving above it. */
const STEADY_MS = 1000;
/** Past this the page is as long as it is going to get. */
const WAIT_MS = 20_000;

type Positions = Record<string, number>;

function stored(): Positions {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) || '{}') as Positions;
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

/**
 * A new screen starts at the top; going back returns to the place that was left. Positions are kept for each entry in
 * the history, so two visits to the same screen have their own. The place is found again as the content loads, and the
 * search stops the moment the person touches the page.
 */
export function ScrollMemory() {
  const { key: entry, pathname } = useLocation();
  // Every page opened directly has the same key, so those are told apart by their address.
  const key = entry === 'default' ? `default:${pathname}` : entry;
  const type = useNavigationType();
  const positions = useRef<Positions>(stored());
  const current = useRef(key);
  const path = useRef<string | null>(null);

  useEffect(() => {
    // The browser would otherwise try by itself, before the content is there.
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const note = () => {
      positions.current[current.current] = Math.round(window.scrollY);
    };
    const save = () => {
      const keys = Object.keys(positions.current).slice(-KEPT);
      try {
        sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keys.map((k) => [k, positions.current[k]]))));
      } catch {
        // Storage is full or unavailable: the place is still kept for this visit.
      }
    };
    window.addEventListener('scroll', note, { passive: true });
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('scroll', note);
      window.removeEventListener('pagehide', save);
    };
  }, []);

  // Before the browser reacts to the new, shorter page: its scrolling must not be noted against the screen just left.
  useLayoutEffect(() => {
    current.current = key;
  }, [key]);

  useEffect(() => {
    const samePath = path.current === pathname;
    path.current = pathname;
    const target = type === 'POP' ? positions.current[key] : undefined;
    if (target === undefined) {
      // A change of tab or filter within a screen stays where it is.
      if (!samePath) window.scrollTo(0, 0);
      return;
    }
    const began = Date.now();
    let height = 0;
    let changed = began;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => {
      clearInterval(timer);
      for (const e of events) window.removeEventListener(e, stop);
    };
    const go = () => {
      const now = Date.now();
      const { scrollHeight } = document.documentElement;
      if (scrollHeight !== height) [height, changed] = [scrollHeight, now];
      const reach = Math.max(0, height - window.innerHeight);
      const place = Math.min(target, reach);
      if (Math.abs(window.scrollY - place) >= 1) window.scrollTo(0, place);
      if ((reach >= target && now - changed > STEADY_MS) || now - began > WAIT_MS) stop();
    };
    for (const e of events) window.addEventListener(e, stop, { passive: true });
    const timer = setInterval(go, 60);
    go();
    return stop;
  }, [key]);

  return null;
}
