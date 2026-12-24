# App store plan

Written 24 December 2026. **On hold: the owner is testing with small groups first.** Nothing here is built yet. Store rules change often: check the ones marked (check) again before submitting.

## Recommendation

One app project for both stores, built with Capacitor: the same screens, packed inside a native app. **iPhone first, Android straight after from the same project.**

- iPhone is where people gain most. Today notifications work there only after adding the site to the Home Screen by hand. On Android the web app already installs and notifies from Chrome.
- The native pieces iPhone needs (notifications, sign-in, invitation links) are the same ones Android would use.
- The web app stays as it is and keeps working. Invitations keep opening in the browser for anyone without the app.

Considered for Android: a thin wrapper around the live site (a Trusted Web Activity). It is less work and always up to date, but reading the store's age signal (below) needs native code anyway, and there are developer reports of its notifications failing on some Android versions.

## Accounts (owner)

| | Apple | Google Play |
|---|---|---|
| Cost | $99 a year | $25 once |
| Account type | Organization | Organization |
| Needs | D-U-N-S number, a working website on the company's own domain, a work email on that domain, authority to sign for the company | D-U-N-S number, government ID, website |
| Shown publicly | The company's legal name as seller | Developer email and phone number where applicable |

- The D-U-N-S number is free. Apple says to allow up to 5 business days, and 2 more for it to reach Apple. A Google post from 2023 says it can take up to 30 days. Never pay a third party for one.
- Apple does not accept trade names, or a site with minimal content or only social media pages.
- An individual account would show a person's own name as the seller at Apple. At Google, a personal account opened after 13 November 2023 must first run a closed test with 12 people for 14 days; organization accounts are reported to be exempt (check).

## What the app has already

Reading without an account; deleting an account inside the app; reporting content; blocking people; a published contact address; no ads, purchases, or trackers; Scripture credited to API.Bible with a link.

## What has to be built

| What | Why |
|---|---|
| The app project, with the screens packed inside | Apple: an app must be more than a repackaged website, and may not fetch code that changes its features |
| Native notifications, and the server sending them | A packed app cannot use web notifications. Today's messages carry data only and rely on the browser to show them |
| Google sign-in through the phone's own screen | Google refuses its sign-in page inside an app |
| Sign in with Apple, on the web too | Apple requires an equivalent private option wherever Google sign-in is offered |
| Asking permission before the first question to the assistant, naming who receives it | Apple 5.1.2(i). Today only the privacy policy says it. Also for the devotional helper and review |
| Reporting an answer from the assistant | Google's AI content policy asks for it inside the app. Today only people's content can be reported |
| A word filter on the server for posts, comments, and prayer requests | Apple asks for a way to filter objectionable content. Today there is only a warning on the device, which can be tapped past |
| A public page on how to delete an account | Google wants a link that works without the app |
| Invitation links that open the app when it is installed | Otherwise invitations open the browser, where the person is not signed in |
| Age signals from the store | See below |
| Icons, screenshots, descriptions, privacy answers, a demo account with a group in it for reviewers | Both stores |
| Builds and uploads from GitHub Actions | No Mac is needed: GitHub provides one. Current Apple rule: Xcode 26 and the iOS 26 SDK. Google: Android 16 (API level 36) |

## Things to watch

- **Apple may say no the first time.** Wrapped web apps are looked at closely under guideline 4.2. Native notifications, native sign-in, offline Bibles, and tracked reading are the case for this one.
- **Age laws.** Texas's app store law is reported to be in force while a court case continues. Stores pass an age range and developers must use it, rate the app correctly, and limit and delete that data. One source gives penalties up to $10,000 a violation. Alabama is dated 1 January 2027 and Utah and Louisiana later in 2027. A lawyer should confirm what this asks of a free 13+ app (check).
- **API.Bible.** The free plan is for non-commercial use, judged by whether the app makes money: ads, subscriptions, purchases, or sponsorship would all need a paid plan. It is also limited to one application for each company, and does not say whether a website and store apps are one. Ask before submitting.
- **The 5,000 requests a month** cover everyone. When they run out, NIV, NKJV, and NLT readers see the BSB until the next month.
- **Two ways to update.** The website changes on every deploy; the store apps change only with a new version that is reviewed. The server has to keep working with older versions of the app.
- **The assistant** need not be mentioned in the store description, but the privacy answers and the notes to reviewers must say it is there.
- **The repository is public.** It holds no keys or personal addresses (history checked on the date above). GitHub's Mac machines are free for public repositories; made private, their time would count against the plan's allowance.

## Order of work

1. Owner: D-U-N-S number, company website, then both accounts. Ask API.Bible about store apps.
2. Meanwhile, what helps the web app too: Sign in with Apple (needs the Apple account), permission for the assistant, reporting answers, the server's word filter, the deletion page.
3. The app project, notifications, sign-in, invitation links, age signals, and builds from GitHub.
4. A private test on real iPhones through Apple's TestFlight, with one real group.
5. Store pages, then review for iPhone. Android's internal test and review after that.

New keys this needs: an Apple notification key (uploaded in the Firebase console), an Apple key for uploading builds, and an Android signing key. These are not Google service account keys, so the organization policy does not stand in the way. The last two go into Secret Manager, never into the repository.

## Sources

Apple: [review guidelines](https://developer.apple.com/app-store/review/guidelines/), [enrolling](https://developer.apple.com/programs/enroll/), [D-U-N-S](https://developer.apple.com/help/account/membership/D-U-N-S/), [upcoming requirements](https://developer.apple.com/news/upcoming-requirements/), [age assurance](https://developer.apple.com/support/age-assurance/). Read directly.

Google: [registration](https://support.google.com/googleplay/android-developer/answer/6112435), [account types](https://support.google.com/googleplay/android-developer/answer/13634885), [testing for personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465), [account deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [AI content](https://support.google.com/googleplay/android-developer/answer/14094294), [target version](https://support.google.com/googleplay/android-developer/answer/11926878). Seen through search results only.

API.Bible: [licensing](https://docs.api.bible/quick-start/licensing-and-access) and [questions](https://docs.api.bible/common-questions), read directly; [terms](https://api.bible/terms-and-conditions), through search results only.

Age laws: [state dates and court status](https://guptadeepak.com/app-store-age-laws-2027/), [Texas Tribune](https://www.texastribune.org/2026/05/28/texas-apple-google-app-store-age-verification/), through search results only.

Builds: [GitHub's runners](https://docs.github.com/en/enterprise-cloud@latest/actions/reference/runners/github-hosted-runners), through search results only.
