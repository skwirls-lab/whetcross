/**
 * Getting out of a broken screen. The usual cause is a new version having been published while this one was open: the
 * parts of the app that had not been loaded yet are gone from the server. Loading the page again fixes that.
 */
const KEY = 'app.reloadedAt';
/** A reload that did not help is not tried again by itself for this long, so a lasting fault cannot loop. */
const ONCE_PER_MS = 2 * 60_000;

/** A part of the app that could not be fetched, in the words of each browser. */
export const isMissingPart = (e: unknown): boolean => /dynamically imported module|importing a module script failed|unable to preload|valid javascript mime type/i.test(String((e as { message?: unknown } | null)?.message ?? e));

function lastReload(): number {
  try {
    return Number(sessionStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}
function reload() {
  try {
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // Nowhere to remember it. The button still works; only the automatic reload must not be repeated.
  }
  location.reload();
}

/** Loads the page again without being asked, at most once in a while. False when it did not. */
export function reloadOnce(): boolean {
  let remembers = true;
  try {
    sessionStorage.setItem(`${KEY}.test`, '1');
    sessionStorage.removeItem(`${KEY}.test`);
  } catch {
    remembers = false;
  }
  if (!remembers || !navigator.onLine || Date.now() - lastReload() < ONCE_PER_MS) return false;
  reload();
  return true;
}

const within = (p: Promise<unknown>, ms: number) => Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
const reaches = (w: ServiceWorker, states: ServiceWorkerState[]) =>
  new Promise<void>((done) => {
    const look = () => {
      if (states.includes(w.state) || w.state === 'redundant') done();
    };
    w.addEventListener('statechange', look);
    look();
  });

/** If a newer version of the app is out, switches the copy kept on this device to it. Nothing else saved is touched. */
async function takeNewVersion() {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return;
  await reg.update();
  const next = reg.installing ?? reg.waiting;
  if (!next) return;
  await reaches(next, ['installed', 'activated']);
  next.postMessage({ type: 'SKIP_WAITING' });
  await reaches(next, ['activated']);
}

/** The person asked for it: loads the page again, on the newest version if one can be had within a few seconds. */
export async function reloadAfresh() {
  if (navigator.onLine) await within(takeNewVersion(), 8000);
  reload();
}
