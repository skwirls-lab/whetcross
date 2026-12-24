/**
 * Reports each showing of licensed Scripture to API.Bible, which its terms ask of every web app ("Fair Use Management":
 * https://docs.api.bible/resources/fair-use/). The publishers use the counts. What is sent is the token that came with
 * the text, a random id for this device, and a random id for this visit: nothing about who is reading. The app makes
 * the plain request the documentation describes, so none of their code runs here.
 */
export const USAGE_ENDPOINT = 'https://fums.api.bible/f3';
/** Builds for the emulators show stand-in text, which must never be reported as real reading. */
const endpoint = () => (import.meta.env.VITE_USE_EMULATORS === '1' ? `${location.origin}/__bible-usage` : USAGE_ENDPOINT);
const DEVICE_KEY = 'app.bibleUsage.device';
/** Chapters shown at about the same moment (a page of passages) go in one request. */
const GATHER_MS = 1500;

const visit = crypto.randomUUID();
const reported = new Set<string>();
let waiting: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function device(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return visit;
  }
}

export function usageUrl(base: string, tokens: string[], deviceId: string, sessionId: string): string {
  const q = new URLSearchParams(tokens.map((t) => ['t', t]));
  q.set('dId', deviceId);
  q.set('sId', sessionId);
  return `${base}?${q}`;
}

function send() {
  if (timer) clearTimeout(timer);
  timer = null;
  const tokens = waiting;
  waiting = [];
  if (!tokens.length) return;
  // Nothing in the app depends on the answer, and it must never get in the reader's way.
  void fetch(usageUrl(endpoint(), tokens, device(), visit), { mode: 'no-cors', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {});
}

/** Called with the token of each licensed chapter that is shown. The same chapter counts once a visit. */
export function reportBibleView(token: string | null | undefined) {
  if (!token || reported.has(token)) return;
  reported.add(token);
  waiting.push(token);
  timer ??= setTimeout(send, GATHER_MS);
}

// Closing the page straight away still sends what was shown.
if (typeof window !== 'undefined') window.addEventListener('pagehide', send);
