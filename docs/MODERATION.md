# Moderation

How content is kept safe, who sees what, and what an admin is asked to do.

## Principles

- Most of the app is private or shared with people you chose. Only the **public library** of devotionals is open to everyone, so that is where review is strict.
- An AI reviewer reads every public devotional first. A person looks only at what it flags, or at what it could not review.
- If the reviewer fails for any reason, the devotional is **held**, never published. This is called failing closed.
- The baseline protects the core of the gospel. It is deliberately silent on matters where faithful, Bible-believing Christians differ.

## Doctrinal baseline

**Flag (hold for a person):**

- Denying the Trinity, or the full deity or full humanity of Christ.
- Denying the virgin birth or the bodily resurrection.
- Teaching that salvation requires anything other than grace through faith in Christ (works, sacraments, church membership, or any addition).
- Treating any writing outside the 66-book canon as Scripture, or claiming new revelation equal to Scripture.
- Prosperity gospel: promises of wealth, health, or success in exchange for faith or giving.
- Scripture misquoted, or a verse used to teach the opposite of what its passage says.
- Spam, abuse, harassment, sexual content, solicitation or fundraising, political campaigning, self-promotion links.

**Do not flag (faithful believers differ):** baptism mode and timing, end-times views, spiritual gifts, church government, Calvinism versus Arminianism, worship style, Bible translation preference.

The same text is sent to the reviewer model (`DOCTRINAL_BASELINE` in `packages/shared/src/review.ts`; full prompt in `docs/AI_PROMPTS.md`). Change it in code, then run `npm run docs:prompts` and update this page.

## Public devotional pipeline

Runs when an author submits to the public library, and again for every revision.

1. **Mechanical checks, no AI.** Every reference must parse and exist; length limits; links and contact details; a profanity list. Problems go straight back to the author with the exact place. No person is involved.
2. **AI review.** The reviewer receives the devotional and the actual text of every cited passage with its surrounding verses, and returns a structured verdict: `pass` or `flag`, categories, findings that each quote an excerpt, and a short summary.
3. **Outcome.**
   - `pass`: published at once; the author is notified.
   - `flag`: held. The author sees "under review". Admins get a notification, an entry in the review queue with the full report, and an email to the support address when email is enabled.
   - Model error, timeout, or an answer that does not validate: **held**, and admins are told.
   - Longer than the reviewer can be shown in full: **held**. A verdict on part of a devotional is not a verdict on it.
   - Changed between submission and the verdict: **held**. Only content matching the fingerprint taken at submission is published.
4. **A person decides** in the admin area: approve, ask for changes, or reject with a reason the author sees.
5. **A person's decision sticks.** While a devotional is held, its author cannot submit it again; they can withdraw it. After a rejection or a request for changes they must edit it before submitting again, and from then on every submission of that devotional is held for a person even when the automatic reviewer finds nothing. The same goes for one taken out of the library by reports or by an administrator. Three rejections by a reviewer in thirty days pause the author's public submissions; the count is the reviewers' record and does not change when the author deletes or resubmits a plan.

Group-only and private devotionals are not AI-reviewed; they follow the group's own leadership. Church-scope devotionals are approved by a church admin.

## Reports

The person whose post or prayer request a comment is under can remove it themselves, as can the group's leaders.

Anyone with a verified email can report a post, comment, prayer request, announcement, devotional, profile, group, or church that they are able to see.

- Reports inside a group go to that group's leaders; inside a church, to its admins; everything else, and anything a leader does not resolve, to site admins.
- A report about a group, a church, or a profile goes to site admins only: the leaders it would go to are its subject. A leader cannot dismiss a report about something they wrote themselves; they can remove it, and the report stays open for site admins.
- A public devotional that collects **3 reports** from different people is unpublished automatically and placed in the review queue.
- The person reported is never told who reported them.

## What admins can do

Open `/admin` (visible only to accounts whose email was entered as an admin during setup).

| Tab | Use |
|---|---|
| Review | Read held devotionals next to the reviewer's findings; approve, request changes, or reject. |
| Reports | See open reports, remove the content, or dismiss. |
| Users | Look someone up; suspend them, stop them publishing, or rebuild their progress. |
| Churches | Mark a church as verified. |
| Library | Feature or unpublish public devotionals. |
| AI | Turn the assistant on or off, set the monthly budget, see spend. |
| Metrics | Aggregate counts only. |

## Checking the reviewer

`npm run eval:review` runs the reviewer over the sample devotionals in `scripts/review-fixtures/` and reports every case it got wrong. A devotional that should have been flagged but passed is the serious error; the command fails if there is one. Run it with a real `OPENROUTER_API_KEY` before opening the public library, and again whenever the model or the prompt changes. Without a key it only checks the fixtures themselves.

## What a report holds

A report copies what the item said at that moment. Leaders and administrators see that copy, whether the item is still the same, has been changed (and to what), or is gone. An anonymous prayer request stays anonymous in it. A report and its copy are deleted 90 days after the report is decided.

- **Meetups** can be reported by any member. A leader can remove one; its notice in the feed goes with it.
- **The note on an encouragement** is seen only by the person who received it, so only they can report it, from the notification. It goes to the site's administrators and never to group leaders, because a leader may have written it. The server keeps a note for 90 days for this purpose. "Remove and resolve" takes it out of the recipient's list.
- Deleting an account removes the reports about that person along with their content, as before. Decide on a serious report before then if you can, or suspend the account first (Admin > Users), which ends its sign-in within the hour.

