import { describe, expect, it } from 'vitest';
import { USAGE_ENDPOINT, usageUrl } from './bibleUsage';

describe('reporting that licensed text was shown', () => {
  it('makes the request API.Bible documents: every token, a device, a visit, and nothing else', () => {
    const url = new URL(usageUrl(USAGE_ENDPOINT, ['G0w+/=&x', 'second'], 'device-1', 'visit-1'));
    expect(url.origin + url.pathname).toBe('https://fums.api.bible/f3');
    expect(url.searchParams.getAll('t')).toEqual(['G0w+/=&x', 'second']);
    expect(url.searchParams.get('dId')).toBe('device-1');
    expect(url.searchParams.get('sId')).toBe('visit-1');
    expect([...new Set(url.searchParams.keys())].sort()).toEqual(['dId', 'sId', 't']);
  });
});
