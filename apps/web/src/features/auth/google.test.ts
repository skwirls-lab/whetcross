import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** `google.ts` relies on two members of the SDK that are not part of its public types. This notices if they change. */
describe('the Auth SDK still has what google.ts relies on', () => {
  const root = dirname(createRequire(import.meta.url).resolve('@firebase/auth/package.json'));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { browser?: string; module?: string };
  const entry = join(root, 'dist/esm/index.js');
  const chunk = /from '(\.\/index-[\w-]+\.js)'/.exec(readFileSync(entry, 'utf8'))?.[1];
  const code = readFileSync(join(dirname(entry), chunk!), 'utf8');

  it('is the build this reads', () => {
    expect(JSON.stringify(pkg)).toContain('dist/esm/index.js');
  });
  it('the helper has _initialize and _shouldInitProactively, and is made with `new` without arguments', () => {
    const cls = /class BrowserPopupRedirectResolver \{[\s\S]*?\n\}/.exec(code)?.[0] ?? '';
    expect(cls).toContain('_initialize(auth) {');
    expect(cls).toContain('get _shouldInitProactively()');
    expect(cls).toMatch(/constructor\(\) \{/);
    expect(code).toContain('const browserPopupRedirectResolver = BrowserPopupRedirectResolver;');
  });
  it('starting without a helper is what keeps the start from waiting for it', () => {
    expect(code).toMatch(/if \(this\._popupRedirectResolver\?\._shouldInitProactively\) \{[\s\S]{0,200}await this\._popupRedirectResolver\._initialize\(this\);/);
  });
});
