import { cleanFault, framesOf, screenOf } from '@app/shared';
import { VERSION, thisDevice } from './device';

const told = new Set<string>();

/**
 * Tells the people who look after the app that a screen could not be shown: which kind of screen, what went wrong, and
 * on what kind of device. Nothing about the person or what was on the screen. Each fault once for as long as the page
 * is open. Never throws, and never waits: this runs when something has already gone wrong.
 */
export function tellBrokenScreen(error: unknown) {
  try {
    const e = error as { name?: unknown; message?: unknown; stack?: unknown } | null;
    const message = cleanFault(`${typeof e?.name === 'string' && e.name !== 'Error' ? `${e.name}: ` : ''}${String(e?.message ?? error)}`) || 'Unknown error';
    const screen = screenOf(location.pathname, location.search);
    const key = `${screen}|${message}`;
    if (told.has(key) || !navigator.onLine) return;
    told.add(key);
    // Loaded here because what failed may be the part of the app that would send it.
    void import('./firebase').then(({ call }) => call('reportBrokenScreen', { screen, message, frames: framesOf(typeof e?.stack === 'string' ? e.stack : undefined), device: thisDevice(), version: VERSION })).catch(() => {});
  } catch {
    // Nothing more can be done from here.
  }
}
