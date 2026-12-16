# Architecture

## Shape

```
Browser (PWA, offline-capable)
  ├─ reads Bible text from static JSON on Hosting (cached by the service worker)
  ├─ reads and listens to Firestore directly, limited by firestore.rules
  ├─ writes a small set of its own documents (sessions, notes, settings, comments, reactions)
  └─ calls Cloud Functions for everything else
Cloud Functions (us-central1, runs as app-functions@)
  ├─ api            one callable, dispatches {action, data}
  ├─ aiAssistant    grounded answers and the author's pre-submit check
  ├─ bibleProxy     licensed translations, one chapter per request (off until a key is set and an admin adds one)
  ├─ triggers       sessions, posts, comments, reactions, plans, settings
  └─ schedules      reminders (15 min), weekly group bonus (hourly), maintenance (daily), AI budget reset (monthly)
Firestore (nam5)   Secret Manager   Firebase Auth   FCM   OpenRouter (AI)   Resend (optional email)
```

## Licensed translations

Bundled translations are static files. A licensed one (added by an admin in `config/translations`, with its API.Bible id and copyright notice) has no files: its text comes from API.Bible through the `bibleProxy` callable, which holds the key.

- **One chapter per request.** The client sends `{translation, book, chapter}`; the function checks the chapter against the book's length, makes at most one upstream request, and returns that chapter's verses. The upstream allowance is counted in requests a day for the whole app, so nothing fetches a book. The older `{translation, book}` shape still answers (one upstream request per chapter) under a much smaller allowance of its own; no screen uses it.
- **Limits.** A finished, unsuspended account; 240 chapters an hour per person, 6 whole books an hour (`BIBLE_RATE` in `functions/src/bibleProxy.ts`). An upstream "too many requests" is passed on as a plain message.
- **Nothing is stored.** Each function instance remembers recent chapters in memory for 10 minutes (at most 400), so several people opening the same chapter cost one upstream request. The web app remembers the chapters opened during a visit, in memory only (at most 60). Licensed text is never written to Firestore, Cache Storage or web storage; only the list of names and notices is remembered on the device, and signing out clears it.
- **Web.** `apps/web/src/lib/bible.ts`: `getChapter` is the only way licensed text is fetched; `getVerses` asks for the chapters a range touches and refuses a passage of more than 5 chapters (the box links to the reader instead). `Passage` waits until it is on screen before asking. Word search and offline download are for bundled translations only and say so. The copyright notice is shown under the chapter in the reader, under each passage box, and in the compare sheet.
- **Emulator.** `BIBLE_FAKE=1` (honoured only inside the emulator) swaps the upstream for a stand-in so tests run the whole path without a key.

## Data flow for a reading session

1. The client writes `sessions/{id}` (and optionally `sessions/{id}/private/note`). This works offline.
2. `sessionWritten` recomputes that user's day, streak, stats, coverage and milestones from their sessions, then the session's post and its fan-out to feeds, then each affected group's day (counts only), XP, level and badges.
3. Every step replaces values computed from source data, so a repeated trigger changes nothing. `rebuildMyProgress` recomputes everything from scratch and must give the same result; tests assert this.

## Main collections

| Path | Written by | Notes |
|---|---|---|
| `users/{uid}` and `usernames/{name}` | Functions | Public profile card. |
| `users/{uid}/private/{settings,memberIndex,standing,publishing}` | settings: client (limited keys); others: Functions | `memberIndex` lists group and church ids and backs the rules. |
| `users/{uid}/{days,milestones,feed,notifications,devices,annotations,prayerList,prayerFeed,enrollments,aiThreads,aiUsage}` | mixed | Per-user data, readable only by the user. |
| `sessions/{id}` (+ `private/note`) | client | Validated by rules; the note is never shared. |
| `posts/{id}` (+ `comments`, `reactions`) | Functions; comments and reactions by clients | Audience is `friends` flag plus `groupIds`. |
| `friendships`, `friendRequests`, `blocks` | Functions | |
| `groups/{id}` (+ `members`, `feed`, `days`, `badges`, `prayers`, `joinRequests`, `planRuns`, `internal`) | Functions | `internal` holds who was active and who is in each plan run (`runp_{runId}`); no client can read it. |
| `churches/{id}` (+ `members`, `announcements`, `prayers`) | Functions | |
| `prayerRequests/{id}` (+ `private/author`, `private/p_{uid}`, `comments`, `prayed`) | Functions | The card is safe for its audience; the author is private when anonymous. `private/p_{uid}` is the once-a-day check for "I prayed"; `prayed` entries have random ids. |
| `plans/{id}` (+ `revisions/{n}/days`, `reviews`, `internal/moderation`) | Functions | Built-in plans are generated in code and have no documents. `internal/moderation` remembers reviewers' decisions and is never client-readable; a revision is readable by the plan's audience only when live or `published`. |
| `invites`, `nudges`, `reminders`, `reports`, `adminQueue`, `adminData`, `config` | Functions | Operational. |

Index definitions and the query each one serves are in `docs/INDEXES.md`.

## AI

- The assistant asks the model for structured JSON made of prose blocks and passage references. `validateAnswer` removes references that do not exist and prose that quotes Scripture at length; the client renders passages from local Bible data. See `docs/AI_PROMPTS.md`.
- Spend is tracked in `config/ai`; when the monthly budget is reached the assistant is switched off until the next month and admins are told. Every account has the same daily allowance (`AI.dailyLimit`); there are no account levels and nothing to buy.
- Public devotionals are reviewed as described in `docs/MODERATION.md`.

## Offline

The app shell and every opened chapter are cached by the service worker; a whole translation can be downloaded. Firestore uses its persistent cache, so sessions logged offline sync later and derived data follows.

## Deployment

`deploy.yml` builds and deploys Hosting, rules, indexes and functions on every push to `main`, authenticating with Workload Identity Federation. One-time setup is in `docs/SETUP_CLOUD_SHELL.md`.
