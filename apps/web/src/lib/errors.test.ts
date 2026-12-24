import { describe, expect, it } from 'vitest';
import { OFFLINE_MESSAGE, describeError } from './errors';

const on = { online: true, emailVerified: true };
const err = (code: string, message: string) => Object.assign(new Error(message), { code });

describe('describeError', () => {
  it('shows a backend message without the status the SDK adds to it', () => {
    expect(describeError(err('functions/not-found', 'That group no longer exists. [404]'), on)).toBe('That group no longer exists.');
    expect(describeError(err('functions/failed-precondition', 'Verify your email address first. Check your inbox for the verification link. [400]'), on)).toBe('Verify your email address first. Check your inbox for the verification link.');
    expect(describeError(err('functions/permission-denied', 'Only group leaders can do that. [403]'), { online: true, emailVerified: false })).toBe('Only group leaders can do that.');
  });

  it('says a call that never got through is a connection problem', () => {
    expect(describeError(err('functions/internal', 'internal [0]'), on)).toBe(OFFLINE_MESSAGE);
    expect(describeError(err('functions/internal', 'internal'), { online: false, emailVerified: true })).toBe(OFFLINE_MESSAGE);
    expect(describeError(err('unavailable', 'Failed to get document because the client is offline.'), on)).toBe(OFFLINE_MESSAGE);
    expect(describeError(err('auth/network-request-failed', 'Firebase: A network AuthError has occurred. (auth/network-request-failed).'), on)).toBe(OFFLINE_MESSAGE);
  });

  it('never shows a bare code word', () => {
    for (const m of ['internal [500]', 'INTERNAL [500]', 'deadline-exceeded', 'deadline exceeded [504]', '']) expect(describeError(err('functions/internal', m), on)).toBe('Something went wrong. Please try again.');
    expect(describeError(undefined, on)).toBe('Something went wrong. Please try again.');
    expect(describeError(null, on)).toBe('Something went wrong. Please try again.');
  });

  it('explains a refused write: verify first, when that is what is missing', () => {
    const refused = err('permission-denied', 'Missing or insufficient permissions.');
    expect(describeError(refused, { online: true, emailVerified: false })).toMatch(/^Verify your email address first/);
    expect(describeError(refused, on)).toBe('You do not have permission to do that.');
  });

  it('keeps the sign-in wording', () => {
    expect(describeError(err('auth/wrong-password', 'Firebase: Error (auth/wrong-password).'), on)).toBe('That email and password do not match.');
    expect(describeError(err('auth/popup-closed-by-user', 'x'), on)).toBe('');
    expect(describeError(err('auth/too-many-requests', 'Firebase: Access to this account has been temporarily disabled. (auth/too-many-requests).'), on)).toBe('Access to this account has been temporarily disabled.');
    expect(describeError(new Error('Sign in to log your time.'), on)).toBe('Sign in to log your time.');
  });
});
