# Decisions

Choices made where the build instructions said "builder's choice", were silent, or were ambiguous. One line of reasoning each.

## Architecture

| Decision | Reason |
|---|---|
| One callable, `api`, dispatches every action by name (`{action, data}`); `aiAssistant` and `bibleProxy` are separate callables. | One warm instance serves all ordinary actions, so cold starts are rarer and cheaper. The two others need their own secrets and timeouts. |
| Every action is declared with `action(name, zodSchema, options, handler)` in `functions/src/core.ts`. | Input validation, onboarding/verification/admin checks, and rate limits are applied in one place and cannot be forgotten. |
| Derived data is written by replacing values computed from source documents, never by incrementing. Once-only awards use marker documents created with `create()`. | Triggers can run more than once; replace-style writes make re-runs harmless. |
| TypeScript 6.0 rather than 7. | Peer-dependency conflicts with the lint toolchain at the time of the build. |
| Functions are bundled with esbuild into `functions/lib/index.js`, with the shared package inlined and Bible data copied next to it. | The deployed folder is self-contained; no workspace resolution is needed in Cloud Build. |
| Functions run as the `app-functions@` service account (`setGlobalOptions({ serviceAccount: 'app-functions@' })`). | Keyless, least-privilege runtime identity, as the owner's organization requires. |
| App Check is wired but off (`ENFORCE_APP_CHECK` environment value). | It needs a console registration first; turning it on before that would lock everyone out. |
| Counters and metrics live in an admin-only `adminData` collection. | Aggregate numbers only, no third-party analytics. |
| The fake AI model (`AI_FAKE=1`) is honoured only inside the emulator. | A stray setting in production must never replace real review. |

## Bible data and reading

| Decision | Reason |
|---|---|
| KJV versification for all four bundled translations; verse ids are `BOOK.CHAPTER.VERSE`, ranges never cross books. | One coverage map for every translation. |
| WEB text taken from the TehShrike `world-english-bible` repository; KJV, ASV and BSB from public-domain sources reachable from the build environment. | ebible.org and bereanbible.com were blocked by the build network. See `packages/bible-data` and `docs/BLOCKED.md`. |
| The reading tracker keeps its state in `localStorage`. | A sitting must survive a closed tab and work offline. |
| A plan day opened with "Read" is completed by the auto-logged sitting that follows, if that sitting touches one of the day's chapters within six hours. | The spec asks for completing a day by reading in the app, without making the reader plan-aware everywhere. |
| Highlights are one document per verse. | Simple conflict-free edits offline. |

## Progress and groups

| Decision | Reason |
|---|---|
| A streak counts active days only; a grace day bridges a miss but does not add to the count. | Honest numbers. |
| "Time by book" is shown as chapters read by book. | Sessions with several passages have no per-book time. |
| Group streak continues when anyone in the group is active; it is labelled "days in a row, as a group". | It is a collective measure, never an individual one. |
| The church directory lists groups alphabetically with member count only. | "No ranking of groups against each other." |
| The nudge confirmation is identical whether or not the recipient has nudges switched off. | The recipient's setting is private. |
| Reminders are indexed in `reminders/{uid}` by time zone and 15-minute slot. | The scheduled job reads only the users due in the current slot. |

## Social and prayer

| Decision | Reason |
|---|---|
| Feeds are built by fan-out to `users/{uid}/feed` and `groups/{gid}/feed`. | Reads stay cheap and rules stay simple; fan-out is bounded by the 50-member and 500-friend limits. |
| A prayer request is an audience-safe card; the real author is stored in `prayerRequests/{id}/private/author`. | An anonymous request must not carry its author's id anywhere a group member can read. |
| Anonymous requests can be shared with groups only. | Friends and church audiences are derived from the author's identity, which would defeat anonymity. |
| "I prayed" markers are stored under a hashed id with no user field. | The same anonymity applies to those who pray. |
| Comments on an anonymous request show the commenter's name; the author is warned in the UI before commenting on their own request. | Comments are a shared component; a fully anonymous reply path was out of proportion for v1. |
| Announcements support reactions and comments. | Spec §9. Reactions use the same component and trigger as posts. |
| No image uploads and no Cloud Storage in v1. Push messages are data-only. | Agreed scope; data-only push lets the service worker control what is shown. |

## Plans and devotionals

| Decision | Reason |
|---|---|
| Built-in plans are generated in code (`packages/shared/src/plans`), not stored in Firestore. | They ship with the app and work offline. Usage counts are kept in `config/builtinPlans`. |
| M'Cheyne and chronological schedules were transcribed and corrected; see `packages/shared/src/plans/SOURCES.md`. | Source tables had duplicated and missing readings. |
| Public review runs from a Firestore trigger on the plan, claimed in a transaction. | Review can take longer than a callable should wait, and must not run twice. |
| Readers may read any revision at or below the live one. | Enrollments pin the revision they started with. |
| Group and church plan lists are queried with `liveRevision > 0`. | Rules can then prove a member only lists published plans. |
| A user unpublishing their own plan returns it to a private draft. | Nothing is lost; they can fix and resubmit. |

## Testing and tooling

| Decision | Reason |
|---|---|
| Rules tests and function tests run on their own emulator ports (`firebase.rules-test.json`, `firebase.int-test.json`). | They can run while `npm run dev` is running. |
| End-to-end tests serve the built app with `vite preview`, not the Hosting emulator. | The production Content-Security-Policy, correctly, forbids connections to localhost emulators. |
| `functions/.env.local` and `functions/.secret.local` are committed. | They hold only emulator placeholders (`disabled`), and CI needs them. The deploy workflow deletes them before deploying. |
| The API.Bible proxy for licensed translations is implemented against its documented interface but has never been called for real. | No key during the build. Listed in `docs/BLOCKED.md`. |

## Corrections made after tests

| Decision | Reason |
|---|---|
| The profanity list leaves out words found in the King James Bible (cock, whore, bastard) and common names. One test fixture that used "bastard" was changed to another word with the same disguise. | A devotional must be able to quote and discuss Scripture; the mechanical check would otherwise reject faithful content. |
| A review verdict of "pass" that carries any finding or category is treated as a flag. | The reviewer contract says a pass has neither; anything else is a sign the model was unsure, and a person should look. |
| Made-up or out-of-range references in assistant prose are removed, not only those in passage blocks. | "The model never supplies Scripture" includes never inventing where Scripture is. |
| Text that tries to close the reviewer's wrapper or address the reviewer directly is rejected by the mechanical check before any model sees it. | Prompt injection is cheaper to stop before the model than inside it. |
