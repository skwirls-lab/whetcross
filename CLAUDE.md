# Orientation

A Bible reading and accountability PWA. Product spec: `WHETCROSS_BUILD_INSTRUCTIONS.md`. Build state: `docs/PROGRESS.md`,
`docs/DECISIONS.md`, `docs/BLOCKED.md`. Design: `docs/ARCHITECTURE.md`. The product name is a single value in
`packages/shared/src/brand.ts`; never hardcode it.

## Layout

| Path | What |
|---|---|
| `apps/web` | React 19 + Vite + Tailwind 4 PWA. Screens in `src/features/<area>`, shared UI in `src/components`, Firebase and stores in `src/lib`. Conventions: `docs/FRONTEND_CONVENTIONS.md`. |
| `functions` | Cloud Functions (2nd gen, Node 22). One callable `api` dispatches actions registered with `action()` in `src/core.ts`; `aiAssistant` and `bibleProxy` are separate. Bundled by esbuild to `lib/`. |
| `packages/shared` | Types, zod schemas, Bible references, streak/XP math, plans, AI validation, review rules. Imported as `@app/shared` by web, functions, and scripts. |
| `packages/bible-data` | KJV, ASV, WEB, BSB as per-book JSON plus a manifest. Regenerate with `npm run import:bible`. |
| `tests/rules`, `tests/integration`, `e2e` | Security rules tests, function tests on emulators, Playwright flows. |
| `scripts` | Bible import, demo seed, reviewer evaluation, prompt doc generation. |

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Emulators + demo data + web app. Sign in as `ruth@example.com` / `password123` (admin: `admin@example.com`). |
| `npm run gate:fast` | Lint, typecheck, unit tests. Run before every commit. |
| `npm run test:rules` / `test:functions` / `test:e2e` | Each starts its own emulators. |
| `npm run gate:phase` | Everything above plus the production build. |
| `npm run eval:review` | Runs the devotional reviewer over the fixtures (needs `OPENROUTER_API_KEY` for a real run). |
| `npm run gen:og` | Redraws the link-preview pictures in `apps/web/public/og` (after a rename or new logo). |
| `npm run docs:prompts` | Regenerates `docs/AI_PROMPTS.md` from the prompts in code. |

## Rules that must not be broken

- The AI never supplies Scripture text. Models return references; the app renders text from `packages/bible-data`. All model output goes through `validateAnswer` or `normalizeReview`.
- Review fails closed: a model error holds a public devotional for a person.
- Private by default: nothing about a person's reading is visible to anyone unless they shared it. Group progress shows counts, never who, EXCEPT in a group whose owner has turned on open accountability (`openAccountability` on the group, owner only, through Functions): there, members see each other's daily read / minutes / chapters from that day on (`groups/{id}/memberDays`), never notes, titles, or unshared passages, and never earlier history. Partners may be notified of the same facts (`functions/src/partners.ts`); a passage is named only if that reading was shared with that very group. Every member is told when it changes and before joining. `groups/{id}/internal` is never client-readable.
- No individual leaderboards, XP, or levels. Collective progress belongs to groups only.
- Clients write only what `firestore.rules` allows (their own sessions, notes, settings, comments, reactions). Everything derived is written by Functions, idempotently: replace computed values, do not increment.
- No secrets in the repo and no service account keys anywhere. Deploys are keyless from GitHub Actions on `main` (`docs/SETUP_CLOUD_SHELL.md`).
- Never weaken or skip a test to pass a gate. Record real choices in `docs/DECISIONS.md`.
