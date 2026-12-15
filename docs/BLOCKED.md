# Blocked or unverified

Things that could not be completed or proven during the build, what was tried, and what is in their place.
Nothing here stops the app from running on the emulators.

## Could not be verified without the real project

| Item | What was tried | What is in place |
|---|---|---|
| Real deployment through GitHub Actions | The workflow was written against the documented behaviour of `firebase-tools` and Workload Identity Federation. It cannot run until the owner completes `docs/SETUP_CLOUD_SHELL.md`. | `deploy.yml` runs only on `main` and stops with a clear message if the repository variables are missing. A troubleshooting table in the setup doc maps likely first-deploy errors to one-line fixes. |
| The IAM role list for the deployer and runtime service accounts | Checked against current documentation and the `firebase-tools` source as far as the build network allowed. | The first deploy may name a missing permission. See the troubleshooting table. |
| Real AI calls through OpenRouter | `openrouter.ai` is not reachable from the build environment. | All AI code paths are tested with a deterministic stand-in model. The default model id `anthropic/claude-sonnet-4.5` is **unverified**; set the `AI_MODEL` and `AI_REVIEW_MODEL` repository variables to ids you confirm on OpenRouter. Run `npm run eval:review` with a real key before opening the public library. |
| Push notifications on a real phone | Needs a deployed site, a VAPID key, and a device. | Token registration, the service worker handler, and scheduling are tested; delivery is not. iPhone requires installing the app to the Home Screen first (the app explains this). |
| Google sign-in | The Auth emulator cannot drive a real Google popup in tests. | Email and password sign-in is tested end to end; the Google button calls the standard popup flow. |
| Email through Resend | No key. | `sendEmail` logs and returns while the key is `disabled`. Admin alerts also always appear in the admin area. |
| Licensed translations through API.Bible | No key, and no licence. | The proxy callable and the translation switch exist and are off. |

## Bible sources

| Item | What was tried | What is in place |
|---|---|---|
| ebible.org (WEB) and bereanbible.com (BSB) downloads | Both hosts were blocked by the build network. | WEB and BSB were imported from public mirrors on GitHub. `packages/shared/src/plans/SOURCES.md` and the About page ask the owner to confirm the WEB and BSB licence pages before a wide release. All four translations pass the import validation (book, chapter and verse counts). |

## Product gaps left on purpose

| Item | Why | Workaround |
|---|---|---|
| Deleting a church | No backend action in v1; a church with linked groups needs a careful unwinding. | Church admins can remove members and unlink groups; a site admin can remove a church's verification. |
| A church admin unlinking a group | Only the group's leaders can unlink. | The church admin asks the leader, or a site admin steps in. |
| Stripe / paid tier | Out of scope for v1 by agreement. | The supporter flag and its entitlement document exist; admins can set a user's tier by hand. |
