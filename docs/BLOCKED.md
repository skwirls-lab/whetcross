# Blocked or unverified

Things that could not be completed or proven during the build, what was tried, and what is in their place.
Nothing here stops the app from running on the emulators.

## Could not be verified without the real project

| Item | What was tried | What is in place |
|---|---|---|
| Real deployment through GitHub Actions | The workflow was written against the documented behaviour of `firebase-tools` and Workload Identity Federation. It cannot run until the owner completes `docs/SETUP_CLOUD_SHELL.md`. | `deploy.yml` runs only on `main` and stops with a clear message if the repository variables are missing. A troubleshooting table in the setup doc maps likely first-deploy errors to one-line fixes. |
| The IAM role list for the deployer and runtime service accounts | Checked against current documentation and the `firebase-tools` source as far as the build network allowed. | The first deploy may name a missing permission. See the troubleshooting table. |
| Real AI calls through OpenRouter | `openrouter.ai` is not reachable from the build environment. | All AI code paths are tested with a deterministic stand-in model. The model is `openai/gpt-6-luna` (set in `deploy.config.env`; the id is listed on OpenRouter but no call has been made with it). Run `npm run eval:review` with a real key before opening the public library. |
| Push notifications on a real phone | Needs a deployed site, a VAPID key, and a device. | Token registration, the service worker handler, and scheduling are tested; delivery is not. iPhone requires installing the app to the Home Screen first (the app explains this). |
| Google sign-in | The Auth emulator cannot drive a real Google popup in tests. | Email and password sign-in is tested end to end; the Google button calls the standard popup flow. |
| Email through Resend | No key. | `sendEmail` logs and returns while the key is `disabled`. Admin alerts also always appear in the admin area. |
| Licensed translations through API.Bible | The key is the owner's, so real requests are not made from tests. | The whole path is tested against a stand-in. After a deploy, open a chapter in a licensed translation; the Functions log shows `bible_proxy_no_usage_token` if the text comes without the token needed for usage reporting. |

## Bible sources

| Item | What was tried | What is in place |
|---|---|---|
| ebible.org (WEB) and bereanbible.com (BSB) downloads | Both hosts were blocked by the build network. | WEB and BSB were imported from public mirrors on GitHub. `packages/shared/src/plans/SOURCES.md` and the About page ask the owner to confirm the WEB and BSB licence pages before a wide release. All four translations pass the import validation (book, chapter and verse counts). |

## Product gaps left on purpose

| Item | Why | Workaround |
|---|---|---|
| Deleting a church | No backend action in v1; a church with linked groups needs a careful unwinding. | Church admins can remove members and unlink groups; a site admin can remove a church's verification. |
| A church admin unlinking a group | Only the group's leaders can unlink. | The church admin asks the leader, or a site admin steps in. |

## Not testable on the emulators

| Item | Why | What covers it instead |
|---|---|---|
| Scheduled functions (reminders every 15 minutes, weekly group bonus, daily maintenance, monthly AI budget reset) | The emulator does not load scheduled functions without a Pub/Sub emulator. | Their logic is in ordinary exported functions (`sendReminders`, `weeklyBonuses`, `dailyMaintenance`, `resetAiBudget`), which `tests/integration/13-scheduled.test.ts` calls directly against the emulators: who is reminded when, the weekly bonus award, prayer archiving and stale-token pruning are tested. Only the schedule wiring in `functions/src/index.ts` and real push delivery are not. The schedules themselves first run after the real deploy: check Cloud Scheduler shows four jobs and that the Functions log has no errors after the first day. |
| Actual push sending, quiet hours on the push itself, pruning of dead device tokens | Sends are skipped in the emulator. | The in-app notification records and preference handling are tested. |

## Known small gaps

| Item | Effect |
|---|---|
| A declined join request leaves the leaders' notification in place. | Cosmetic; the notification links to a request that is gone. |
| After someone deletes their account, old notification text other people received can still contain that person's display name. | Ids are removed everywhere; the text of past notices is not rewritten. |
| A church whose only admin deletes their account is left without an admin. | The backend gives site admins church-admin rights on every church, but there is no screen for promoting a member from outside the church yet; it needs a small admin tool or a manual data fix. |
| Leaving a group does not remove that day's contribution to the group. | The day's count stays as it was when they read. |
| Verbatim Scripture typed by the AI model with no quotation marks cannot be detected by the shared validator. | The prompt forbids it and quoted text is stripped; passages are always rendered from the app's Bible data. Worth a spot check during the real-model evaluation. |
| A per-user default for "show what I read" (passages) does not exist; the quick log has the toggle, auto-logged sittings share passages when shared. | Add a `sharePassages` setting if wanted. |
| A time zone that is not a real one stays in the person's settings as they wrote it. | It is treated as UTC wherever it is used and is indexed for reminders as UTC. Rules cannot check a name against the zone database, and the only client that writes it takes it from the device. |
| Someone removed from a group, or who leaves it, stays in the counts of that group's plan runs until they leave the plan or delete their account. | Their enrollment is theirs and is kept. The award still needs half of the current members to have finished. |
| The review suggested the rate-limit cleanup query matched nothing. | Not a fault: the upper bound was the character U+F8FF written literally, which is invisible in most editors. It is now written as an escape; the existing maintenance test covers it. |
| The session trigger's tolerance of a deleted session is tested by calling the trigger body with the event, not through the emulator. | The emulator does not redeliver events, so the late event has to be made by hand. |
| A submission withdrawn at the exact moment its review finishes is covered by a test that passes whichever lands first. | The transaction that guards it cannot be raced on purpose on the emulators. |
