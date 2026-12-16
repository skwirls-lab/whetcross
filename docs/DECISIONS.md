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

## Decisions from the audit round

| Decision | Reason |
|---|---|
| Open accountability: a group's owner (only the owner) can switch on a setting that lets every member see every member's daily reading: whether they read, total minutes, and chapter count, from the day it was switched on, whether or not a session was shared. Notes, titles, takeaways, and unshared passages are never shown, and nothing from before that day (or before a member joined). Off is the default and an absent field means off. Switching it tells every member and the group feed; people are told before joining; switching off deletes what was shown. | The owner asked for it: accountability between partners is what the app is for, and counts alone cannot do that. The founding rule "group progress shows counts, never who" now holds for every group that has not opted in. |
| An open-accountability day counts every session of that day, including private ones, ones the member excluded with "count my private entries toward my groups" off, and ones logged late. | The group agreed to see whether each person read; a private or late entry is still reading. The setting's description says so. |
| The notice of open accountability being switched on or off has no notification preference of its own: it is always recorded in the app and pushed unless quiet hours hold it. | It changes what others can see of a person, so it should not be silenced by a preference about progress news. |
| Invite codes live in `groups/{id}/private/invite` and `churches/{id}/private/invite`, readable only by leaders and admins. The parent document carries only `inviteEnabled`. | A code on the group or church document could be read by people who were only allowed to see the group's name. |
| A session's date must be no later than tomorrow and no earlier than about a month back (rules). For group progress, a session counts unless it is in the future for both the group's time zone and the member's own. | Stops future-dated sessions inflating group XP without dropping honest reading by a member whose time zone is ahead of the group's. |
| Comments, reactions, and sharing a session require a verified email. An unverified person's sessions still count privately and for their group's totals. | Spec §4.1: sharing surfaces need a verified address; private tracking should not. |
| A day logged more than two days late still counts as an active day but does not repair a broken streak. | Spec §10.1; the two-day window is `STREAK.backfillDays`. |
| The welcome XP for a member's first session in a group is recorded in the group's hidden `internal` data and is earned once, even after leaving and rejoining. | A flag on the member document showed other members who had logged. |
| A blocked pair cannot read each other's profile. The blocker's list keeps the display name captured at the time of blocking. | The blocker must still recognise whom to unblock. |
| Reactions are logged per user in `users/{uid}/reacted` by Functions. | Lets account deletion remove a person's reactions without a collection-group index on document ids. |
| When a group leader removes a prayer request that is also shared elsewhere, it is removed from that group only. | A leader's authority ends at their own group. |
| A revision that a reviewer has seen is never edited in place; the next save starts a new revision, and saving is refused while a plan is held. | "Approve" must publish exactly what was reviewed. |
| Friend requests require a verified email (stricter than the spec asks). | Cuts spam at no cost to real users. |
| Reminders and new-post notices leave an in-app record only when that notification type is switched on. | Otherwise turning a notice off would still fill the notification list. |
| Lighthouse no longer has a PWA category. Installability is checked by the manifest, service worker and offline end-to-end test instead. | Tooling change; the requirement's intent is covered. See `docs/QUALITY.md`. |
| The main script is split into `react`, `firebase` and `firestore` chunks. | The Firebase SDK is most of the download; separate files stay cached across app updates. |
| Marking an anonymous prayer request answered posts no celebration to the feed; people who prayed are still notified. | A feed post needs an author, and naming one would undo the anonymity the person asked for. |
| A quiet prayer request is archived only once its author was asked at least six days earlier, however overdue it is. | The notice promises a week. If the daily job missed days, a request could otherwise be archived the day after its author was first asked. Six rather than seven because the job may run a few seconds earlier than on the day it asked. |
| The daily reminder starts switched on in onboarding. Notification permission is still asked only when the person touches the switch or turns notifications on in Settings. | Spec §14.1 wants the reminder on by default; browsers penalise permission prompts nobody asked for. |
| `docs/SETUP_CLOUD_SHELL.md` names the real project id, repository and a display name literally. | The owner pastes those commands as they are; the brand rule is about code, which reads `packages/shared/src/brand.ts`. |
| Every sign-out path (Sign out, Sign out everywhere, account deletion, the welcome screen) runs one routine, `signOutHere` in `apps/web/src/lib/signOut.ts`: it removes this device's push entry and invalidates its push token while still signed in (best effort, a few seconds at most, never blocking), signs out, clears the app's own web storage and the Firestore offline cache, and reloads to the landing page; other open tabs follow. Kept on the device: the device id, downloaded translations, and the reading appearance (theme, font) out of the settings. A tracked reading is stored with the account it was read under and is dropped, never logged, under any other. | A bare sign-out left the previous person's settings, reading history, cached documents, and push notifications on a shared device, and a pending reading could be logged under the next account. The reload is needed because the cache can only be cleared on a terminated Firestore instance. Signing out offline cannot remove the server-side device entry; invalidating the token on the device is what stops delivery there. |
| A public devotional the automatic reviewer cannot be shown whole (more than 120,000 characters of text, or more cited Scripture than the 80,000 characters it is given) is held for a person. The author's own check says the same and gives no verdict. One plan revision may hold at most 1,000,000 characters of text (`LIMITS.planTotalCharsMax`). | A pass on the part the reviewer saw used to publish the whole revision. Each cited passage is still shown to the reviewer up to 3,000 characters with its surrounding verses; that is the Bible's own text from the app's data, so trimming it hides nothing the author wrote. |
| Once a person rejects a devotional or asks for changes, or it is taken out of the library by reports or by an administrator, every later public submission of that plan is held for a person, even when the automatic reviewer passes it. This is permanent for the plan and is kept in `plans/{id}/internal/moderation`, which no client can read. | The plan's status is something the author changes by submitting again, so it cannot be where a reviewer's decision is remembered. A plan with that history is rare enough that a person can look at it each time. |
| While a devotional is held for a person, its author cannot submit it again to any audience; they can withdraw it. After a rejection or a request for changes the same revision cannot be submitted to the public library: the author has to save an edit first. A plan pulled from the library cannot be sent back to it until the author has withdrawn it or published it privately, and then it is held. | Submitting again used to put a held, rejected or pulled devotional back in front of the automatic reviewer alone. |
| The limit of three rejections in thirty days counts rejections by a site reviewer, recorded at the moment of the decision in `users/{uid}/private/publishing`. "Changes requested", the mechanical check and a church admin's decision do not count. | The count used to be of plans whose status was `rejected`, which the author could clear by deleting or resubmitting them. |
| A public submission stores a fingerprint (SHA-256 of the revision's title, description and days). Automatic publishing and an administrator's approval both happen in a transaction that checks the fingerprint and that the submission is still waiting; a mismatch holds it, or refuses the approval. | Only what was reviewed is published, and a submission withdrawn during review stays withdrawn. |
| A plan revision is readable by people other than its author, site admins and church admins only when it is the live revision or carries `published: true`, which Functions set when a revision is published and clear when a pulled revision is rejected. | Revision numbers are sequential, so anyone who could open a plan could read a revision that was held or rejected. |
| The plan document no longer carries `pendingMeta`. The editor reads the title and description of an unpublished edit from the revision document, which only the author and reviewers can read. | A published plan's document is readable by its audience, and the pending title and description of an unreviewed edit were on it. |
| `updateGroup` and `updateChurch` change only the fields that were sent. | The schemas were the creation schemas made optional, and optional fields with defaults were filled in, so switching one setting reset the description, emoji and colour. |
| "I prayed" writes two records: `prayerRequests/{id}/private/p_{uid}`, which no client can read and which enforces once a day, and an entry under `prayed` with a random id that the author can read. An anonymous entry carries the UTC date instead of the person's local date. Entries written before this change keep their old ids; nothing was deployed, so there is nothing to migrate. | The old id was a hash of the request, the person and the date, all of which the author knows for every member of a group, so they could work out who prayed anonymously. A local date narrows down who it was by time zone. |
| An anonymous prayer request is listed for every member of the groups it was shared with, including people the author has blocked or been blocked by. | It is in the group's list for them either way. Leaving it out of their own list alone would tell them the anonymous author is someone they have a block with. |
| The reminder index stores each person's zone under its canonical IANA name; a zone that is not one is indexed as UTC, as it is treated everywhere else. The reminder job walks only canonical names. The settings rule only checks the shape of the name, because rules cannot check it against the zone database. | The list of zones is walked every fifteen minutes; a client could grow it without limit by writing made-up names or other spellings. |
| A settings change keeps the index's record of today's reminder. People whose only reminder is a prayer-list item are indexed while one asks for a reminder. | Saving settings used to earn a second reminder the same day, and prayer-list-only reminders were never sent. |
| Reporting needs a verified email and an item the reporter can see; anything else answers "not found". Reports about a group, a church or a profile go to the site admins only. A leader cannot dismiss a report about something they wrote; if they remove it, the report and its admin queue entry stay open for the site admins. | Reports were a way to probe for hidden items and to pull things down from throwaway accounts, and the subject of a report could close it. |
| A group plan run's counts are worked out from `groups/{id}/internal/runp_{runId}` (who joined, their days, who finished) and replaced on every change. Leaving a run takes the person's days and finish out of its counts. | Counts were incremented and never decremented on leaving, so joining, finishing, leaving and joining again could reach the group award alone. The names stay where no client can read them; the run document shows counts. |
| A plan reference on a session counts only with a whole day number from 1 to 400 and well-formed ids (rules and Functions). | A fractional day was stored as a completed day and counted towards finishing. |
| One session adds at most 150 chapters to a group's total (`LIMITS.groupChaptersPerSessionMax`, the length of Psalms). The person's own record keeps everything they logged. | A single entry of thirty whole-book ranges added hundreds of chapters to the collective total. |
| The assistant's daily allowance is counted per UTC day. The web app reads the same day's count. | It was keyed on the date in the time zone from the person's settings, which they can change to start a new day. |
| The author's check costs one request plus one for each further 40,000 characters sent to the reviewer (`AI.checkCharsPerRequest`). A check that fails the mechanical stage costs one. | A check of a very long devotional cost the same as a one-line question. |
| The Bible proxy needs a finished, unsuspended account and allows 120 books an hour. | It only needed a sign-in; a whole translation is 66 books. |
| Licensed text is fetched one chapter per request (`bibleProxy` with `chapter`), 240 chapters an hour per person. The whole-book request still answers but is cut from 120 to 6 an hour, on its own count. Each function instance remembers a chapter in memory for 10 minutes; the browser remembers the chapters of the current visit in memory. Nothing licensed is written anywhere durable. A licensed translation cannot be word-searched or downloaded, and a passage box shows at most 5 of its chapters and only once it is on screen. This replaces the row above. | API.Bible's free plan allows about 5,000 requests a day for the whole app, and a book cost one request per chapter (Psalms: 150), so a few readers could use up the day. The licence is for text fetched on demand, not kept. The web app had also never listed the licensed translations an admin added; it now reads `config/translations` when signed in. |
| The emulator answers for licensed text with a stand-in (`BIBLE_FAKE=1`), honoured only inside the emulator. | The chapter path can be tested end to end without a key; a stray setting in production changes nothing. |
| `markPrayerAnswered`, `requestChurchLink`, `respondChurchLink` and `setMemberRole` are rate limited and do nothing when the state is already what was asked. A second "answered" can still correct the note, without notifying anyone or resetting the celebration post. | Repeating them re-notified people, reset the post's reactions and comments, or counted a linked group twice. |
| Signing out everywhere also deletes the account's device push entries. | A device that was signed out kept receiving that account's notifications until its token expired. |
| The church document stays readable by id to any signed-in person, including `createdBy`. | Churches are a directory people open from a link before joining. The field is an account id and nothing else; profile cards are public, and no screen shows it. Hiding it would mean moving it to a private document for no gain in privacy. |
| The deploy needs no GitHub repository variables. Non-secret settings are in `deploy.config.env`; admin and support emails are in the `DEPLOY_SETTINGS` secret typed once in Cloud Shell; the Firebase web configuration is read from Firebase during the deploy; web push uses the project's built-in key. | Fewer things for the owner to copy by hand, and no email addresses in the repository. |
| The AI model is `openai/gpt-6-luna` for both the assistant and the reviewer. | The owner's choice. |
| Signed out, `/` is a marketing page without the app's navigation; signed in, it is the home screen. | The owner asked for a landing page that leads into the app. |
| The callable functions are deployed without a public `allUsers` invoker; the deploy switches off Cloud Run's invoker check on those three services instead. | The owner's organization blocks `allUsers` grants (the first real deploy failed at "set invoker"). The functions check the signed-in user themselves either way. |
| The app is free for everyone, with nothing to buy: no paid plan, no account levels, no Support screen, and no payment code. Every account has the same assistant allowance, `AI.dailyLimit` = 100 requests a day; the per-request input limits and the monthly budget guard are unchanged. Suspension flags moved to `users/{uid}/private/standing`, written by Functions only and not readable by clients. | The owner's decision, and a condition of the Bible text licence the owner wants. The owner pays the running costs; the monthly budget guard is what caps them. Nothing was deployed, so there is no old data to migrate. |
| Groups talk through three things, all inside a group: discussions (a post of kind `discussion`: a question with an optional passage, group audience only, listed by a Discussions filter on the group feed and startable from a selected verse in the reader), meetups (`groups/{gid}/meetups` with replies under `rsvps`, written only by Functions, one reminder about two hours before the start), and an optional note of up to 200 characters on an encouragement. There is no group chat and no private messaging. | The owner asked for ways to encourage, discuss Scripture and coordinate. Groups already have a chat elsewhere; what they lack is conversation tied to a passage and a place to plan. A private messenger between adults and teenagers would need moderation of content nobody else can see, so the only one-to-one words are the encouragement note: one a day per pair, verified email required, nothing between blocked people, and the recipient can switch encouragements off or report the sender's profile. |
| Questions and meetups notify the group by default under one new preference, `groupTalk`; ordinary posts stay opt-in. | A question or an invitation is addressed to the group and is useless unseen; routine sharing is not. |
| Any member can plan a meetup; only the planner or a leader can change or cancel it. Times are stored as an instant and shown in each reader's own time zone. Meetups are removed 30 days after they start. When an account is deleted, meetups that person planned stay for the group under "A former member". | Coordination should not wait on a leader. The rest follows how the group's other shared content is handled. |
