import { afterEach, describe, expect, it } from 'vitest';
import { secretValue } from './params';

const secret = (v: string | Error) => ({
  value() {
    if (v instanceof Error) throw v;
    return v;
  },
});

describe('secretValue', () => {
  afterEach(() => {
    delete process.env.TEST_SECRET;
  });

  it('returns the secret, trimmed', () => {
    expect(secretValue(secret('abc123'), 'TEST_SECRET')).toBe('abc123');
    expect(secretValue(secret('  abc123\n'), 'TEST_SECRET')).toBe('abc123');
  });

  it('falls back to the environment variable when the secret is empty or cannot be read', () => {
    process.env.TEST_SECRET = 'from-env';
    expect(secretValue(secret(''), 'TEST_SECRET')).toBe('from-env');
    expect(secretValue(secret(new Error('not available')), 'TEST_SECRET')).toBe('from-env');
  });

  it('is empty when nothing is set', () => {
    expect(secretValue(secret(''), 'TEST_SECRET')).toBe('');
    expect(secretValue(secret(new Error('not available')), 'TEST_SECRET')).toBe('');
  });

  it('treats the placeholder "disabled" as unset, in any case and with stray spaces', () => {
    for (const v of ['disabled', 'DISABLED', 'Disabled', '  disabled  ', 'disabled\n']) expect(secretValue(secret(v), 'TEST_SECRET')).toBe('');
    process.env.TEST_SECRET = ' Disabled ';
    expect(secretValue(secret(''), 'TEST_SECRET')).toBe('');
    expect(secretValue(secret(new Error('not available')), 'TEST_SECRET')).toBe('');
  });

  it('does not mistake a real key that merely contains the word', () => {
    expect(secretValue(secret('disabled-key-123'), 'TEST_SECRET')).toBe('disabled-key-123');
  });
});
