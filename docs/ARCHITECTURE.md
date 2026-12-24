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
2. `sessionWritten` recomputes that user's day, streak, stats, coverage and milestones from their sessions, then the session's post and its fan-out to feeds, then each affected group's day (counts only), XP, level and badges, and, for groups with open accountability on, that member's day in the group.
3. Every step replaces values computed from source data, so a repeated trigger changes nothing. `rebuildMyProgress` recomputes everything from scratch and must give the same result; tests assert this.

## Talking within a group

- **Discussions** are posts of kind `discussion`: a question, an optional passage (`ref`), and a group audience only. They ride the same fan-out as every post; each feed entry carries the post's `kind` so a group can list just its discussions. Replies are ordinary comments; a new comment anywhere tells everyone already in that conversation (`tellConversation` in `social.ts`).
- **Meetups** live at `groups/{gid}/meetups/{id}` with one reply per member under `rsvps/{uid}`. Members read; only Functions write (`functions/src/meetups.ts`). Counts are recounted from the replies, never incremented. `remindAt` is set about two hours before the start and cleared in a transaction when the 15-minute schedule sends the reminder, so it goes once.
- **Encouragements** (`sendNudge`) may carry a short note. It is stored only in the recipient's notification.

## Open accountability

Groups show counts, never who. The one exception is a group whose owner has switched on open accountability, for accountability partners and groups that have agreed to it.

- **The switch.** `openAccountability` (boolean; absent means off) and `openAccountabilitySince` (the group-local date it was switched on) on `groups/{id}`. Only the member with role `owner` can change it, through `updateGroup` (not leaders, not site admins); it can also be set when the group is created. `setOpenAccountability` in `functions/src/accountability.ts` does the work.
- **What members see.** `groups/{gid}/memberDays/{uid}_{date}` = `{ uid, date, read, minutes, chapters, sessions, updatedAt }`: whether the member read that day, total minutes, and distinct chapters, from all of that day's sessions whether shared or not (the `countPrivateForGroups` setting and the backdating rule for XP do not apply here). Never notes, titles, takeaways, or passages. Only for dates on or after `openAccountabilitySince`, and on or after the day the member joined (in the group's time zone); never for a day that has not started.
- **Writing.** `syncUserDay` calls `syncMemberDays` after the group contribution. For a group that is on, `syncMemberDay` reads the group, the membership and that day's sessions and writes the document in one transaction, replacing values; an unchanged day is not rewritten, and a day with no sessions is deleted. A group that is off costs one read.
- **On.** `openAccountabilitySince` becomes today in the group's time zone and today's reading is filled in for each member. **Off.** Every `memberDays` document is deleted and the date cleared; switching on again starts from that day. A member who leaves, is removed, or deletes their account has their days in that group deleted (`leaveGroupInternal`).
- **Nobody is surprised.** Switching on or off notifies every other member (type `group_accountability`, always recorded in the app; the push is held only by quiet hours) and posts a group event to the feed. `previewInvite` returns `openAccountability`, and the join screen and the "ask to join" screen show the notice before joining. `joinByInvite` takes `toldOpenAccountability`: a join screen that said "no" about a group that has since switched on is refused and shown the invitation again. The group page carries a banner while it is on.
- **Rules.** `memberDays` is readable by members of the group only while the group document has `openAccountability == true`, and is never client-writable. `groups/{id}/internal` stays closed to every client.

**News between partners** (`functions/src/partners.ts`). `syncMemberDay` reports when a day turns from nothing to read (or back). In groups of up to six, each partner is told once, however many groups they share, with a marker document per reader, day and group so a retried trigger stays silent; an undone entry takes the notice back. At 19:30 by each person's own clock, `sendEveningLook` (on the 15-minute schedule) sends at most one line: to someone who has not read, who has; to someone who has, who has not. Both follow the `partners` preference. Home's "Your people today" (`web/features/groups/PeopleToday.tsx`) reads the same member days live; groups that are off show only their count.

## Limits shared by everyone

