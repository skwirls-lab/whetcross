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
  ├─ bibleProxy     licensed translations (off until a key and licence exist)
  ├─ triggers       sessions, posts, comments, reactions, plans, settings
  └─ schedules      reminders (15 min), weekly group bonus (hourly), maintenance (daily), AI budget reset (monthly)
Firestore (nam5)   Secret Manager   Firebase Auth   FCM   OpenRouter (AI)   Resend (optional email)
```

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
