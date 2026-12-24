import { describe, expect, it } from 'vitest';
import { AREAS, areaOf, brokenScreenSchema, cleanFault, deviceOf, feedbackSchema, framesOf, screenOf } from './feedback';

describe('which screen', () => {
  it('says what kind of screen it was, and never what was on it', () => {
    expect(screenOf('/')).toBe('/');
    expect(screenOf('/groups')).toBe('/groups');
    expect(screenOf('/groups/Qk3fPz81', '?tab=plans')).toBe('/groups/…?tab=plans');
    expect(screenOf('/groups/Qk3fPz81', '?x=1&tab=feed&y=2')).toBe('/groups/…?tab=feed');
    for (const [path, search] of [['/read/JHN/3', '?v=16'], ['/u/abc123', ''], ['/join/xmps243xg5', ''], ['/search', '?q=my+secret+worry'], ['/post/p1', '?tab=Not%20A%20Tab']] as const) {
      const s = screenOf(path, search);
      expect(s).toMatch(/^\/[a-z]+(\/…)?$/);
      expect(brokenScreenSchema.shape.screen.safeParse(s).success).toBe(true);
    }
    // An address that is not one of ours could be anything, so it is not repeated.
    expect(screenOf('/Ruth%20Carter')).toBe('/…');
    expect(screenOf('/ruth')).toBe('/…');
    expect(screenOf('/privacy')).toBe('/privacy');
  });
  it('belongs to a part of the app a person would recognise', () => {
    expect(['/', '/read/JHN/3', '/groups/x', '/log', '/search', '/u/x', '/join/x', '/admin', '/nowhere'].map(areaOf)).toEqual(['home', 'read', 'groups', 'history', 'library', 'friends', 'signin', 'other', 'other']);
    expect(AREAS[areaOf('/plans/run/1')]).toBe('Plans');
  });
});

describe('what went wrong', () => {
  it('keeps what helps to find it', () => {
    expect(cleanFault("Cannot read properties of null (reading 'split')")).toBe("Cannot read properties of null (reading 'split')");
    expect(cleanFault("undefined is not an object (evaluating 'e.displayName.split')")).toBe("undefined is not an object (evaluating 'e.displayName.split')");
    expect(cleanFault('t.map is not a function')).toBe('t.map is not a function');
    expect(cleanFault('Failed to fetch dynamically imported module: https://x.web.app/assets/MePage-Ab12.js?v=1')).toBe('Failed to fetch dynamically imported module: MePage-Ab12.js');
  });
  it('takes out anything a person may have written or be known by', () => {
    for (const m of [
      `Unexpected token 'P', "Please pray for my sister" is not valid JSON`,
      'No user ruth.carter@example.com',
      'Missing document users/hT5kQ0aPz8YwLmN2xR7v/private/note',
      'Bad value “Ruth Carter” for name',
      'Call 5551234567 failed',
      `Cannot set property (reading "my own words here")`,
    ]) {
      const c = cleanFault(m);
      expect(c).not.toMatch(/sister|ruth|carter|hT5kQ|555123|own words/i);
      expect(c.length).toBeGreaterThan(3);
    }
    expect(cleanFault('x '.repeat(2000)).length).toBeLessThanOrEqual(200);
  });
  it('names the places in the program, in each browser’s way of writing them', () => {
    expect(framesOf('TypeError: x\n    at Kt (https://x.web.app/assets/index-Ab1_.js:12:3456)\n    at https://x.web.app/assets/react-Zz.js:1:22')).toEqual(['index-Ab1_.js:12:3456', 'react-Zz.js:1:22']);
    expect(framesOf('Kt@https://x.web.app/assets/HomePage-9x.js:3:44\n@https://x.web.app/assets/react-Zz.js:1:22')).toEqual(['HomePage-9x.js:3:44', 'react-Zz.js:1:22']);
    expect(framesOf(undefined)).toEqual([]);
  });
});

describe('what it was on', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
  it('is told no more finely than a person would', () => {
    expect(deviceOf(IPHONE, true)).toBe('iPhone, iOS 18, installed app');
    expect(deviceOf(IPHONE, false)).toBe('iPhone, iOS 18, Safari');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', false)).toBe('Android phone, Chrome');
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', false, true)).toBe('iPad, Safari');
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', false)).toBe('Windows, Edge');
    expect(deviceOf('', false)).toBe('Unknown device, another browser');
  });
});

describe('what the server accepts', () => {
  const good = { kind: 'idea', area: 'groups', screen: '/groups/…?tab=plans', text: 'A calendar would help.', device: 'iPhone, iOS 18, Safari', version: 'a1b2c3d', mayReply: false };
  it('feedback with words in it, about a part of the app', () => {
    expect(feedbackSchema.safeParse(good).success).toBe(true);
    expect(feedbackSchema.safeParse({ ...good, screen: null, area: 'other' }).success).toBe(true);
    for (const bad of [{ text: '  ' }, { text: 'x'.repeat(2001) }, { area: 'nowhere' }, { kind: 'rant' }, { screen: '/groups/Qk3fPz81' }, { version: '<script>' }]) expect(feedbackSchema.safeParse({ ...good, ...bad }).success).toBe(false);
  });
});
