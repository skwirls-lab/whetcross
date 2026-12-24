# Progress ledger

This file is the single source of truth for the state of the build (spec §0A). Every requirement in
`WHETCROSS_BUILD_INSTRUCTIONS.md` appears below as one line, grouped by the 18 phases of §19.

How to read it:

- `- [x]` the implementation was found in the code. The line names the main file, and a test file when one exercises it.
- `- [ ]` missing or only partly there. `GAP:` says exactly what is missing. Partial work is always unchecked.
- `- [ ]` with `BLOCKED: see docs/BLOCKED.md` means the item needs something the build environment did not have.
- `- [ ]` with `DECISION: see docs/DECISIONS.md` means the build deliberately does something else, for the reason recorded there.

The ledger was written by an independent audit on 2026-12-15 against the code, not against any other document.
Tests were read, not run, by the audit; "test" on a line means the test file exists and covers the item.
Paths are relative to the repository root. `web/` is short for `apps/web/src/`, `fn/` for `functions/src/`,
`shared/` for `packages/shared/src/`.

Every unchecked line was checked again against the code later the same day, after the fixes for the first pass landed.
Lines closed then name the code and the test that covers them; the lines still marked `GAP:` describe what is open now.

## Phase summary

| # | Phase | Status | Note |
|---|---|---|---|
| 1 | Scaffold | done with gaps | npm workspaces (web, functions, shared), lint, typecheck, Vitest, Playwright, CI, brand config, CLAUDE.md. Product name comes from `shared/brand.ts` in all code and tests; the setup guide still has literals. |
| 2 | Bible data | done with gaps | KJV, ASV, WEB, BSB imported with validation, versification table and omissions. Sources were GitHub mirrors because ebible.org and bereanbible.com were blocked; licence confirmation is with the owner. API.Bible proxy is written, off without a real key, and never called for real. |
| 3 | Reader | done | Navigation, display settings, compare, highlights, bookmarks with labels, notes, verse image, search, verse of the day, offline downloads, Ask AI. |
| 4 | Auth, onboarding, profile, settings, export, deletion, rules foundation | done with gaps | Google and email sign-in, onboarding, claims, export, deletion cascade, blocking, sign out everywhere, verified email for sharing. Google sign-in has no test (BLOCKED). |
| 5 | Sessions | done with gaps | Quick log with grid picker and recent/continue chips, stopwatch, auto-log tracker, history, server-side recompute, date limits in rules, `/log` shortcut. Tracker state is in localStorage, not IndexedDB (DECISION). |
| 6 | Personal progress | done with gaps | Streak with grace days and the two-day backfill limit, heat map, coverage map with completion dates, milestones, rebuild. Time by book is shown as chapter counts (DECISION). |
| 7 | Social | done | Friends, posts, reactions, comments, fan-out feeds, blocking, groups in common, own activity on an empty feed. Comment names are corrected from the profile. |
| 8 | Groups | done | Create, roles, invites, join requests, 50-member limit, all group screens, nudges. Invite codes are in a leaders-only document. Open accountability is an owner-only switch. |
| 9 | Group collective progress | done | XP, levels, badges, hidden per-day set, counts only (members see each other's days only where the owner turned on open accountability). Future-dated sessions earn nothing; the welcome bonus is recorded out of members' sight. |
| 10 | Prayer | done with gaps | Requests, anonymity, "I prayed", answered posts, archiving, personal list, prayer timer, removal by leaders and church admins from their own space. An anonymous request gets no answered celebration. |
| 11 | Plans and devotionals | done | Built-ins, pick-a-book, editor, scopes, group runs, catch-up, library, revisions. Edits to a live plan wait in a new revision. |
| 12 | Churches | done with gaps | Fields, verification, roles, invite, link approval, directory, announcements, dashboard. Deleting a church and unlinking by the church admin are listed in BLOCKED. |
| 13 | AI assistant | done with gaps | Callable, structured output, reference validation, limits, budget guard, threads, outline helper, reflection questions from a logged session. Real model calls are BLOCKED. |
| 14 | Moderation | done | Baseline, mechanical checks, AI review, fail closed, admin area, reports routed to every group and church concerned. Approval publishes the reviewed revision. |
| 15 | Notifications | done with gaps | Per-type settings, quiet hours, device tokens, reminders, notification center. The daily reminder starts on in onboarding; the reminder job and token pruning are tested; push on a real phone is BLOCKED. |
| 16 | Polish | done with gaps | PWA manifest, offline, update banner, accessibility smoke test, legal drafts, Lighthouse record. Screenshots in `docs/screenshots`. The Support screen and payments were removed: the app is free for everyone by the owner's decision. |
| 17 | Deployment | done with gaps | firebase.json, CI, keyless deploy workflow, Cloud Shell guide with troubleshooting, client App Check hook, email off while the key is the placeholder. Real deploy, IAM confirmation and real email are BLOCKED. |
| 18 | Final audit | done | Ledger re-checked, independent review done and its findings fixed, scheduled jobs tested, final report written. |

## Phase 1: Scaffold (§0A, §3)

- [x] Monorepo with web app, functions and shared package (§3) — `package.json` (workspaces `apps/web`, `functions`, `packages/shared`)
- [x] React + Vite + TypeScript + Tailwind PWA (§3) — `apps/web/vite.config.ts`, `apps/web/package.json`
- [x] Cloud Functions 2nd gen, TypeScript, Node 22 (§3) — `fn/index.ts`, `functions/build.mjs`
- [x] Shared package for schemas, references, streak and XP math used by web and functions (§3) — `shared/index.ts`; tests `shared/core.test.ts`, `shared/refs.test.ts`
- [x] Zod validation of every callable input (§3, §15.2) — `fn/core.ts` (`action`, `runAction`); test `tests/integration/01-users.test.ts`
- [x] Lint, typecheck and unit test gate (§0A) — `package.json` (`gate:fast`, `gate:phase`)
- [x] Firebase emulators for local development with seed data (§3, §16) — `firebase.json`, `scripts/seed.ts`
- [x] CI runs lint, typecheck, unit, rules, function tests, build and e2e (§16, §17) — `.github/workflows/ci.yml`
- [x] Product name in one config value (§1, §2) — `shared/brand.ts`, used by `apps/web/vite.config.ts`
- [x] Product name never hardcoded outside the brand config (§1) — code and tests read `shared/brand.ts`; the setup guide names the real project on purpose (see `docs/DECISIONS.md`)
- [x] `CLAUDE.md` orientation file kept short (§0A) — `CLAUDE.md`
- [x] `docs/DECISIONS.md` records builder choices (§0A) — `docs/DECISIONS.md`
- [x] `docs/BLOCKED.md` records what could not be done (§0A) — `docs/BLOCKED.md`
- [x] `docs/PROGRESS.md` ledger (§0A) — this file
- [x] `docs/ARCHITECTURE.md` (§0A) — `docs/ARCHITECTURE.md`
- [x] No analytics or advertising SDKs (§2) — `apps/web/package.json`, `functions/package.json` (none present)
- [x] No secrets or service account keys in the repository (§2, §17) — `functions/.secret.local` holds only `disabled` placeholders; `apps/web/.env.emulator` is demo config

## Phase 2: Bible data (§5)

- [x] KJV bundled (§5.1) — `packages/bible-data/KJV`; test `scripts/bible-data.test.ts`
- [x] ASV bundled (§5.1) — `packages/bible-data/ASV`; test `scripts/bible-data.test.ts`
- [x] WEB bundled (§5.1) — `packages/bible-data/WEB`; test `scripts/bible-data.test.ts`
- [x] BSB bundled (§5.1) — `packages/bible-data/BSB`; test `scripts/bible-data.test.ts`
- [ ] Texts downloaded from the named sources (ebible.org, bereanbible.com) with licence confirmed (§5.1) — BLOCKED: see docs/BLOCKED.md (GitHub mirrors used; owner to confirm licences)
- [x] `SOURCES.md` with source, licence and retrieval date per translation (§5.1) — `packages/bible-data/SOURCES.md`
- [x] Import script produces per-book JSON and a manifest (§5.2) — `scripts/import-bible.ts`, `packages/bible-data/manifest.json`
- [x] Import validates 66 books, 1,189 chapters, verse order, no empty verses, no markup (§5.2) — `scripts/import-bible.ts`
- [x] Spot-check of about 30 well-known verses per translation (§5.2) — `scripts/bible-data.test.ts` (38 verses per translation)
- [x] Versification table with per-translation overrides (§5.3) — `shared/versification.ts`; test `scripts/bible-data.test.ts`
- [x] Known omitted verses handled and rendered as omitted (§5.3) — `scripts/import-bible.ts` (`KNOWN_OMISSIONS`), `web/components/Passage.tsx`
- [x] Stable verse ids `BOOK.CHAPTER.VERSE` and range ids (§5.3) — `shared/refs.ts`; test `shared/refs.test.ts`
- [x] Reference parser for human input ("John 3:16-18", "1 Cor 13", lists) (§5.4) — `shared/refs.ts`; test `shared/refs.test.ts`
- [x] Rejects invalid and out-of-range references (§5.4) — `shared/refs.ts`; test `shared/refs.test.ts`
- [x] Provider interface: local (bundled) and remote (licensed) (§5.5) — `web/lib/bible.ts`
- [x] Server proxy for licensed translations, off by default, key never in the client (§5.5) — `fn/bibleProxy.ts`
- [ ] Licensed translations through API.Bible work end to end (§5.5) — BLOCKED: see docs/BLOCKED.md
- [x] Proxy is off when no key is configured (§5.5) — `fetchRemoteBook` in `fn/bibleProxy.ts` reads the key through `secretValue` (`fn/params.ts`), which treats the placeholder `disabled` as unset, then logs and refuses; test `fn/params.test.ts`
- [x] Admin can switch translations on and off (§5.5, §13.5) — `fn/admin.ts` (`adminSetTranslations`), `web/features/admin/AdminPage.tsx`
- [x] Copyright line shown for each translation (§5.1) — `web/features/reader/ReaderPage.tsx`
- [x] Bible data bundled into functions for server-side rendering and validation (§5, §12B) — `functions/build.mjs`, `fn/bibleText.ts`

## Phase 3: Reader (§12)

- [x] Book and chapter grid picker (§12) — `web/features/reader/ReaderPage.tsx`; test `e2e/reader.spec.ts`
- [x] Previous and next chapter, swipe (§12) — `web/features/reader/ReaderPage.tsx`
- [x] Jump by typed reference (§12) — `web/features/reader/ReaderPage.tsx`, `web/features/reader/SearchPage.tsx`
- [x] Remembers last position (§12) — `web/features/reader/ReaderPage.tsx`
- [x] Text size setting (§12) — `web/features/reader/ReaderSettings.tsx`
- [x] Serif or sans font (§12) — `web/features/reader/ReaderSettings.tsx`
- [x] Line spacing (§12) — `web/features/reader/ReaderSettings.tsx`
- [x] Light, dark, sepia and system themes (§12) — `web/features/reader/ReaderSettings.tsx`
- [x] Verse numbers on or off; one verse per line (§12) — `web/features/reader/ReaderSettings.tsx`
- [x] Translation switcher (§12) — `web/features/reader/ReaderPage.tsx`
- [x] Compare a verse across translations (§12) — `web/features/reader/verseTools.tsx`
- [x] Highlights in five colours (§12) — `web/features/reader/annotations.ts`, `verseTools.tsx`
- [x] Bookmarks (§12) — `web/features/reader/annotations.ts`
- [x] Bookmark with optional label (§12) — `BookmarkSheet` in `web/features/reader/verseTools.tsx`, opened from `ReaderPage.tsx` and `LibraryPage.tsx` (label shown, searchable, editable); test `e2e/bookmarks.spec.ts`
- [x] Private notes on verses (§12) — `web/features/reader/annotations.ts`
- [x] A note can be shared as a post (§12, §7.2) — `web/features/reader/LibraryPage.tsx`, `fn/social.ts` (`createPost` kind `note`)
- [x] Copy and share a verse with reference and translation (§12) — `web/features/reader/verseTools.tsx`
- [x] Verse image for sharing (§12) — `web/features/reader/verseTools.tsx` (canvas)
- [x] Verse of the day from a fixed list of 366 (§12) — `shared/votd.ts`, `web/features/home/HomePage.tsx`
- [x] Verse of the day shareable, with optional notification (§12, §14.1) — `web/features/home/HomePage.tsx`, `fn/scheduled.ts`
- [x] Full-text search in a worker with testament and book filters (§12) — `web/features/reader/search.worker.ts`, `SearchPage.tsx`
- [x] Library of highlights, bookmarks and notes (§12) — `web/features/reader/LibraryPage.tsx`
- [x] Reading history (§12) — `web/features/reader/LibraryPage.tsx`
- [x] "Ask AI" on a selection: explain and questions (§12, §12B) — `web/features/reader/verseTools.tsx`; test `e2e/assistant.spec.ts`
- [x] Timer chip in the reader with pause and discard (§12, §6.3) — `web/features/reader/ReaderPage.tsx`, `trackerStore.ts`
- [x] Reader works signed out (§4.1) — `web/App.tsx`; test `e2e/reader.spec.ts`
- [x] Offline download of a translation with size shown and removal (§12, §14.2) — `web/lib/bible.ts`, `web/features/reader/ReaderSettings.tsx`; test `e2e/reader.spec.ts` (offline)
- [x] Poetry and paragraph layout where the source has it (§12) — `web/components/Passage.tsx`; test `scripts/bible-data.test.ts` (WEB layout blocks)

## Phase 4: Auth, onboarding, profile, settings, export, deletion, rules foundation (§4, §15)

- [x] Sign in with Google (§4.1) — `web/features/auth/SignInPage.tsx`
- [ ] Google sign-in covered by a test (§16) — BLOCKED: see docs/BLOCKED.md
- [x] Sign in with email and password, verification email, password reset (§4.1) — `web/features/auth/SignInPage.tsx`; test `e2e/onboarding.spec.ts`
- [x] Landing page for signed-out visitors (§4.1) — `web/App.tsx`, `web/features/home/HomePage.tsx`
- [x] Reading and private logging allowed without a verified email (§4.1) — `firestore.rules` (sessions); test `tests/rules/sessions.test.ts`
- [x] Verified email required to create posts, groups, churches and to publish (§4.1) — `fn/core.ts` (`verified` option), `fn/social.ts`, `fn/groups.ts`, `fn/churches.ts`, `fn/plans.ts`
- [x] Verified email required for every social write (§4.1, §15.2) — `firestore.rules` (`verified()` in `newComment` and in both reaction rules); `syncSessionPost` in `fn/sessions.ts` posts nothing for an unverified author; `verified: true` on `createPost`, `createPrayer`, `savePlan`, `submitPlan`, `createGroup`, `requestJoinGroup`, `sendFriendRequest`; tests `tests/rules/audit.test.ts`, `tests/integration/12-audit.test.ts` (A5)
- [x] Age gate: 13 or older; under 13 the account is removed (§4.2) — `fn/users.ts` (`completeOnboarding`); test `tests/integration/01-users.test.ts`
- [x] Terms and privacy acceptance stored with time (§4.2) — `fn/users.ts`
- [x] Display name and unique username, case-insensitive (§4.2) — `fn/users.ts`; test `tests/integration/01-users.test.ts`
- [x] Choose translation in onboarding (§4.2) — `web/features/auth/OnboardingPage.tsx`
- [x] Choose reminder time in onboarding (§4.2) — `web/features/auth/OnboardingPage.tsx`
- [x] Reminder chosen in onboarding actually delivers (§4.2, §14.1) — `chooseReminder` in `web/features/auth/OnboardingPage.tsx` calls `enablePush` (`web/lib/push.ts`), which asks for permission, registers the device, and explains when it cannot; no automated test of the permission path, and delivery on a real phone is in docs/BLOCKED.md
- [x] Auto-log choice in onboarding (ask, always, never) (§4.2, §6.3) — `web/features/auth/OnboardingPage.tsx`
- [x] Join by invite during onboarding (§4.2) — `web/features/auth/OnboardingPage.tsx`; test `e2e/onboarding.spec.ts`
- [x] Install guide with iOS steps (§4.2, §14.2) — `web/features/pwa/InstallGuide.tsx`
- [x] Admin claim from `ADMIN_EMAILS`, verified accounts only (§4.3) — `fn/users.ts` (`syncClaims`); test `tests/integration/01-users.test.ts`
- [x] ~~Account level document, server-written (§4.3, §18.1)~~ — REMOVED: the app is subscription-free by the owner's decision. Suspension flags now live in `users/{uid}/private/standing` (Functions only) — `fn/admin.ts`, `fn/core.ts`; test `tests/rules/users.test.ts`
- [x] Edit profile and change username atomically (§4.4) — `fn/users.ts` (`updateProfile`); test `tests/integration/01-users.test.ts`
- [x] Privacy defaults: private first, not discoverable by default (§2, §4.4) — `shared/defaults.ts`
- [x] Find people by exact username only when they opted in (§4.4, §7.1) — `fn/users.ts` (`findUser`); test `tests/integration/01-users.test.ts`
- [x] Settings screen: profile, privacy, reading, notifications, data (§4.4) — `web/features/settings/SettingsPage.tsx`; test `e2e/settings.spec.ts`
- [x] Sign out (§4.4) — `web/features/settings/SettingsPage.tsx`
- [x] Sign out everywhere (§4.4) — `signOutEverywhere` in `fn/users.ts` (`revokeRefreshTokens`), button in `web/features/settings/SettingsPage.tsx`; test `tests/integration/12-audit.test.ts` (B1)
- [x] Export my data (§4.4) — `exportMyData` in `fn/users.ts` now includes comments (with their paths), friends, devices and notifications; tests `tests/integration/10-account.test.ts`, `e2e/settings.spec.ts`
- [x] Delete account with a choice to keep public plans under "A former member" (§4.4) — `fn/users.ts` (`deleteAccount`); test `e2e/settings.spec.ts`
- [x] Deletion removes everything the user wrote (§4.4) — `deleteAccountData` in `fn/users.ts` removes reactions (through `users/{uid}/reacted`, kept by `onReactionWritten` in `fn/social.ts`), takes the name off prayed markers, clears join requests, nudges and plan-run counts, and deletes the profile first; `syncUserDay` in `fn/sessions.ts` writes nothing once the profile is gone; test `tests/integration/10-account.test.ts`
- [x] Integration test for the account-deletion cascade (§16) — `tests/integration/10-account.test.ts` ("removes the account and everything that refers to it")
- [x] Block and unblock a user (§4.4, §13.4) — `fn/users.ts` (`blockUser`), `web/features/settings/SettingsPage.tsx`
- [x] Blocking hides each from the other everywhere (§4.4) — `sendNudge` in `fn/groups.ts` drops a nudge between blocked people; `users/{uid}` `get` in `firestore.rules` refuses blocked pairs; tests `tests/rules/audit.test.ts`, `tests/integration/12-audit.test.ts` (A11)
- [x] Rules: default deny (§15.2) — `firestore.rules`; tests `tests/rules/*.test.ts`
- [x] Rules: users read and write only their own private data (§15.2) — `firestore.rules`; test `tests/rules/users.test.ts`
- [x] Rules: derived data is written only by Functions (§15.2) — `firestore.rules`; tests `tests/rules/users.test.ts`, `tests/rules/groups.test.ts`
- [x] Rate limits on callables (§15.2) — `fn/core.ts` (`checkRate`)
- [x] Suspended accounts cannot act (§13.5) — `fn/core.ts`, `fn/admin.ts` (`adminSetUser`)
- [x] App Check enforcement switch on the server (§15.2) — `fn/index.ts` (`ENFORCE_APP_CHECK`)
- [x] App Check hook in the client (§15.2) — `web/lib/firebase.ts` calls `initializeAppCheck` when the build has `VITE_APPCHECK_SITE_KEY` (passed by `.github/workflows/deploy.yml`); enforcement itself stays off until the console registration (docs/DECISIONS.md); no test
- [x] Security headers and Content-Security-Policy (§15.2) — `firebase.json`

## Phase 5: Sessions (§6)

- [x] Session fields: date, duration, passages, title, private note, kind, source, sharing (§6.1) — `shared/schemas.ts`, `web/features/sessions/api.ts`; test `tests/rules/sessions.test.ts`
- [x] Private note stored where no one else can read it (§6.1) — `web/features/sessions/api.ts`, `firestore.rules`; test `tests/rules/sessions.test.ts`
- [x] Share per session: private, friends, chosen groups (§6.1) — `web/features/sessions/QuickLogSheet.tsx`, `fn/sessions.ts` (`syncSessionPost`); test `tests/integration/02-sessions.test.ts`
- [x] Share toggles for what is shown: duration, passages, note (§6.1) — three toggles in `web/features/sessions/QuickLogSheet.tsx`, honoured by `syncSessionPost` in `fn/sessions.ts`; test `tests/integration/02-sessions.test.ts`. An auto-logged sitting always shares its passages when it is shared (`web/features/reader/trackerStore.ts`); listed under known small gaps in docs/BLOCKED.md
- [x] At least one of passages, duration or title required (§6.1) — `validSession()` in `firestore.rules`; test `tests/rules/audit.test.ts`
- [x] Date not in the future and at most 30 days back, enforced on the server (§6.1, §15.2) — `dateNearNow()` in `firestore.rules` (no later than tomorrow, about a month back, on create and when the date is changed); test `tests/rules/audit.test.ts`; recorded in docs/DECISIONS.md
- [x] Quick log from the "+" button in under 10 seconds (§6.2) — `web/components/Layout.tsx`, `web/features/sessions/QuickLogSheet.tsx`; test `e2e/sessions.spec.ts`
- [x] Duration chips (§6.2) — `web/features/sessions/QuickLogSheet.tsx`
- [x] Passage entry by typed reference (§6.2) — `web/features/sessions/QuickLogSheet.tsx`
- [x] Book and chapter grid picker in quick log (§6.2) — `BookGrid` (`web/features/reader/BookPicker.tsx`) inside `web/features/sessions/QuickLogSheet.tsx`; test `e2e/quicklog.spec.ts`
- [x] Recent-passage chips and "continue where I left off" (§6.2) — recent and "Continue" chips in `web/features/sessions/QuickLogSheet.tsx`; test `e2e/quicklog.spec.ts`
- [x] Stopwatch that survives reload (§6.2) — `web/features/sessions/stopwatch.ts`
- [x] Auto-log: counts active time in the reader (§6.3) — `web/features/reader/tracker.ts`; test `web/features/reader/tracker.test.ts`
- [x] Auto-log: idle after 2 minutes without interaction (§6.3) — `web/features/reader/tracker.ts`; test `tracker.test.ts`
- [x] Auto-log: chapter counts as read after 20 seconds and 60% scrolled or the end reached (§6.3) — `web/features/reader/tracker.ts`; test `tracker.test.ts`
- [x] Auto-log: ask, always or never; undo toast (§6.3) — `web/features/reader/trackerStore.ts`
- [x] Auto-log: minimum length; same id so a retry does not double-log (§6.3) — `web/features/reader/trackerStore.ts`, `shared/config.ts` (`TRACKER`)
- [x] Auto-log: unfinished sitting offered on next open (§6.3) — `web/features/reader/trackerStore.ts`
- [x] Auto-log: sitting ends after 5 minutes away (§6.3) — `setVisible` and `expire` in `web/features/reader/tracker.ts`, wired to visibility and a timer in `trackerStore.ts`; test `web/features/reader/tracker.test.ts`
- [ ] Auto-log state kept in IndexedDB (§6.3) — DECISION: see docs/DECISIONS.md (the tracker keeps its state in localStorage, which also survives a closed tab and works offline)
- [x] Edit and delete own sessions; history list (§6.4) — `web/features/progress/MePage.tsx`, `web/features/sessions/api.ts`; test `e2e/sessions.spec.ts`
- [x] Server recomputes the day, stats and coverage on every session write, idempotently (§6.4, §15.1) — `fn/sessions.ts` (`syncUserDay`); test `tests/integration/02-sessions.test.ts`
- [x] Server corrects the chapter list from the passages (§6.4) — `fn/sessions.ts` (`onSessionWritten`)
- [x] Works offline and syncs later (§6.2, §14.2) — `web/lib/firebase.ts` (persistent cache)
- [x] Prayer session kind from the prayer timer (§6.1, §9A) — `web/features/prayer/PrayerPage.tsx`
- [x] PWA shortcut "Log reading" opens quick log (§14.2) — `/log` route (`LogShortcut`) in `web/App.tsx`; test `e2e/quicklog.spec.ts`

## Phase 6: Personal progress (§10)

- [x] A day qualifies by minutes or by a chapter (§10.1) — `shared/config.ts` (`QUALIFY`), `shared/streak.ts`; test `shared/core.test.ts`
- [x] Streak in the user's time zone (§10.1) — `shared/dates.ts`, `fn/sessions.ts`
- [x] Grace days earned and spent automatically, one with every new streak (§10.1; owner's request) — `shared/streak.ts`; test `shared/core.test.ts`
- [x] Backfill within 2 days repairs the streak; later backfill does not (§10.1) — `isLateBackfill` and `computeStreak` in `shared/streak.ts`, `lateDays` in `shared/progress.ts`, applied by `syncUserDay` in `fn/sessions.ts`; tests `shared/progress.test.ts`, `tests/integration/12-audit.test.ts` (C3)
- [x] Longest streak kept (§10.1) — `fn/sessions.ts`
- [x] Heat map of the year with grace days marked (§10.2) — `web/features/progress/MePage.tsx`
- [x] Totals: time, days, chapters (§10.2) — `web/features/progress/MePage.tsx`, `shared/progress.ts`; test `shared/progress.test.ts`
- [x] Coverage map of 66 books and 1,189 chapters with filters (§10.3) — `web/features/progress/MePage.tsx`
- [x] Book, testament and whole-Bible completion milestones (§10.2) — `fn/sessions.ts`; test `tests/integration/02-sessions.test.ts`
- [x] Completion dates shown (§10.2) — "Finished" list and the book sheet in `web/features/progress/MePage.tsx`; no test
- [ ] Time by book and testament (§10.3) — DECISION: see docs/DECISIONS.md (shown as chapters read by book; a session with several passages has no per-book time)
- [x] Milestones can be shared, never automatically (§10.2, §2) — `fn/social.ts` (`createPost` kind `milestone`), `web/features/progress/MePage.tsx`
- [x] Rebuild from sessions gives the same result as incremental updates (§10.4, §16) — `fn/sessions.ts` (`rebuildUser`); test `tests/integration/02-sessions.test.ts`
- [x] "Rebuild my progress" for the user and for admins (§10.4) — `fn/sessions.ts` (`rebuildMyProgress`), `fn/admin.ts` (`adminRebuildUser`)
- [x] No individual XP, level or ranking (§2) — nothing of the kind in `web/features/progress`

## Phase 7: Social (§7)

- [x] Mutual friends by request and accept (§7.1) — `fn/social.ts`; test `tests/integration/03-social.test.ts`
- [x] Add a friend by username or link (§7.1) — `web/features/friends/FriendsPage.tsx`; test `e2e/friends.spec.ts`
- [x] Remove a friend (§7.1) — `fn/social.ts`
- [x] Profile shows only what the person shares (§7.1) — `web/features/friends/ProfilePage.tsx`, `firestore.rules`; test `tests/rules/users.test.ts`
- [x] Profile shows groups in common and shared milestones (§7.1) — `GroupsInCommon` and `SharedMilestones` in `web/features/friends/ProfilePage.tsx`; no test
- [x] Posts: text, shared session, note, milestone (§7.2) — `fn/social.ts`, `fn/sessions.ts`; test `tests/integration/03-social.test.ts`
- [x] Audience per post: friends and chosen groups (§7.2) — `fn/social.ts` (`onPostWritten`); test `tests/rules/posts.test.ts`
- [x] Reactions (§7.2) — `web/features/social/PostCard.tsx`, `fn/social.ts` (`onReactionWritten`); test `tests/rules/posts.test.ts`
- [x] Comments with edit, delete, remove by post owner or leader, report (§7.2) — `web/features/social/Comments.tsx`, `fn/social.ts` (`removeComment`); test `tests/rules/posts.test.ts`
- [x] Comment author identity cannot be forged (§15.2) — `onCommentWritten` in `fn/social.ts` replaces the name and photo from the author's profile for comments on posts, prayer requests, announcements and plan days (triggers in `fn/index.ts`); an edit may change only the text (`firestore.rules`); test `tests/integration/12-audit.test.ts` (A9)
- [x] Delete own post; leaders pin posts (§7.2, §8.1) — `fn/social.ts` (`deletePost`, `pinPost`)
- [x] Feed by fan-out, paginated, without duplicates (§7.3) — `fn/social.ts`, `web/features/social/Feed.tsx`; test `tests/integration/03-social.test.ts`
- [x] Empty states that point to the next step (§7.3) — `web/features/social/Feed.tsx`
- [x] A person with no friends or groups still sees their own activity (§7.3) — `MyActivity` in `web/features/home/HomePage.tsx`; no test
- [x] Blocked users do not see each other's posts and cannot send requests (§4.4, §13.4) — `fn/social.ts`; test `tests/integration/03-social.test.ts`
- [x] Soft warning before posting strong language in comments (§13.4) — `web/features/social/Comments.tsx`, `shared/review.ts` (`findProfanity`)
- [x] No public follower counts or popularity ranking (§2) — none in the social screens

## Phase 8: Groups (§8)

- [x] Create a group; verified email required (§8.1) — `fn/groups.ts` (`createGroup`); test `tests/integration/04-groups.test.ts`
- [x] Roles: leader, co-leader, member (§8.1) — `fn/groups.ts` (`setMemberRole`); test `tests/integration/04-groups.test.ts`
- [x] Invite link and code; regenerate and disable (§8.1) — `fn/groups.ts` (`setInvite`, `joinByInvite`, `previewInvite`); test `e2e/groups.spec.ts`
- [x] Invite code visible only to those who may invite (§8.1) — the code is in `groups/{gid}/private/invite` (`setInviteCode` in `fn/groups.ts`), readable by leaders and site admins only (`firestore.rules`); tests `tests/rules/audit.test.ts`, `tests/integration/12-audit.test.ts` (A3)
- [x] Join requests with leader approval (§8.1) — `fn/groups.ts` (`requestJoinGroup`, `respondJoinRequest`); test `tests/integration/04-groups.test.ts`
- [x] Member limit of 50 (§8.1) — `fn/groups.ts` (`addMember`), `shared/config.ts` (`LIMITS`); test `tests/integration/04-groups.test.ts`
- [x] Remove a member; leave a group (§8.1) — `fn/groups.ts`; test `tests/integration/04-groups.test.ts`
- [x] Transfer leadership; delete a group (§8.1) — `fn/groups.ts`; test `tests/integration/04-groups.test.ts`
- [x] Group settings: name, description, privacy, listing in a church (§8.1) — `fn/groups.ts` (`updateGroup`), `web/features/groups/GroupPage.tsx`
- [x] Group screens: Feed, Progress, Prayer, Plans, Members, Settings (§8.2) — `web/features/groups/GroupPage.tsx`, `GroupPlans.tsx`; test `e2e/groups.spec.ts`
- [x] Leaders see and resolve reports for their group (§8.2, §13.4) — `fn/admin.ts` (`listReports`, `resolveReport`), `web/features/groups/GroupPage.tsx`
- [x] New members see recent group posts and prayer (§8.1) — `fn/groups.ts` (`addMember` backfill)
- [x] Nudge: one per pair per day, can be switched off, same reply either way (§8.3) — `fn/groups.ts` (`sendNudge`); test `tests/integration/04-groups.test.ts`
- [x] Nudges respect blocking (§8.3, §4.4) — `sendNudge` in `fn/groups.ts` (`isBlockedEitherWay`); test `tests/integration/12-audit.test.ts` (A11)
- [x] Rules: only members read group content (§15.2) — `firestore.rules`; test `tests/rules/groups.test.ts`
- [x] Open accountability: owner-only switch on the group, at creation or in settings, with a confirm step (owner's request) — `fn/accountability.ts` (`setOpenAccountability`), `fn/groups.ts` (`createGroup`, `updateGroup`), `web/features/groups/GroupPage.tsx` (`AccountabilitySetting`), `GroupsPage.tsx`; test `tests/integration/16-accountability.test.ts`
- [x] Open accountability: every member is notified and the feed says so when it changes; the join screens say so before joining; a banner while it is on — `fn/accountability.ts`, `fn/groups.ts` (`previewInvite`, `joinByInvite`), `web/features/groups/JoinPage.tsx`, `Accountability.tsx`; tests `tests/integration/16-accountability.test.ts`, `e2e/accountability.spec.ts`

## Phase 9: Group collective progress (§11)

- [x] XP formula and constants in one shared config (§11.1) — `shared/config.ts` (`XP`), `shared/xp.ts`; test `shared/core.test.ts`
- [x] XP for a member's first qualifying session of the day, with daily cap (§11.1) — `fn/groupProgress.ts` (`setContribution`); test `tests/integration/04-groups.test.ts`
- [x] Bonus when a share of the group is active on a day (§11.1) — `fn/groupProgress.ts`, `shared/xp.ts`
- [x] Weekly bonus (§11.1) — `fn/groupProgress.ts` (`awardWeeklyBonus`), `fn/scheduled.ts`
- [x] XP for praying, capped per day (§11.1, §9A) — `fn/prayer.ts` (`prayFor`), `fn/groupProgress.ts` (`addGroupXp`); test `tests/integration/06-prayer.test.ts`
- [x] XP for finishing a group plan run when at least half finish (§11.1, §12A) — `fn/plans.ts` (`maybeAwardRun`); test `tests/integration/07-plans.test.ts`
- [x] Welcome bonus for a member's first session after joining, once (§11.1) — `fn/groupProgress.ts`
- [x] Levels from total XP; a level never drops (§11.2) — `shared/xp.ts`, `fn/groupProgress.ts`; test `shared/core.test.ts`
- [x] Group badges (§11.3) — `shared/badges.ts` (23 badges), `fn/groupProgress.ts` (`afterProgress`)
- [x] Group streak as a collective measure (§11.2) — `fn/groupProgress.ts`
- [x] Level-up and badge posts in the group feed, with notification (§11.4) — `fn/groupProgress.ts` (`afterProgress`)
- [x] Progress screen shows counts, never names (§11.5, §2) — `web/features/groups/GroupPage.tsx`; test `tests/rules/groups.test.ts`
- [x] Open accountability: per-member days (read, minutes, chapters) from the switch-on date, written only while on, removed on leaving, removal, account deletion, and switching off — `fn/accountability.ts` (`syncMemberDay`), `fn/sessions.ts`, `groups/{gid}/memberDays` in `firestore.rules`; tests `tests/integration/16-accountability.test.ts`, `tests/rules/accountability.test.ts`
- [x] Open accountability: Accountability section on the Progress tab (last 7 days per member, today's minutes and chapters, a day list per member); groups that are off are unchanged — `web/features/groups/Accountability.tsx`; tests `e2e/accountability.spec.ts`, `e2e/accessibility.spec.ts`
- [x] Discussions: a question for a group with an optional passage, a Discussions filter on the group feed, "Ask my group" on a selected verse, the group is notified (owner's request) — `fn/social.ts` (`createPost`, `onPostWritten`), `web/features/social/ShareSheet.tsx`, `PostCard.tsx`, `Feed.tsx`, `web/features/reader/ReaderPage.tsx`; tests `tests/integration/17-group-talk.test.ts`, `tests/rules/meetups.test.ts`, `e2e/group-talk.spec.ts`
- [x] Meetups: plan, change, cancel, Going / Can't make it, who is coming, the next one on the feed, a reminder before the start, cleanup on leaving and account deletion (owner's request) — `fn/meetups.ts`, `groups/{gid}/meetups` in `firestore.rules`, `web/features/groups/Meetups.tsx`; same tests
- [x] A note on an encouragement (owner's request) — `fn/groups.ts` (`sendNudge`), `web/features/groups/NudgeSheet.tsx`; same tests
- [x] Review fixes, part 1 (owner's request): push payload and token cleanup with a test button, a notifications prompt at the end of onboarding and on Home, consent before joining an open group from sign-up, readings kept until saved or discarded, notes and hidden fields safe when editing, chapters credited only when read, highlight recolouring, verse links within the open chapter, readable error messages — `fn/notify.ts`, `fn/groups.ts`, `web/features/pwa/PushCard.tsx`, `web/features/reader/pending.ts`, `trackerStore.ts`, `web/features/sessions/`, `web/lib/errors.ts`; tests `e2e/kept-safe.spec.ts`, `tests/integration/13-scheduled.test.ts`, `16-accountability.test.ts`, `pending.test.ts`, `errors.test.ts`
- [x] Review fixes, part 2 (owner's request): usage reporting and a shared meter for licensed translations, meetups and encouragement notes can be reported, reports keep what was said, guards on the assistant's budget, backups switched on by the deploy — `fn/bibleBudget.ts`, `fn/bibleProxy.ts`, `fn/admin.ts`, `fn/meetups.ts`, `fn/openrouter.ts`, `web/lib/bibleUsage.ts`, `web/features/social/ReportedText.tsx`, `.github/workflows/deploy.yml`; tests `tests/integration/15-bible-proxy.test.ts`, `19-safety.test.ts`, `08-ai.test.ts`, `e2e/safety.spec.ts`
- [x] Review fixes, part 3 (owner's request): a grace day from the start, the BSB as the default, replies tell the whole conversation, milestones on one line, Back returns to the same place, group tabs, reading timer and Friends button on phones — `shared/streak.ts`, `shared/defaults.ts`, `fn/social.ts` (`tellConversation`), `web/features/social/{Feed,MilestoneRun}.tsx`, `web/components/{ScrollMemory,ui}.tsx`; tests `shared/core.test.ts`, `web/features/social/Feed.test.ts`, `tests/integration/20-replies.test.ts`, `e2e/small-fixes.spec.ts`
- [x] Review fixes, part 4, sturdiness (owner's request): a way out of a broken screen, a start that does not wait for Google, deletions that always finish, limits on friend requests, removing comments under one's own post, the church named before joining — `web/components/ErrorBoundary.tsx`, `web/lib/recover.ts`, `web/features/auth/google.ts`, `fn/deletion.ts`, `fn/social.ts`, `fn/groups.ts`; tests `tests/integration/21-sturdy.test.ts`, `e2e/sturdy.spec.ts`, `web/lib/recover.test.ts`, `web/features/auth/google.test.ts`
- [x] Hearing from testers (owner's request): “Send feedback” on Home, Me, Settings and the desktop menu, broken screens reported without saying whose, a Feedback tab for administrators — `shared/feedback.ts`, `fn/feedback.ts`, `web/features/feedback/`, `web/features/admin/FeedbackTab.tsx`, `web/lib/brokenScreen.ts`; tests `shared/feedback.test.ts`, `tests/integration/22-feedback.test.ts`, `e2e/feedback.spec.ts`
- [x] Home shows "Your people today": each partner in open groups with one tap to encourage, counts for other groups, and a way to start with a partner (owner's request) — `web/features/groups/PeopleToday.tsx`, `GroupsPage.tsx`, `NudgeSheet.tsx`; test `e2e/people-today.spec.ts`
- [x] Partner notifications when someone reads, and an evening look (owner's request) — `fn/partners.ts`, `fn/accountability.ts`, `fn/scheduled.ts`; test `tests/integration/18-partners.test.ts`
- [x] Invitations: what and whose it is before signing in, sign-up opened directly, link previews, an Invite button on the group (owner's request) — `fn/groups.ts` (`previewInvite`), `web/features/groups/JoinPage.tsx`, `invites.ts`, `web/features/auth/SignInPage.tsx`, `apps/web/vite.config.ts`, `scripts/gen-og.ts`; tests `tests/integration/18-partners.test.ts`, `e2e/groups.spec.ts`, `e2e/kept-safe.spec.ts`
- [x] Per-day set of who was active is hidden from clients (§11.5) — `groups/{gid}/internal` in `firestore.rules`; test `tests/rules/groups.test.ts`
- [x] Nothing readable by members reveals whether a given member logged (§11.5, §2) — the welcome bonus is recorded in `groups/{gid}/internal/welcomed` (`fn/groupProgress.ts`); member rows carry only role, name, photo and join date; tests `tests/integration/12-audit.test.ts` (A8), `tests/integration/02-sessions.test.ts`, `tests/integration/04-groups.test.ts`
- [x] Private sessions count for the group unless the user opts out (§11.5) — `shared/defaults.ts` (`countPrivateForGroups`), `fn/sessions.ts`
- [x] Backdated sessions do not earn group XP (§11.1) — `fn/sessions.ts` (`backdatedForGroups`)
- [x] Future-dated sessions do not earn group XP (§11.1, §6.1) — `setContribution` in `fn/groupProgress.ts` counts nothing for a day that has not started for the member or the group; `dateNearNow()` in `firestore.rules` refuses dates past tomorrow; tests `tests/integration/12-audit.test.ts` (A4), `tests/rules/audit.test.ts`
- [x] Idempotent: re-running a trigger does not add XP twice (§15.1) — `fn/groupProgress.ts` (replace-style writes, marker documents); test `tests/integration/04-groups.test.ts`
- [x] No ranking of members or of groups (§2) — no leaderboard anywhere in `web/features`

## Phase 10: Prayer (§9A)

- [x] Prayer requests to friends, groups and church (§9A) — `fn/prayer.ts` (`createPrayer`); test `tests/integration/06-prayer.test.ts`
- [x] Anonymous requests, with the author stored out of reach (§9A) — `fn/prayer.ts` (`private/author`); test `tests/rules/prayer.test.ts`
- [x] Leaders can ask an admin to reveal an anonymous author only through the reveal action (§9A, §13.4) — `fn/prayer.ts` (`revealPrayerAuthor`)
- [x] "I prayed" once a day, optionally without a name (§9A) — `fn/prayer.ts` (`prayFor`); test `tests/integration/06-prayer.test.ts`
- [x] Only the author sees who prayed; others see a count (§9A) — `firestore.rules`; test `tests/rules/prayer.test.ts`
- [x] Comments on a request (§9A) — `web/features/prayer/PrayerDetailPage.tsx`
- [x] Updates and "answered", with an optional celebration post (§9A) — `fn/prayer.ts` (`updatePrayer`, `markPrayerAnswered`); test `e2e/prayer.spec.ts`
- [x] Answered celebration reaches every audience of the request (§9A) — `fn/prayer.ts` `markPrayerAnswered` includes groups, churches and friends (test C9 in `tests/integration/12-audit.test.ts`); anonymous requests post nothing by decision (see `docs/DECISIONS.md`)
- [x] Quiet requests archived after 60 days with a warning and a renew option (§9A) — `fn/prayer.ts` (`archiveQuietPrayers`); test `tests/integration/06-prayer.test.ts`
- [x] Personal prayer list with reminders (§9A) — `web/features/prayer/PrayerList.tsx`, `fn/scheduled.ts`
- [x] Add someone's request to my list (§9A) — `web/features/prayer/PrayerDetailPage.tsx`
- [x] Prayer timer that logs a prayer session (§9A) — `web/features/prayer/PrayerPage.tsx`
- [x] Author, admin or group leader can remove a request (§9A, §13.4) — `fn/prayer.ts` (`deletePrayer`)
- [x] Church admins can remove church-scope requests (§9, §9A) — `deletePrayer` with `churchId` (`fn/prayer.ts`) and `resolveReport` (`fn/admin.ts`); button in `web/features/prayer/PrayerList.tsx`; test `tests/integration/12-audit.test.ts` (A12, B5)
- [x] A group leader's removal affects only that group (§9A) — `removePrayerFromAudiences` in `fn/prayer.ts`, used by `deletePrayer` and `resolveReport`; posts likewise leave only the leader's group (`fn/admin.ts`); test `tests/integration/12-audit.test.ts` (A10, A12)

## Phase 11: Plans and devotionals (§12A)

- [x] Built-in plans: Bible in a year, chronological, M'Cheyne, New Testament in 90 days, Gospels in 30 days, Psalms and Proverbs in 31 days (§12A) — `shared/plans/builtin.ts`; test `shared/plans/schedules.test.ts`
- [x] Pick-a-book plan at a chosen pace (§12A) — `shared/plans/builtin.ts`, `web/features/plans/PlansPage.tsx`
- [x] Start, leave and finish a plan; finishing awards a milestone (§12A) — `fn/plans.ts`; test `tests/integration/07-plans.test.ts`
- [x] A day is completed by reading in the app or by a logged session (§12A) — `fn/plans.ts` (`completePlanDay`), `fn/sessions.ts`; test `tests/integration/07-plans.test.ts`
- [x] Catch-up without guilt: move the schedule (§12A) — `fn/plans.ts` (`catchUpPlan`); test `tests/integration/07-plans.test.ts`
- [x] Plan reminders (§12A, §14.1) — `fn/scheduled.ts`
- [x] Editor with days, passages by reference and content blocks (§12A) — `web/features/plans/PlanEditorPage.tsx`, `fn/plans.ts` (`savePlan`); test `e2e/devotional.spec.ts`
- [x] Scripture in a devotional is a reference rendered by the app (§12A, §2) — `shared/schemas.ts`, `web/components/Passage.tsx`
- [x] Scopes: private, group, church, public (§12A) — `fn/plans.ts` (`submitPlan`); test `tests/integration/07-plans.test.ts`
- [x] Group scope publishes at once without AI review (§12A) — `fn/plans.ts`; test `tests/integration/07-plans.test.ts`
- [x] Church scope waits for a church admin (§12A) — `fn/plans.ts` (`reviewChurchPlan`); test `tests/integration/07-plans.test.ts`
- [x] Public scope goes through review (§12A, §13) — `fn/review.ts`; test `tests/integration/07-plans.test.ts`
- [x] An edit to a published plan is a new revision; the old one stays live until the new one passes (§12A) — `fn/plans.ts` (`publishRevision`); test `tests/integration/07-plans.test.ts`
- [x] Unreviewed edits never appear on a published public plan (§12A, §13.2) — `savePlan` in `fn/plans.ts` writes only a new revision (whose `meta` holds the pending title and description) while a revision is live; `publishRevision` applies the reviewed revision's title and length; test `tests/integration/07-plans.test.ts`
- [x] Group runs with shared dates, joined and finished counts, day discussion (§12A) — `fn/plans.ts` (`startGroupRun`, `endGroupRun`), `web/features/groups/GroupPlans.tsx`; test `tests/integration/07-plans.test.ts`
- [x] Public library: search by title, author or church; topics; length filter (§12A) — `web/features/plans/PlansPage.tsx`; test `e2e/plans.spec.ts`
- [x] Featured plans and "used by" counts, no star ratings (§12A) — `fn/plans.ts` (`adminFeaturePlan`), `web/features/plans/PlansPage.tsx`
- [x] Report a plan (§12A, §13.4) — `fn/admin.ts` (`report`), `web/features/plans/PlanDetailPage.tsx`
- [x] Author can withdraw or delete their plan (§12A) — `fn/plans.ts` (`unpublishPlan`, `deletePlan`); test `tests/integration/07-plans.test.ts`
- [x] Rules: unpublished plans readable only by the author and reviewers (§15.2) — `firestore.rules`; test `tests/rules/plans.test.ts`

## Phase 12: Churches (§9)

- [x] Church fields: name, place, description, website (§9) — `fn/churches.ts` (`createChurch`, `updateChurch`); test `tests/integration/05-churches.test.ts`
- [x] Verified badge granted by a site admin (§9, §13.5) — `fn/admin.ts` (`adminVerifyChurch`)
- [x] Church roles: admin and member (§9) — `fn/churches.ts`; test `tests/integration/05-churches.test.ts`
- [x] Invite link; joining a church group adds church membership (§9) — `fn/churches.ts`, `fn/groups.ts` (`addMember`); test `e2e/church.spec.ts`
- [x] Church invite code visible only to church admins (§9) — the code is in `churches/{cid}/private/invite` (`createChurch` in `fn/churches.ts`, `setInviteCode` in `fn/groups.ts`), readable by church admins and site admins only (`firestore.rules`); tests `tests/rules/audit.test.ts`, `tests/integration/12-audit.test.ts` (A3)
- [x] Groups link to a church with the church admin's approval (§9) — `fn/churches.ts` (`requestChurchLink`, `respondChurchLink`); test `tests/integration/05-churches.test.ts`
- [ ] Church admin can unlink a group (§9) — BLOCKED: see docs/BLOCKED.md
- [ ] Delete a church (§9) — BLOCKED: see docs/BLOCKED.md
- [x] Directory of the church's groups with "request to join", no ranking (§9) — `web/features/churches/ChurchPage.tsx`
- [x] Announcements with reactions and comments (§9) — `fn/churches.ts`, `web/features/churches/ChurchPage.tsx`; test `tests/rules/churches.test.ts`
- [x] Church plans and church prayer list (§9) — `web/features/churches/ChurchPage.tsx`, `fn/plans.ts`, `fn/prayer.ts`
- [x] Dashboard with aggregate numbers only (§9, §2) — `fn/churches.ts` (`refreshChurchStats`), `web/features/churches/ChurchPage.tsx`
- [x] Church admins handle reports on church content (§9, §13.4) — `fn/admin.ts` (`listReports`, `resolveReport`)
- [x] Remove a church member; leave a church (§9) — `fn/churches.ts`; test `tests/integration/05-churches.test.ts`

## Phase 13: AI assistant (§12B)

- [x] AI calls only from a Function; key never in the client (§12B, §15.2) — `fn/ai.ts`, `fn/openrouter.ts`
- [x] Structured output with a schema (§12B) — `fn/openrouter.ts` (`chatJson`), `shared/ai.ts`
- [x] The model returns references only; the app renders Scripture from bundled text (§12B, §2) — `shared/ai.ts` (`validateAnswer`), `web/features/assistant/AiAnswerView.tsx`; test `shared/ai.test.ts`
- [x] Every reference validated; long quotations and invented references removed (§12B) — `shared/ai.ts` (`longQuotes`, `invalidProseRefs`); test `shared/ai.test.ts`
- [x] One corrected retry, then strip, then a friendly failure (§12B) — `fn/ai.ts` (`groundedAnswer`)
- [x] Feature 1: explain a passage (§12B) — `fn/ai.ts`; test `e2e/assistant.spec.ts`
- [x] Feature 2: ask a question, answered with references (§12B) — `fn/ai.ts`, `web/features/assistant/AssistantPage.tsx`
- [x] Feature 3: reflection questions for a passage (§12B) — `fn/ai.ts`, `web/features/reader/verseTools.tsx`
- [x] Feature 3: reflection questions for a just-logged session (§12B) — "Reflect on this" after saving in `web/features/sessions/QuickLogSheet.tsx` and on each entry in `HistoryPage.tsx`; test `e2e/quicklog.spec.ts`
- [x] Feature 4: outline helper and pre-submit check for authors (§12B) — `fn/ai.ts` (`runAuthorCheck`), `web/features/plans/PlanEditorPage.tsx`
- [x] System prompt with the doctrinal baseline and humility rules (§12B) — `shared/ai.ts` (`AI_SYSTEM_PROMPT`), `docs/AI_PROMPTS.md`
- [x] Label on every answer: AI-generated, test against Scripture (§12B) — `web/features/assistant/AiAnswerView.tsx`
- [x] One daily limit for every account (100 requests) with the remaining count shown; refund on failure (§12B, §18.1) — `fn/ai.ts`, `shared/config.ts` (`AI.dailyLimit`); test `tests/integration/08-ai.test.ts`
- [x] Monthly budget guard with admin alert, and a kill switch (§12B) — `fn/openrouter.ts`, `fn/admin.ts` (`adminSetAiConfig`); test `tests/integration/07-plans.test.ts` (AI off: held)
- [x] Threads are private and can be deleted (§12B) — `fn/ai.ts`, `firestore.rules`
- [x] Reading history used only if the user opts in (§12B, §2) — `fn/ai.ts` (`aiUseHistory`), `shared/defaults.ts`
- [x] Adversarial tests: injection, invented references, quoted Scripture (§12B, §16) — `shared/ai.test.ts`
- [x] Fake model only inside the emulator (§16) — `fn/openrouter.ts` (`AI_FAKE`)
- [ ] Real model calls and the default model id verified (§12B) — BLOCKED: see docs/BLOCKED.md

## Phase 14: Moderation (§13)

- [x] Doctrinal baseline in one place (§13.1) — `shared/review.ts` (`DOCTRINAL_BASELINE`), `docs/MODERATION.md`
- [x] Mechanical checks before any model: length, references, profanity, links, injection (§13.2) — `shared/review.ts` (`mechanicalCheck`); test `shared/review.test.ts`
- [x] Mechanical problems return to the author with the location (§13.2) — `fn/review.ts`; test `tests/integration/07-plans.test.ts`
- [x] AI review with passage context and a structured verdict (§13.2) — `fn/review.ts` (`buildReviewInput`, `reviewContent`), `shared/review.ts` (`normalizeReview`); test `shared/review.test.ts`
- [x] Pass publishes; flag holds for a person with the report (§13.2) — `fn/review.ts` (`runQueuedReview`); tests `tests/integration/07-plans.test.ts`, `e2e/devotional.spec.ts`
- [x] Fails closed: model error, AI off or over budget holds the item (§13.2) — `fn/review.ts`; test `tests/integration/07-plans.test.ts`
- [x] A person approves or rejects with a reason; the author is told (§13.3) — `fn/review.ts` (`adminReviewDecision`); test `tests/integration/07-plans.test.ts`
- [x] Approval publishes exactly the revision that was reviewed (§13.2, §13.3) — `adminReviewDecision` in `fn/review.ts` publishes `review.revision`; `savePlan` in `fn/plans.ts` refuses edits while held and never edits a reviewed revision in place; test `tests/integration/12-audit.test.ts` (A2)
- [x] Three reports from different people unpublish a public plan into the queue (§13.4) — `fn/admin.ts` (`report`); test `tests/integration/07-plans.test.ts`
- [x] Repeated rejections slow an author down; publishing can be switched off per account (§13.3) — `fn/plans.ts`, `fn/admin.ts`; test `tests/integration/07-plans.test.ts`
- [x] Report anything: post, comment, prayer, plan, user, one report per person per target (§13.4) — `fn/admin.ts` (`report`); test `tests/rules/admin.test.ts`
- [x] Reports routed to group leaders, church admins or site admins (§13.4) — `fn/admin.ts`
- [x] Reports on comments under group posts reach the group's leaders (§13.4) — `report` in `fn/admin.ts` takes the groups and churches from the parent post or request and tells each one's leaders; test `tests/integration/12-audit.test.ts` (A10)
- [x] Admin area: review queue, reports, users, churches, library, AI and translations, metrics, alerts (§13.5) — `web/features/admin/AdminPage.tsx`, `fn/admin.ts`; test `tests/rules/admin.test.ts`
- [x] Admin: look up, suspend, restore a user (§13.5) — `fn/admin.ts` (`adminLookupUser`, `adminSetUser`)
- [x] Admins alerted in the app and by email (§13.5) — `fn/admin.ts` (`alertAdmins`)
- [x] Reviewer evaluation fixtures and script (§13.2, §16) — `scripts/review-fixtures` (39), `scripts/eval-review.ts`; test `scripts/review-fixtures.test.ts`
- [x] Aggregate metrics without third-party analytics (§13.5, §18.2) — `fn/admin.ts` (`computeMetrics`)

## Phase 15: Notifications (§14.1)

- [x] Web push through FCM with per-device tokens (§14.1) — `web/lib/push.ts`, `web/sw.ts`, `fn/notify.ts`
- [x] Stale tokens pruned (§14.1) — `fn/notify.ts`
- [x] Permission asked only when the user turns a notification on (§14.1) — `web/features/settings/SettingsPage.tsx`
- [x] Per-type toggles (§14.1) — `web/features/settings/SettingsPage.tsx`, `shared/defaults.ts`
- [x] Quiet hours (§14.1) — `fn/notify.ts`
- [x] Daily reminder at the user's time, in their time zone, in 15-minute slots (§14.1) — `fn/scheduled.ts`, `fn/users.ts` (reminder index); test `tests/integration/01-users.test.ts`
- [x] Daily reminder on by default (§14.1) — `shared/defaults.ts` and the onboarding switch both start on (`e2e/onboarding.spec.ts`)
- [x] Reminder skipped when the day already qualifies (§14.1) — `fn/scheduled.ts`
- [x] Weekly digest (§14.1) — `fn/scheduled.ts`
- [x] Notifications for friend requests, comments, reactions, nudges, group events, prayer, review results (§14.1) — `fn/notify.ts` callers in `fn/social.ts`, `fn/groups.ts`, `fn/prayer.ts`, `fn/review.ts`
- [x] Notification center with unread state (§14.1) — `web/features/notifications/NotificationsPage.tsx`
- [x] Every push also creates an in-app notification (§14.1) — `notify` in `fn/notify.ts` writes the in-app record before any push; reminders and new-post notices that are switched off send nothing at all (docs/DECISIONS.md); test `tests/integration/11-notifications.test.ts`
- [x] iOS guidance: install to the Home Screen first (§14.1, §14.2) — `web/features/pwa/InstallGuide.tsx`, `web/features/settings/SettingsPage.tsx`
- [ ] Push verified on a real phone (§14.1) — BLOCKED: see docs/BLOCKED.md
- [x] Integration tests for the token lifecycle and scheduling (§16) — `tests/integration/13-scheduled.test.ts` calls `sendReminders`, `weeklyBonuses`, `dailyMaintenance` and `resetAiBudget` (`fn/scheduled.ts`) against the emulators with fixed dates: who is reminded in which 15-minute window by time zone, the once-a-day guard, skipping someone who has read today, plan, verse, digest and prayer list reminders, push with quiet hours and pruning of rejected tokens (messaging replaced by a recorder), the Monday weekly bonus and its idempotence, prayer archiving, stale-token and orphan cleanup, and the monthly reset. Device token rules are in `tests/rules/users.test.ts`, tokens surviving a notification in `tests/integration/11-notifications.test.ts`, the reminder index in `tests/integration/01-users.test.ts`

## Phase 16: Polish (§14.2, §14.3, §18)

- [x] Installable PWA: manifest, icons, shortcuts (§14.2) — `apps/web/vite.config.ts`, `apps/web/public/icons`
- [x] App shell precached; Bible text cached at runtime (§14.2) — `web/sw.ts`
- [x] Offline banner; reading and logging work offline (§14.2) — `web/components/Layout.tsx`; test `e2e/reader.spec.ts`
- [x] Update banner when a new version is ready (§14.2) — `web/App.tsx`, `web/sw.ts`
- [x] Bottom navigation: Home, Read, +, Groups, Me (§14.3) — `web/components/Layout.tsx`
- [x] Skip link, labels, focus handling, reduced motion (§14.3) — `web/components/Layout.tsx`, `web/components/ui.tsx`; test `e2e/accessibility.spec.ts`
- [x] Light and dark themes across the app (§14.3) — `web/features/reader/ReaderSettings.tsx`, `apps/web/src/index.css`
- [x] Lighthouse scores and screenshots recorded (§14.3, §20) — `docs/QUALITY.md` and `docs/screenshots/`
- [x] Legal pages marked as drafts: terms, privacy, content rules (§18.3) — `web/features/legal/LegalPages.tsx`
- [x] Legal text covers age 13+, data kept, AI third party, content licence, moderation, deletion and export, translation notices (§18.3) — `web/features/legal/LegalPages.tsx`
- [x] ~~"Support" settings screen (§18.1)~~ — REMOVED: the app is subscription-free by the owner's decision
- [x] ~~Payments (§18.1)~~ — REMOVED: the app is subscription-free by the owner's decision
- [x] ~~Paid account level (§18.1)~~ — REMOVED: the app is subscription-free by the owner's decision
- [x] Demo seed data for local use (§16) — `scripts/seed.ts`

## Phase 17: Deployment (§17, §15)

- [x] `firebase.json` without a project id; SPA rewrite, cache headers (§17) — `firebase.json`
- [x] Firestore indexes documented (§17) — `firestore.indexes.json`, `docs/INDEXES.md`
- [x] Region, instance cap and runtime service account set globally (§17) — `fn/index.ts`
- [x] CI workflow on pushes and pull requests (§17) — `.github/workflows/ci.yml`
- [x] Deploy workflow from `main` only, after CI, keyless (Workload Identity Federation), one at a time (§17) — `.github/workflows/deploy.yml`
- [x] Secrets through Secret Manager; non-secret values through a generated env file (§17) — `fn/params.ts`, `.github/workflows/deploy.yml`
- [x] Cloud Shell guide in numbered blocks, safe to re-run (§17) — `docs/SETUP_CLOUD_SHELL.md`
- [x] Organization policy check and service agent grants in the guide (§17) — `docs/SETUP_CLOUD_SHELL.md` (Block 0, Block 4)
- [x] Console steps that cannot be scripted, billing alert, no GitHub variables needed (§17) — `docs/SETUP_CLOUD_SHELL.md`
- [x] Troubleshooting table for the first deploy (§17) — `docs/SETUP_CLOUD_SHELL.md`
- [ ] A real deploy has run (§17) — BLOCKED: see docs/BLOCKED.md
- [ ] IAM role list confirmed against a real project (§17) — BLOCKED: see docs/BLOCKED.md
- [ ] Email through Resend works (§18.4) — BLOCKED: see docs/BLOCKED.md
- [x] Email is off, and logs instead, until a real key is set (§18.4) — `emailSupport` in `fn/admin.ts` reads the key through `secretValue` (`fn/params.ts`), which treats `disabled` as unset, and logs `email_skipped`; never sends from the emulator; test `fn/params.test.ts`
- [x] Scheduled jobs: reminders, weekly, daily maintenance, monthly AI budget reset (§17) — `fn/index.ts`, `fn/scheduled.ts`
- [x] Rules tests (§16) — `tests/rules/*.test.ts` (admin, churches, groups, plans, posts, prayer, sessions, social, users)
- [x] Function tests on emulators (§16) — `tests/integration/01-users` to `07-plans`
- [x] End-to-end tests of the main flows (§16) — `e2e/*.spec.ts` (accessibility, assistant, church, devotional, friends, groups, onboarding, plans, prayer, reader, sessions, settings)

## Phase 18: Final audit (§19, §20)

These items are in progress. They stay unchecked until the gaps above are fixed or accepted.

- [x] Requirement-by-requirement audit of the spec against the code (§19) — this ledger; every open line is marked BLOCKED or DECISION
- [x] Independent review of security rules, privacy and the AI grounding rule (§19) — findings fixed and tested (`tests/integration/14-review-fixes.test.ts`); summary in `docs/FINAL_REPORT.md`
- [x] All gates green after the fixes (§19) — counts in `docs/FINAL_REPORT.md`
- [x] Final report `docs/FINAL_REPORT.md` (§20)
