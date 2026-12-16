# Final report

Everything in the build instructions is on the `build/v1` branch. Nothing has been pushed to `main`, and nothing has been
deployed: the app has only ever run on the local emulators. The requirement-by-requirement ledger is `docs/PROGRESS.md`.

## 1. What was built

| # | Phase | State | Built differently, or not built |
|---|---|---|---|
| 1 | Scaffold | done | — |
| 2 | Bible data (KJV, ASV, WEB, BSB) | done | WEB and BSB came from public GitHub mirrors because ebible.org and bereanbible.com were unreachable from the build machine. Please confirm their licence pages before a wide release. |
| 3 | Reader | done | — |
| 4 | Sign-in, onboarding, profile, settings, export, deletion | done | Google sign-in is wired but could not be tested without a real project. |
| 5 | Sessions (quick log, stopwatch, auto-timer) | done | The auto-timer keeps its state in localStorage rather than IndexedDB. |
| 6 | Personal progress (streaks, coverage, milestones) | done | "Time by book" is shown as chapters read, not minutes. |
| 7 | Friends and feed | done | — |
| 8 | Groups | done | — |
| 9 | Group progress (XP, levels, badges) | done | — |
| 10 | Prayer | done | Marking an anonymous request answered posts no celebration, to keep it anonymous. |
| 11 | Plans and devotionals | done | — |
| 12 | Churches | done | No "delete a church", and only a group's leaders can unlink it from a church. |
| 13 | AI assistant | done | Tested only against a stand-in model. No real model call has been made. |
| 14 | Moderation | done | Same: the reviewer has not been run against a real model. |
| 15 | Notifications | done | Push delivery to a real phone is untested. |
| 16 | Polish (PWA, offline, accessibility, legal drafts) | done | The app is free for everyone by the owner's decision: nothing to buy, no account levels, one daily assistant allowance for every account. |
| 17 | Deployment | done | The workflow and the Cloud Shell guide are written but have never run. |
| 18 | Final audit | done | See below. |

Every other deliberate choice is in `docs/DECISIONS.md`; every known gap is in `docs/BLOCKED.md`.

### The final audit

An independent review of the whole codebase found no hole in the security rules: no path where one person reads another's
sessions, notes, settings, stats or prayer list, or writes anything derived. It did find these, all now fixed and tested:

- A very long devotional could pass review with its tail unread. It is now held for a person.
- An author could resubmit past a hold, a rejection or a report takedown. Now refused; after any human rejection or
  takedown, later public submissions of that plan always go to a person.
- Toggling one group or church setting wiped its description (and a church's statement of faith).
- The author of a prayer request could work out who had prayed anonymously.
- Signing out left the previous person's cached data and push registration on the device.
- Report handling could be abused or dismissed by the person reported; one member could inflate a group's plan-run count;
  junk time zones could stall reminders.

Writing tests for the scheduled jobs also caught two bugs: the weekly group bonus was awarded on Tuesday instead of
Monday, and a prayer request could be archived a day after its warning instead of a week.

## 2. Test results

| Suite | Result |
|---|---|
| Lint and typecheck | clean |
| Unit | 658 passed, 0 failed (11 files) |
| Security rules | 324 passed, 0 failed (10 files) |
| Functions on emulators | 218 passed, 0 failed (14 files) |
| End to end (Playwright, phone and desktop flows) | 36 passed, 0 failed |
| Production build | succeeds |
| GitHub Actions on `build/v1` | passing on the final commit (lint, typecheck, unit, rules, functions, build, end to end) |

Lighthouse on the built app: Home 84 performance / 100 accessibility; reader 83 / 100; sign-in 94 / 96, measured before
a missing landmark was fixed and not re-measured. Details in `docs/QUALITY.md`; screenshots in `docs/screenshots/`.

## 3. Not verified

These cannot be proven without the real project. Treat each as untested until you have seen it work.

- **Deployment.** The GitHub Actions deploy and the IAM role list. The first deploy may name a missing permission; the
  troubleshooting table in `docs/SETUP_CLOUD_SHELL.md` maps the likely errors to fixes.
- **Real AI calls.** OpenRouter was unreachable from the build machine. The model is `openai/gpt-6-luna`; the id is
  listed on OpenRouter but no call has been made with it.
- **Push on a real phone**, especially iPhone, which needs the app added to the Home Screen first.
- **Google sign-in**, email through Resend, and licensed translations through API.Bible.
- **Sign-out cleanup** is covered by the end-to-end run only as far as landing signed out; clearing the offline cache has
  not been inspected by hand.

## 4. Your checklist, in order

1. Open `docs/SETUP_CLOUD_SHELL.md` and paste Blocks 0 to 6 into Google Cloud Shell. They create the keyless service
   accounts and the GitHub trust, and ask you for the OpenRouter key and the admin email. No key file is made, no
   `git clone` is needed, and there is nothing to set in GitHub.
2. In the Firebase console, turn on Email/Password and Google sign-in (the one step that cannot be scripted).
3. Merge `build/v1` into `main`. That triggers the deploy.
4. Sign in with the admin email you typed, and check the admin area opens.
5. Set a billing budget alert on the Firebase project, and a spending cap on the OpenRouter key.
6. Before opening public devotional submissions, run `npm run eval:review` with the real key and read the result.
7. Later, if wanted: API.Bible and Resend keys, App Check enforcement.

## 5. Decisions waiting for you

- The final name and a logo. The name is one value in `packages/shared/src/brand.ts`.
- The AI model, and what you are willing to spend per request and per month (the default budget is $25 a month).
- Already decided: the app is free for everyone, with nothing to buy and no account levels. Every account may ask the
  assistant 100 questions a day, so the monthly budget above is the only cap on AI spend; set it to what you are willing
  to pay.
- The group XP numbers, after a few weeks of real use.
- A read of the privacy policy and terms by someone qualified; they are drafts.
- Whether the WEB and BSB sources need replacing with the official downloads.
