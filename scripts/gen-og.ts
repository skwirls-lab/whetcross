/**
 * Draws the two link-preview pictures (apps/web/public/og), 1200 by 630: one for the site, one for invitations. Run it
 * again after a rename or a new logo: `npm run gen:og`. Needs Playwright's Chromium.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { BRAND } from '../packages/shared/src/brand';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'apps/web/public/og');
const data = (file: string, type: string) => `data:${type};base64,${readFileSync(resolve(root, 'apps/web/public', file)).toString('base64')}`;
const logo = data('icons/logo.svg', 'image/svg+xml');
const phone = data('marketing/accountability.webp', 'image/webp');

const base = (body: string, css: string) => `<!doctype html><style>
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;overflow:hidden;background:${BRAND.backgroundColor};color:#2b211a;font-family:Inter,system-ui,sans-serif;position:relative}
.brand{display:flex;align-items:center;gap:20px;font-size:38px;font-weight:600;letter-spacing:-.01em}.brand img{width:68px;height:68px;border-radius:16px}
h1{font-weight:700;letter-spacing:-.03em;line-height:1.05}p{color:#6b5d50}${css}</style>${body}`;

const pictures = {
  'home.png': base(
    `<div class="l"><div class="brand"><img src="${logo}">${BRAND.name}</div><h1>Keep each other in the Word.</h1><p>Bible reading accountability for partners and small groups. Free, with no ads.</p></div><div class="phone"><img src="${phone}"></div>`,
    `.l{position:absolute;left:72px;top:72px;width:650px}h1{font-size:84px;margin-top:64px}p{font-size:32px;line-height:1.4;margin-top:32px}.phone{position:absolute;right:76px;top:56px;width:340px;border:12px solid #4a3f38;border-radius:52px;overflow:hidden;box-shadow:0 30px 60px #0003}.phone img{width:100%;display:block}`,
  ),
  'invite.png': base(
    `<div class="c"><div class="people"><i>✓</i><b>+</b><i class="you">You</i></div><h1>You’re invited to read<br>the Bible together</h1><div class="brand"><img src="${logo}">${BRAND.name}</div></div>`,
    `body{background:${BRAND.themeColor};color:#fff}.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}.people{display:flex;align-items:center;gap:28px}.people i{font-style:normal;display:flex;align-items:center;justify-content:center;width:124px;height:124px;border-radius:50%;background:#f1e0cd;color:${BRAND.themeColor};font-size:60px;font-weight:700}.people .you{background:none;border:5px dashed #f1e0cd;color:#f1e0cd;font-size:36px}.people b{font-size:52px;font-weight:500;opacity:.8}h1{font-size:82px;margin:44px 0 48px}.brand{font-size:34px;opacity:.95}.brand img{width:56px;height:56px;border:2px solid #fff5}`,
  ),
};

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [name, html] of Object.entries(pictures)) {
  await page.setContent(html);
  await page.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
  await page.screenshot({ path: resolve(out, name) });
  console.log(`wrote apps/web/public/og/${name}`);
}
await browser.close();
