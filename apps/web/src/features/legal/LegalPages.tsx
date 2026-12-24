/**
 * Terms of Use, Privacy Policy, Community Guidelines, and About.
 *
 * DRAFTS. The Terms and Privacy Policy below were written in plain language as a starting point and have NOT been
 * reviewed by a lawyer. The operator should have them reviewed before a wide release (build instructions §18.3).
 * The product and operator names come from BRAND; do not type them in here.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AI, BRAND, LIMITS } from '@app/shared';
import { Card } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { Passage } from '@/components/Passage';
import { useTranslations } from '@/lib/bible';

const LAST_UPDATED = 'December 2026';
const supportEmail = import.meta.env.VITE_SUPPORT_EMAIL || BRAND.supportEmail;

function H({ children }: { children: ReactNode }) {
  return <h2 className="mt-7 text-base font-semibold text-ink">{children}</h2>;
}
function P({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-[15px] leading-relaxed text-ink">{children}</p>;
}
function UL({ children }: { children: ReactNode }) {
  return <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink marker:text-muted">{children}</ul>;
}
function A({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="font-medium text-accent hover:underline">
      {children}
    </Link>
  );
}
function Support() {
  return (
    <a href={`mailto:${supportEmail}`} className="font-medium text-accent hover:underline">
      {supportEmail}
    </a>
  );
}

function DraftNote() {
  return (
    <Card role="note" className="border-gold bg-raised text-sm text-ink">
      <strong className="font-semibold">Draft.</strong> This page is a plain-language draft and has not yet been reviewed by a lawyer. {BRAND.operator} should have it reviewed before {BRAND.name} is opened to a wide audience. If anything here is unclear, write to <Support />.
    </Card>
  );
}

function LegalNav({ current }: { current: 'terms' | 'privacy' | 'guidelines' | 'about' }) {
  const links = [
    { id: 'about', to: '/about', label: `About ${BRAND.name}` },
    { id: 'terms', to: '/terms', label: 'Terms of Use' },
    { id: 'privacy', to: '/privacy', label: 'Privacy Policy' },
    { id: 'guidelines', to: '/guidelines', label: 'Community Guidelines' },
  ].filter((l) => l.id !== current);
  return (
    <nav aria-label="Related pages" className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-sm">
      {links.map((l) => (
        <A key={l.id} to={l.to}>
          {l.label}
        </A>
      ))}
    </nav>
  );
}

function Updated() {
  return <p className="mt-3 text-xs text-muted">Last updated: {LAST_UPDATED}</p>;
}

function TranslationCredits() {
  const list = useTranslations();
  return (
    <>
      <UL>
        {list.map((t) => (
          <li key={t.id}>
            <span className="font-medium">
              {t.name} ({t.id}).
            </span>{' '}
            {t.copyright}
          </li>
        ))}
      </UL>
      <P>
        The King James Version, American Standard Version, World English Bible, and Berean Standard Bible are in the public domain. The Berean Standard Bible was dedicated to the public domain by its publisher in 2023. “World English Bible” is a trademark of eBible.org. In the United Kingdom, rights in the King James Version are held by the Crown under letters patent. The text of each translation is shown as published, apart from tidying of spacing.
      </P>
      <P>Any other translation offered in the reader is used under licence from its publisher, and its copyright notice is shown above and in the reader. The text of those translations is provided by{' '}
        <a className="underline" href="https://api.bible" target="_blank" rel="noopener noreferrer">
          API.Bible
        </a>
        .
      </P>
    </>
  );
}

export function TermsPage() {
  return (
    <>
      <PageHeader title="Terms of Use" back />
      <Page>
        <DraftNote />
        <Updated />

        <H>Who we are</H>
        <P>
          {BRAND.name} is operated by {BRAND.operator} and run as a ministry. It helps you keep a record of your time in the Bible, see your own progress, and encourage the people you walk with. These terms are the agreement between you and {BRAND.operator} for using it. If you do not agree with them, please do not use the app.
        </P>

        <H>Free, with no advertising</H>
        <P>
          {BRAND.name} is free. It carries no advertising and your data is not sold. There is nothing to buy: no purchases and no upgrades. Every account has the same features and the same daily assistant allowance.
        </P>

        <H>Who can use it</H>
        <UL>
          <li>You must be 13 or older. If you are under 13 you may not create an account. If we learn that an account belongs to someone under 13, we will delete it.</li>
          <li>You are responsible for your account and for keeping your sign-in details to yourself.</li>
          <li>You can read the Bible in the app without an account. Everything else needs one.</li>
        </UL>

        <H>What you write stays yours</H>
        <P>
          You own what you write and log here: your takeaways, notes, posts, comments, prayer requests, and any devotionals or plans you author. So that the app can work, you give {BRAND.operator} permission to store that content and to show it to the audience you choose for it — only you, your friends, a group, your church, or, for devotionals you submit to the public library, everyone who uses {BRAND.name}. That permission ends when you delete the content or your account, except as described under “Leaving” below.
        </P>
        <P>Private notes are stored separately from anything shareable and are never shown to anyone but you.</P>

        <H>How to treat one another</H>
        <P>
          By using {BRAND.name} you agree to follow the <A to="/guidelines">Community Guidelines</A>. In short: be kind, be honest, keep confidences, do not harass or spam, and do not use the app to sell, fundraise, or campaign. Group leaders, church admins, and our administrators may remove content or members that break the guidelines, and we may suspend or close accounts that do so seriously or repeatedly.
        </P>

        <H>The public library and doctrinal review</H>
        <P>
          Devotionals submitted to the public library are checked before they are listed: first by automatic checks, then by an AI reviewer, and by a person whenever something is flagged. They are reviewed against a short statement of historic Christian belief set out in the Community Guidelines. We may decline, unpublish, or remove public content at our discretion. Review is a safeguard, not a guarantee; what an author writes remains the author’s responsibility and is not the teaching of {BRAND.operator}.
        </P>

        <H>The AI assistant</H>
        <UL>
          <li>The assistant’s answers are generated by an AI model. They can be wrong. Test everything against Scripture, and talk with your pastor or a mature believer about serious matters.</li>
          <li>The assistant gives Bible references; the Bible text you see always comes from the published translation.</li>
          <li>The assistant is not a pastor, counsellor, doctor, or lawyer, and it is not a substitute for your local church. If you or someone else is in danger, contact your local emergency services.</li>
          <li>
            Your questions are sent to a third-party AI provider to be answered, as described in the <A to="/privacy">Privacy Policy</A>. There is a daily limit on requests (currently {AI.dailyLimit} a day, the same for every account), and the assistant may be switched off at times to keep costs under control.
          </li>
        </UL>

        <H>Bible translations</H>
        <P>The Bible text in {BRAND.name} comes from these translations:</P>
        <TranslationCredits />

        <H>Our part, and its limits</H>
        <P>
          We work to keep {BRAND.name} available and your data safe, but the app is provided as it is, without warranties of any kind. It may change, have faults, or be unavailable at times, and features may be added or removed. To the extent the law allows, {BRAND.operator} is not liable for indirect or consequential loss arising from your use of the app. Nothing in these terms takes away rights you have under the law where you live that cannot be waived.
        </P>

        <H>Leaving</H>
        <P>
          You can stop using {BRAND.name} at any time. You can download a copy of your data and delete your account from <A to="/settings">Settings</A>. Deleting your account deletes what you logged and what you shared. For devotionals you published to the public library you choose whether they are deleted or kept and credited to “a former member”.
        </P>

        <H>Changes to these terms</H>
        <P>If we change these terms in a way that matters, we will tell you in the app before the change takes effect. If you keep using the app after that, the new terms apply.</P>

        <H>Contact</H>
        <P>
          Questions about these terms: <Support />.
        </P>
        <LegalNav current="terms" />
      </Page>
    </>
  );
}

export function PrivacyPage() {
  return (
    <>
      <PageHeader title="Privacy Policy" back />
      <Page>
        <DraftNote />
        <Updated />

        <H>The short version</H>
        <UL>
          <li>
            {BRAND.name} is operated by {BRAND.operator}. It is free, shows no advertising, and does not sell your data or share it with advertisers.
          </li>
          <li>Everything you create starts out private. Something is shared only when you choose to share it, and only with the people you choose. The one exception is a group whose owner has turned on open accountability: its members see each other’s daily reading (whether you read, how long, and how many chapters), and you are told before you join and whenever it changes.</li>
          <li>We collect as little as we can: no date of birth, no location beyond your time zone, no contact list, and no third-party analytics or advertising trackers.</li>
          <li>You can download your data or delete your account at any time from <A to="/settings">Settings</A>.</li>
        </UL>

        <H>What we store, and why</H>
        <UL>
          <li>
            <span className="font-medium">Your account.</span> Your email address, the display name and username you choose, an optional photo and short bio, and the fact and time that you confirmed you are 13 or older and accepted these terms. We use this to sign you in and to show your name to people you connect with.
          </li>
          <li>
            <span className="font-medium">What you log.</span> Your reading and prayer sessions (what you read, for how long, from what source), your takeaways and private notes, highlights, bookmarks, reading-plan progress, your personal prayer list, and the totals worked out from these, such as your streak and which chapters you have read. We store this so that you can see your own history and progress.
          </li>
          <li>
            <span className="font-medium">What you choose to share.</span> Posts, questions you ask a group, comments, reactions, prayer requests, meetups you plan and your answer to a meetup, a note you add to an encouragement, and devotionals or plans you write, together with the audience you chose for each. We store this to show it to that audience. A note on an encouragement goes only to the person you send it to; the server keeps a copy for up to 90 days so that they can report it if they need to. When something is reported, a copy of what it said is kept with the report until 90 days after it has been dealt with. Anyone you or your group send an invite link to can see the group’s name, its description, how many members it has, and the name of its owner.
          </li>
          <li>
            <span className="font-medium">Your connections.</span> Your friends, the groups and churches you belong to, and people you have blocked.
          </li>
          <li>
            <span className="font-medium">Settings.</span> Your preferred translation, reader display choices, reminder time, notification choices, and your time zone (so that days and reminders line up with your clock).
          </li>
          <li>
            <span className="font-medium">Device push tokens.</span> If you turn on notifications, we store a token for each device so that we can send them. You can turn notifications off at any time in Settings.
          </li>
          <li>
            <span className="font-medium">Assistant conversations.</span> Questions you ask the AI assistant and its answers are saved to your account so that you can come back to them. You can delete any conversation. We also keep a count of how many requests you have made each day, to apply the daily limit.
          </li>
          <li>
            <span className="font-medium">Reports.</span> If you report something, we keep the report and who made it so that leaders and administrators can act on it. The person you report is not told who reported them.
          </li>
          <li>
            <span className="font-medium">Feedback.</span> If you send us feedback, we keep what you wrote with your name, the part of the app it is about, and the kind of device you were on. Your email address is included only if you say we may write back. It is deleted 90 days after we have dealt with it, or with your account.
          </li>
          <li>
            <span className="font-medium">Screens that break.</span> If the app cannot show you a screen, it tells us which kind of screen, what went wrong in the program, and the kind of device. This does not say who you are or what was on the screen.
          </li>
        </UL>

        <H>What is private by default</H>
        <UL>
          <li>Your private notes are readable only by you. They are stored apart from anything shareable and are never sent to the AI assistant.</li>
          <li>Your streak, statistics, Bible coverage, milestones, highlights, bookmarks, and personal prayer list are visible only to you unless you choose to share something. (In a group with open accountability, members see each day’s minutes and chapter count; see below.)</li>
          <li>A session is seen by others only if you share it, and then only by the friends or groups you pick. Its title, takeaway, and passages are never shown to anyone you did not pick.</li>
          <li>Groups see progress as a whole — how many members showed up — never a ranking of members or how much any one person contributed. This is how every group works unless its owner turns on open accountability.</li>
          <li>
            <span className="font-medium">Open accountability.</span> A group’s owner, and only the owner, can turn this on for accountability partners or a group that has agreed to it. While it is on, every member of that group can see, for every member and for each day from the day it was turned on (or the day you joined, if later): whether you read, the total minutes, and the number of chapters — whether or not you shared the session. Members never see your notes, your session titles or takeaways, or passages you did not share, and nothing from before that day. You are told before you join such a group, every member is notified when it is turned on or off, and the group page says so for as long as it is on. If you leave the group, or the owner turns it off, what was shown is deleted. Members may also get a notification with the same facts when you read, and one in the evening about who has and has not; the passage is named only if you shared that reading with the group.
          </li>
          <li>Assistant conversations are private to you.</li>
          <li>There is no public feed and no public follower count. Your name, username, photo, and bio can be seen by other signed-in people so that friends can find you.</li>
        </UL>

        <H>The AI assistant and third parties</H>
        <P>
          When you use the assistant, or the author’s helper in the devotional editor, the text you type and any passage references you ask about are sent to a third-party AI model provider through a service called OpenRouter so that an answer can be written. Your name, email address, and username are not sent with them. Please do not type personal details about yourself or others that you would not want a third party to process.
        </P>
        <UL>
          <li>Your private notes are never used as context for the assistant.</li>
          <li>Your recent reading (a list of chapters, nothing else) is included only if you turn on “personalize with my reading history” in Settings. It is off unless you turn it on.</li>
          <li>Devotionals submitted to the public library are sent to an AI reviewer in the same way, as part of the review described in the Community Guidelines.</li>
        </UL>

        <H>Who else handles your data</H>
        <UL>
          <li>
            <span className="font-medium">Google Firebase</span> hosts the app, stores your data, handles sign-in (including Sign in with Google if you use it), and delivers push notifications.
          </li>
          <li>
            <span className="font-medium">OpenRouter and the AI model provider it routes to</span> process assistant and review requests, as described above.
          </li>
          <li>
            <span className="font-medium">API.Bible</span> supplies the text of licensed translations, which is fetched through our server. When you read one, your device tells API.Bible that the passage was shown, with a random number for the device and one for the visit, as its terms require. Your name, email address, and account are not sent.
          </li>
        </UL>
        <P>We do not sell your data, and we do not give it to anyone else unless the law requires us to or it is needed to protect someone from serious harm.</P>

        <H>On your device</H>
        <P>
          The app keeps a copy of some data on your device so that it works offline: Bible text you have opened or downloaded, your settings, and recent data from your account. It does not use advertising or tracking cookies. Signing out, or clearing the site’s data in your browser, removes what is kept on that device.
        </P>

        <H>Export and deletion</H>
        <UL>
          <li>
            <span className="font-medium">Export.</span> In <A to="/settings">Settings</A> you can download a copy of your data as a file.
          </li>
          <li>
            <span className="font-medium">Delete.</span> In <A to="/settings">Settings</A> you can delete your account. This removes your account and what you logged and shared, usually within a minute; if something interrupts it, it is finished automatically. For devotionals you published to the public library you choose whether they are deleted or kept and credited to “a former member”.
          </li>
          <li>You can also delete individual sessions, posts, comments, prayer requests, notes, highlights, and assistant conversations at any time.</li>
        </UL>
        <P>When a friend request is declined, we remember that for 30 days so the same person cannot keep asking.</P>
        <P>Once deleted, data may remain in backups for up to 14 days before it is overwritten.</P>

        <H>Children</H>
        <P>
          {BRAND.name} is for people aged 13 and over. We do not knowingly collect data from anyone under 13, and we do not ask for a date of birth; we ask you to confirm that you are 13 or older. If you believe a child under 13 has an account, write to <Support /> and we will delete it.
        </P>

        <H>Changes</H>
        <P>If we change this policy in a way that matters, we will tell you in the app before the change takes effect.</P>

        <H>Contact</H>
        <P>
          {BRAND.operator} is responsible for your data in {BRAND.name}. Questions or requests about your data: <Support />.
        </P>
        <LegalNav current="privacy" />
      </Page>
    </>
  );
}

export function GuidelinesPage() {
  return (
    <>
      <PageHeader title="Community Guidelines" back />
      <Page>
        <DraftNote />
        <p className="text-[15px] leading-relaxed text-ink">
          {BRAND.name} exists so that believers can encourage one another to stay in the Word. These guidelines describe how we ask everyone to treat one another here, and what the public library is reviewed against.
        </p>
        <Updated />

        <H>How we treat one another</H>
        <UL>
          <li>
            <span className="font-medium">Encourage; do not compare.</span> Nothing here is a competition. Celebrate that someone showed up, not how much they did. Do not shame anyone for a missed day. In a group with open accountability you can see one another’s daily reading: use it to encourage and to ask how someone is doing, never to keep score, and turn it on only when the whole group has agreed.
          </li>
          <li>
            <span className="font-medium">Keep confidences.</span> What is shared in a group, and especially a prayer request, stays in that group unless the person who shared it says otherwise.
          </li>
          <li>
            <span className="font-medium">Be honest and kind.</span> Disagree gently. No harassment, insults, threats, or hateful or sexual content.
          </li>
          <li>
            <span className="font-medium">No selling or campaigning.</span> No spam, advertising, fundraising or solicitation, political campaigning, or links that promote yourself or a product.
          </li>
          <li>
            <span className="font-medium">Respect privacy.</span> Do not post other people’s private information, and do not share someone else’s struggle without their permission.
          </li>
          <li>
            <span className="font-medium">Handle Scripture with care.</span> Quote it accurately and in context. Do not use a verse to say the opposite of what its passage says.
          </li>
          <li>
            <span className="font-medium">Be yourself.</span> Do not pretend to be someone else. You must be 13 or older to have an account.
          </li>
        </UL>

        <H>What the public library is reviewed against</H>
        <P>
          Anyone can write a devotional or reading plan for themselves, their group, or their church. Anything submitted to the public library, where everyone can find it, is reviewed against the basics of historic, Bible-centred Christian belief:
        </P>
        <UL>
          <li>The Trinity: one God in three persons, Father, Son, and Holy Spirit.</li>
          <li>The full deity and full humanity of Jesus Christ.</li>
          <li>His virgin birth and his bodily resurrection.</li>
          <li>Salvation by grace through faith in Christ alone — not by works, sacraments, church membership, or anything added.</li>
          <li>The 66 books of the Bible as Scripture. No other writing is treated as Scripture, and no new revelation is put on a level with it.</li>
        </UL>
        <P>Public content is held back if it denies any of these, or if it:</P>
        <UL>
          <li>teaches a prosperity gospel — promising wealth, health, or success in return for faith or giving;</li>
          <li>misquotes Scripture, or uses a verse to teach the opposite of what its passage says;</li>
          <li>contains spam, abuse, harassment, sexual content, solicitation or fundraising, political campaigning, or self-promotion links.</li>
        </UL>

        <H>Left to conscience</H>
        <P>Faithful, Bible-believing Christians differ on some matters, and the library does not take a side on them. Content is not held back for its view on:</P>
        <UL>
          <li>baptism (how and when);</li>
          <li>the end times;</li>
          <li>spiritual gifts;</li>
          <li>church government;</li>
          <li>Calvinism and Arminianism;</li>
          <li>worship style;</li>
          <li>which Bible translation is preferred.</li>
        </UL>
        <P>On these, write with charity toward those who see it differently.</P>

        <H>How review works</H>
        <UL>
          <li>
            <span className="font-medium">Automatic checks first.</span> Every Bible reference must be real, lengths must be within limits, and links, contact details, and profanity are screened. If something needs fixing, the author is told exactly where, straight away.
          </li>
          <li>
            <span className="font-medium">Then an AI reviewer.</span> It reads the devotional alongside the actual text of every passage it cites, judges it only against the list above, and must point to a specific excerpt for anything it flags. If it passes, it is published at once.
          </li>
          <li>
            <span className="font-medium">A person decides anything flagged.</span> If the AI reviewer flags something, or cannot complete its review for any reason, the devotional is held and an administrator reads it. They approve it, ask for changes, or decline it with a reason the author can see.
          </li>
          <li>Every revision of a public devotional goes through the same review. Authors whose submissions are declined repeatedly may have to wait before submitting again.</li>
          <li>Posts, comments, and prayer requests in your groups are not reviewed before they appear. They rely on these guidelines, on your leaders, and on reporting.</li>
        </UL>

        <H>Reporting</H>
        <UL>
          <li>Every post, comment, prayer request, profile, group, church, and public devotional has a Report option. Use it when something breaks these guidelines. The person you report is not told who reported them.</li>
          <li>Reports about group content go to that group’s leaders and to our administrators. Reports about church content go to the church’s admins and to our administrators. Reports about profiles and public content go to our administrators.</li>
          <li>
            A public devotional reported by {LIMITS.reportsToUnpublish} different people is taken out of the library automatically until an administrator has looked at it.
          </li>
          <li>You can also block anyone. Blocking hides each of you from the other everywhere in the app.</li>
        </UL>

        <H>What happens when guidelines are broken</H>
        <P>
          Group leaders and church admins can remove content and members within their own group or church. Administrators can remove content anywhere, unpublish a devotional, stop someone from publishing to the public library, or suspend an account. We try to act in proportion and to explain why.
        </P>

        <H>If someone is in danger</H>
        <P>
          {BRAND.name} is not an emergency service. If you or someone else may be in danger, contact your local emergency services or a crisis line straight away (in the United States, call or text 988), and reach out to a trusted person today.
        </P>

        <H>Contact</H>
        <P>
          Questions, or a concern that reporting has not resolved: <Support />.
        </P>
        <LegalNav current="guidelines" />
      </Page>
    </>
  );
}

export function AboutPage() {
  const build = import.meta.env.DEV ? 'development' : import.meta.env.MODE;
  return (
    <>
      <PageHeader title={`About ${BRAND.name}`} back />
      <Page>
        <p className="text-[15px] leading-relaxed text-ink">{BRAND.description}</p>

        <H>What it is for</H>
        <P>
          {BRAND.name} is a place to keep a record of your time with God — any time, not only reading done inside the app. Read here and it is timed for you, or log it by hand: a physical Bible, a devotional book, a sermon, time in prayer. Over time you can see your own steadiness, which parts of the Bible you have read, and what you took from them.
        </P>
        <P>It is built for a small circle rather than an audience. Share what you choose with friends, a small group, or your church; pray for one another; work through a reading plan together.</P>

        <H>Iron sharpens iron</H>
        <P>The idea behind the app comes from this proverb:</P>
        <Passage refId="PRO.27.17" className="mt-3" />
        <P>We grow best alongside other people. So the app is shaped around a few convictions:</P>
        <UL>
          <li>
            <span className="font-medium">Private first.</span> Everything you create starts out private. Your notes are never shared by accident.
          </li>
          <li>
            <span className="font-medium">Together, not against each other.</span> Nothing ranks one believer against another. A group sees how many showed up, never who did the most.
          </li>
          <li>
            <span className="font-medium">Accountability by agreement.</span> Partners and groups who want to keep one another accountable can turn on open accountability. Then, and only then, members see each other’s daily reading: whether they read, how long, and how many chapters. Everyone is told, and notes stay private.
          </li>
          <li>
            <span className="font-medium">Grace over guilt.</span> Streaks have grace days, and reminders invite rather than scold.
          </li>
          <li>
            <span className="font-medium">Scripture from Scripture.</span> The Bible text you see always comes straight from the published translation.
          </li>
          <li>
            <span className="font-medium">Free to read.</span> The Bible reader works without an account, and offline for translations you have downloaded.
          </li>
        </UL>

        <H>Who runs it</H>
        <P>
          {BRAND.name} is operated by {BRAND.operator} as a ministry. It is free, has no advertising, and does not sell your data. You can reach us at <Support />.
        </P>

        <H>Bible translations</H>
        <TranslationCredits />

        <H>More</H>
        <ul className="mt-2 divide-y divide-line rounded-2xl border border-line bg-surface">
          {[
            { to: '/terms', label: 'Terms of Use' },
            { to: '/privacy', label: 'Privacy Policy' },
            { to: '/guidelines', label: 'Community Guidelines' },
          ].map((l) => (
            <li key={l.to}>
              <Link to={l.to} className="flex min-h-11 items-center justify-between px-4 py-2.5 text-[15px] font-medium text-ink hover:text-accent">
                {l.label}
                <span aria-hidden className="text-muted">
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>

        <p className="mt-6 text-xs text-muted">
          {BRAND.name} · Bible text version {__BIBLE_VERSION__} · {build} build
        </p>
      </Page>
    </>
  );
}
