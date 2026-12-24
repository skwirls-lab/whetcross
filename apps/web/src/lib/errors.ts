/** Turns whatever an SDK threw into a sentence for a person. No Firebase imports, so the wording is unit-testable. */

export const OFFLINE_MESSAGE = 'You appear to be offline. Try again when you have a connection.';
const GENERIC = 'Something went wrong. Please try again.';
const VERIFY = 'Verify your email address first. Check your inbox for the verification link.';

const AUTH: Record<string, string> = {
  'auth/invalid-credential': 'That email and password do not match.',
  'auth/wrong-password': 'That email and password do not match.',
  'auth/user-not-found': 'That email and password do not match.',
  'auth/email-already-in-use': 'An account with that email already exists.',
  'auth/weak-password': 'Choose a password with at least 6 characters.',
  'auth/popup-closed-by-user': '',
  'auth/cancelled-popup-request': '',
  'auth/popup-blocked': 'Your browser kept the Google window from opening. Tap the button once more.',
};

export interface ErrorContext {
  online: boolean;
  /** False when someone is signed in whose email is not verified: the usual reason a direct write is refused. */
  emailVerified: boolean;
}

export function describeError(e: unknown, ctx: ErrorContext): string {
  const raw = (e as { message?: string } | null)?.message ?? '';
  const code = (e as { code?: string } | null)?.code ?? '';
  if (code in AUTH) return AUTH[code]!;
  // The Functions SDK ends every message with the HTTP status, "… [404]". Status 0 means nothing answered.
  const status = /\s*\[(\d+)\]$/.exec(raw);
  const msg = raw
    .replace(/\s*\[\d+\]$/, '')
    .replace(/^Firebase: /, '')
    .replace(/\s*\(.*\)\.?$/, '')
    .trim();
  if (status?.[1] === '0' || code.includes('unavailable') || code === 'auth/network-request-failed' || /network|offline/i.test(raw)) return OFFLINE_MESSAGE;
  // A bare code word ("internal", "deadline-exceeded") is the SDK talking to itself, not a message.
  const bare = !msg || /^[a-z]+(?:[-_ ][a-z]+)?$/i.test(msg);
  if (code.includes('permission-denied') && (bare || /insufficient permissions/i.test(msg))) return ctx.emailVerified ? 'You do not have permission to do that.' : VERIFY;
  if (bare) return ctx.online ? GENERIC : OFFLINE_MESSAGE;
  return msg;
}