- **API.Bible** (`functions/src/bibleBudget.ts`). The free plan is 5,000 requests a calendar month for the whole app, with nothing beyond it. Each new chapter is reserved in `adminData/bibleUsage` before it is asked for: 60 a day for one person, a daily pace of three times an even share of what is left, and the month's total. Administrators are told at 70% and 90%; Admin > AI shows the count. When it runs out, passages fall back to the BSB and the reader offers it.
- **Usage reporting** (`apps/web/src/lib/bibleUsage.ts`). API.Bible requires web apps to report each showing of licensed text. The token that comes with a chapter is sent to `fums.api.bible` with a random device id and visit id, and nothing about the person. No third-party script runs in the app.
- **The assistant** (`functions/src/openrouter.ts`). It needs a verified email, stops at 85% of the month's budget so that devotionals can still be reviewed, keeps to a daily pace, and gives a request back only when the provider did not charge for it.
- **Entries.** A day counts at most 100 entries for one person, which bounds what a script can cost.

## Invitations and link previews

`previewInvite` is the one action that may be called without signing in (`public: true` in `core.ts`, counted per hashed network address): the code is the secret. It returns the group's name, description, size, owner's name, and whether open accountability is on, so the join screen can say all of that before anyone makes an account. Messaging apps never run the app, so `/join/**` is served `join.html`, a copy of `index.html` with an invitation preview written at build time (`apps/web/vite.config.ts`); the group's name travels in the shared message instead. The pictures come from `npm run gen:og`.

## Main collections

| Path | Written by | Notes |
|---|---|---|
| `users/{uid}` and `usernames/{name}` | Functions | Public profile card. |
| `users/{uid}/private/{settings,memberIndex,standing,publishing}` | settings: client (limited keys); others: Functions | `memberIndex` lists group and church ids and backs the rules. |
| `users/{uid}/{days,milestones,feed,notifications,devices,annotations,prayerList,prayerFeed,enrollments,aiThreads,aiUsage}` | mixed | Per-user data, readable only by the user. |
| `sessions/{id}` (+ `private/note`) | client | Validated by rules; the note is never shared. |
| `posts/{id}` (+ `comments`, `reactions`) | Functions; comments and reactions by clients | Audience is `friends` flag plus `groupIds`. |
| `friendships`, `friendRequests`, `blocks` | Functions | |
| `groups/{id}` (+ `members`, `feed`, `days`, `badges`, `prayers`, `joinRequests`, `planRuns`, `internal`, `memberDays`) | Functions | `internal` holds who was active and who is in each plan run (`runp_{runId}`); no client can read it. `memberDays` exists only while open accountability is on (above). |
| `churches/{id}` (+ `members`, `announcements`, `prayers`) | Functions | |
| `prayerRequests/{id}` (+ `private/author`, `private/p_{uid}`, `comments`, `prayed`) | Functions | The card is safe for its audience; the author is private when anonymous. `private/p_{uid}` is the once-a-day check for "I prayed"; `prayed` entries have random ids. |
| `plans/{id}` (+ `revisions/{n}/days`, `reviews`, `internal/moderation`) | Functions | Built-in plans are generated in code and have no documents. `internal/moderation` remembers reviewers' decisions and is never client-readable; a revision is readable by the plan's audience only when live or `published`. |
| `invites`, `nudges`, `reminders`, `reports`, `adminQueue`, `adminData`, `config` | Functions | Operational. |
| `friendAsks/{from}_{to}` | Functions | When one person last asked another to be friends and was declined; kept 30 days. No client reads it. |
| `feedback/{id}`, `brokenScreens/{hash}` | Functions | What people wrote, and screens that could not be shown. Administrators read them; cleared 90 days after they were dealt with. |
| `deletions/{uid}` | Functions | An account deletion under way (`functions/src/deletion.ts`), gone when it is done. Resumed by the hourly `weekly` function. No client reads it. |

Index definitions and the query each one serves are in `docs/INDEXES.md`.

## AI

- The assistant asks the model for structured JSON made of prose blocks and passage references. `validateAnswer` removes references that do not exist and prose that quotes Scripture at length; the client renders passages from local Bible data. See `docs/AI_PROMPTS.md`.
- Spend is tracked in `config/ai`; when the monthly budget is reached the assistant is switched off until the next month and admins are told. Every account has the same daily allowance (`AI.dailyLimit`); there are no account levels and nothing to buy.
- Public devotionals are reviewed as described in `docs/MODERATION.md`.

## Offline

The app shell and every opened chapter are cached by the service worker; a whole translation can be downloaded. Firestore uses its persistent cache, so sessions logged offline sync later and derived data follows.

## Deployment

`deploy.yml` builds and deploys Hosting, rules, indexes and functions on every push to `main`, authenticating with Workload Identity Federation. One-time setup is in `docs/SETUP_CLOUD_SHELL.md`.
