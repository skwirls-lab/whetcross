# Quality record

Measured in the build environment on 2026-12-15 against the production build served locally with gzip
(Firebase Hosting additionally uses Brotli and HTTP/2, so real numbers should be a little better).
Lighthouse 13, mobile emulation with simulated slow 4G.

## Lighthouse

| Page | Performance | Accessibility | Best practices | SEO | LCP |
|---|---|---|---|---|---|
| `/` (landing, signed out) | 84 | 100 | 96 | 100 | 3.9 s |
| `/read/JHN/3` (reader, signed out) | 83 | 100 | 96 | 100 | 4.0 s |
| `/signin` | 94 | 96 before fix | 96 | 100 | 0.8 s |

Notes:

- The one best-practices deduction is a console error from `apis.google.com` being unreachable in the build environment (Google sign-in helper). It should not occur on the real site.
- `/signin` lost accessibility points for a missing `<main>` landmark; fixed after this measurement (the sign-in and onboarding screens now have one).
- A real defect found by this pass and fixed: each verse in the reader had an `aria-label` of just "Verse N", which hid the verse's words from screen readers. The words are now the accessible name.
- Performance is bounded by the Firebase SDK (about 215 KB compressed for Auth and Firestore). It is cached after the first visit and by the service worker. Lighthouse dropped its separate PWA category; installability is covered by the manifest, the service worker, and the offline end-to-end test.

## Automated accessibility checks

`e2e/accessibility.spec.ts` checks Home, Reader, Groups, Prayer, Plans, Settings, the log sheet and Me at 360 px wide:
exactly one `<main>`, an accessible name on every button, link and input, and no horizontal overflow.

## Test suites

See `docs/FINAL_REPORT.md` for the counts from the final run.
