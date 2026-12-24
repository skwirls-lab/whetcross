/**
 * Hearing from the people who use the app: what they write, and screens that broke for them. Everything here decides
 * what leaves a device, so it is kept in one place, used on both sides, and tested.
 */
import { z } from 'zod';

/** The parts of the app a person can say their feedback is about, by the first word of the address. */
export const AREAS = {
  home: 'Home',
  read: 'The Bible reader',
  history: 'Logging my reading',
  groups: 'Groups',
  plans: 'Plans',
  prayer: 'Prayer',
  friends: 'Friends',
  post: 'Posts and comments',
  churches: 'Church',
  assistant: 'Asking a question',
  notifications: 'Notifications',
  library: 'My library and search',
  me: 'My progress',
  settings: 'Settings',
  signin: 'Signing in and joining',
  other: 'Something else',
} as const;
export type Area = keyof typeof AREAS;
const SAME: Record<string, Area> = { '': 'home', log: 'history', search: 'library', u: 'friends', join: 'signin', welcome: 'signin' };

const PAGES = new Set(['admin', 'about', 'terms', 'privacy', 'guidelines']);

/** Which part of the app an address belongs to. */
export function areaOf(pathname: string): Area {
  const first = pathname.split('/')[1] ?? '';
  return SAME[first] ?? (first in AREAS ? (first as Area) : 'other');
}

/**
 * The kind of screen an address is, without what was on it: which group, whose profile, which chapter, and which
 * invitation are all left out. `/groups/abc123?tab=plans` becomes `/groups/…?tab=plans`.
 */
export function screenOf(pathname: string, search = ''): string {
  const [, first = '', ...rest] = pathname.split('/');
  const tab = /[?&]tab=([a-z]{1,20})(?:&|$)/.exec(search)?.[1];
  return `/${first in SAME || first in AREAS || PAGES.has(first) ? first : '…'}${rest.some(Boolean) ? '/…' : ''}${tab ? `?tab=${tab}` : ''}`;
}
const SCREEN = /^\/(?:[a-z-]{0,24}|…)(?:\/…)?(?:\?tab=[a-z]{1,20})?$/;

/** The kind of device and browser, no finer than a person would say it themselves. */
export function deviceOf(userAgent: string, installed: boolean, touch = false): string {
  const ios = /\((?:iPhone|iPod)[^)]*OS (\d+)_/.exec(userAgent)?.[1];
  // An iPad says it is a Mac; only the touch screen gives it away.
  const ipad = /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touch);
  const kind = ios ? `iPhone, iOS ${ios}` : ipad ? 'iPad' : /Android/.test(userAgent) ? (/Mobile/.test(userAgent) ? 'Android phone' : 'Android tablet') : /Windows/.test(userAgent) ? 'Windows' : /Macintosh/.test(userAgent) ? 'Mac' : /CrOS/.test(userAgent) ? 'Chromebook' : /Linux/.test(userAgent) ? 'Linux' : 'Unknown device';
  const browser = /EdgA?\/|EdgiOS\//.test(userAgent) ? 'Edge' : /SamsungBrowser\//.test(userAgent) ? 'Samsung Internet' : /Firefox\/|FxiOS\//.test(userAgent) ? 'Firefox' : /Chrome\/|CriOS\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : 'another browser';
  return `${kind}, ${installed ? 'installed app' : browser}`;
}

/**
 * What went wrong, with anything a person might have written or be known by taken out. Error messages can quote the
 * data they tripped over, so quoted words stay only where they name a piece of the program.
 */
export function cleanFault(message: string): string {
  return message
    .slice(0, 1000)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…')
    .replace(/https?:\/\/\S+/g, (u) => u.split(/[?#]/)[0]!.split('/').pop()?.replace(/[^\w.-]/g, '') || '…')
    .replace(/((?:reading|evaluating|setting|property|properties of|import) )?(["'“‘`])(.*?)(["'”’`])/g, (_all, before: string | undefined, _q: string, inside: string) => `${before ?? ''}${before && /^[\w$.()[\]]{1,60}$/.test(inside) ? `'${inside}'` : '…'}`)
    .replace(/\b[A-Za-z0-9_-]{16,}\b/g, '…')
    .replace(/\d{4,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** The first places in the program's own files that an error came from. Names of files and positions, nothing else. */
export function framesOf(stack: string | undefined): string[] {
  return [...(stack ?? '').matchAll(/([\w-]{1,60}\.js):(\d{1,7}):(\d{1,7})/g)].slice(0, 4).map((m) => `${m[1]}:${m[2]}:${m[3]}`);
}

export const FEEDBACK_KINDS = { problem: 'Something is not right', idea: 'An idea', good: 'Something I like' } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
export const FEEDBACK_MAX = 2000;

const screen = z.string().max(60).regex(SCREEN);
const device = z.string().trim().min(1).max(60);
const version = z.string().regex(/^[\w.-]{1,20}$/);

export const feedbackSchema = z.object({
  kind: z.enum(['problem', 'idea', 'good']),
  area: z.enum(Object.keys(AREAS) as [Area, ...Area[]]),
  /** The screen they were on, if that is the part they say it is about. */
  screen: screen.nullable(),
  text: z.string().trim().min(3).max(FEEDBACK_MAX),
  device,
  version,
  mayReply: z.boolean(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

export const brokenScreenSchema = z.object({ screen, message: z.string().trim().min(1).max(200), frames: z.array(z.string().regex(/^[\w-]{1,60}\.js:\d{1,7}:\d{1,7}$/)).max(4), device, version });
export type BrokenScreenInput = z.infer<typeof brokenScreenSchema>;

export interface Feedback extends Omit<FeedbackInput, 'mayReply'> {
  uid: string;
  name: string;
  /** Their email address, only if they said they may be written back to. */
  replyTo: string | null;
  status: 'open' | 'done';
  createdAt: unknown;
}
export interface BrokenScreen extends Omit<BrokenScreenInput, 'device'> {
  devices: string[];
  /** Versions of the app it was seen in. */
  versions: string[];
  count: number;
  status: 'open' | 'done';
  firstAt: unknown;
  lastAt: unknown;
}
