import { Link } from 'react-router-dom';
import { AI, BRAND } from '@app/shared';
import { Logo } from '@/components/Layout';

const primary = 'inline-flex h-12 items-center justify-center rounded-full bg-accent px-7 font-medium text-accent-ink hover:opacity-90';
const secondary = 'inline-flex h-12 items-center justify-center rounded-full border border-line bg-surface px-7 font-medium text-ink hover:bg-raised';

const FEATURES: [string, string, string][] = [
  ['⏱️', 'Log any time in the Word', 'A paper Bible, a sermon, a devotional, or reading right here. Quick log in a few taps, run a stopwatch, or let the reader time you.'],
  ['🌿', 'See your own progress', 'Streaks with grace days, a calendar of active days, and a map of every chapter you have read. Yours alone unless you share it.'],
  ['🤝', 'Grow with a small group', 'Invite up to 50 people with a link. The group earns progress together and celebrates milestones together.'],
  ['🙏', 'Pray for one another', 'Share a request with a group, your church, or friends. Tap “I prayed”, keep a personal list, and mark prayers answered.'],
  ['🗺️', 'Plans and devotionals', 'Built-in reading plans, plans you write yourself, and plans a whole group walks through day by day.'],
  ['📖', 'A full Bible reader', 'KJV, ASV, WEB and BSB with highlights, notes, bookmarks, search and side-by-side compare. Works offline.'],
  ['⛪', 'Churches', 'Link your groups under your church, post announcements, and see how the whole body is doing, in counts only.'],
  ['💬', 'A Bible assistant that cites', 'Ask a question and get an answer with references. Every passage shown comes from the Bible text itself, never from the model.'],
];

const DIFFERENT: [string, string][] = [
  ['Counts whatever Bible you read', 'Most apps only count what you read inside the app. Here the reading you did in your worn paper Bible this morning counts just the same.'],
  ['Private first', 'Nobody sees what you read, or whether you read, unless you choose to share it. Groups see how many people read today, never who.'],
  ['No leaderboards', 'Nobody is ranked. There are no personal points or levels to chase, only a group growing together.'],
  ['Grace, not guilt', 'Every seven days in a row earns a grace day. Miss a day and your streak carries on.'],
  ['Scripture is never invented', 'The assistant may only point to references. The words of Scripture on your screen always come from the published text.'],
  ['Free, with no ads', 'Your reading is never sold and nothing is advertised to you.'],
];

const STEPS: [string, string][] = [
  ['Read', 'Open your Bible, any Bible, or read in the app.'],
  ['Log it', 'Tap the plus button. It takes about five seconds.'],
  ['Share if you like', 'Keep it private, or encourage your group with it.'],
];

function Phone({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-[2rem] border-[6px] border-ink/85 bg-paper shadow-xl ${className ?? ''}`}>
      <img src={src} alt={alt} width={390} height={780} loading="lazy" decoding="async" className="block h-auto w-full" />
    </div>
  );
}

function Heading({ kicker, children }: { kicker: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">{kicker}</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{children}</h2>
    </div>
  );
}

/** The public front page: what the app is for, what makes it different, and the way in. */
export default function LandingPage() {
  return (
    <div className="min-h-dvh overflow-x-hidden bg-paper">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <div className="flex items-center gap-2">
          <Logo size={32} />
          <span className="text-lg font-semibold tracking-tight text-ink">{BRAND.name}</span>
        </div>
        <nav aria-label="Site" className="flex items-center gap-1 text-sm">
          <a href="#features" className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:block">Features</a>
          <a href="#pricing" className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:block">Pricing</a>
          <Link to="/signin" className="rounded-full border border-line bg-surface px-4 py-2 font-medium text-ink hover:bg-raised">Sign in</Link>
        </nav>
      </header>

      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-8 md:grid-cols-[1.1fr_0.9fr] md:pt-14">
        <div>
          <p className="font-serif text-lg text-muted">
            “{BRAND.tagline}.” <span className="text-sm">{BRAND.taglineRef}</span>
          </p>
          <h1 className="mt-3 text-4xl font-semibold leading-[1.1] tracking-tight text-ink sm:text-5xl">Stay in the Word. Together.</h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">
            {BRAND.name} is a reading log for your time in Scripture and a quiet way to keep one another going. {BRAND.description}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/signin" className={primary}>Get started</Link>
            <Link to="/read" className={secondary}>Just read the Bible</Link>
          </div>
          <p className="mt-4 text-sm text-muted">Free, with no ads. Works on any phone or computer, and installs like an app.</p>
        </div>
        <div className="relative mx-auto w-full max-w-sm md:max-w-none">
          <div aria-hidden className="absolute inset-x-6 inset-y-10 rounded-full bg-accent-soft blur-3xl" />
          <div className="relative flex items-start justify-center gap-4">
            <Phone src="/marketing/home.webp" alt={`The ${BRAND.name} home screen: today's streak, plan and verse of the day`} className="w-[58%]" />
            <Phone src="/marketing/me.webp" alt="A personal progress screen with a streak and a calendar of active days" className="mt-12 w-[42%]" />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-line bg-surface">
        <ol className="mx-auto grid max-w-6xl gap-6 px-5 py-10 sm:grid-cols-3">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="flex gap-4">
              <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent">{i + 1}</span>
              <div>
                <p className="font-semibold text-ink">{title}</p>
                <p className="text-[15px] text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-6 px-5 py-16">
        <Heading kicker="What it does">Everything for the habit, and the people you keep it with</Heading>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(([emoji, title, text]) => (
            <li key={title} className="rounded-2xl border border-line bg-surface p-5">
              <span aria-hidden className="text-2xl">{emoji}</span>
              <h3 className="mt-3 font-semibold text-ink">{title}</h3>
              <p className="mt-1 text-[15px] leading-relaxed text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* What is different */}
      <section className="bg-accent-soft">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-[0.8fr_1.2fr]">
          <div className="mx-auto w-full max-w-[260px]">
            <Phone src="/marketing/group.webp" alt="A group screen showing shared progress and encouragements" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">Why it is different</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Accountability without the scoreboard</h2>
            <dl className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2">
              {DIFFERENT.map(([title, text]) => (
                <div key={title}>
                  <dt className="font-semibold text-ink">{title}</dt>
                  <dd className="mt-1 text-[15px] leading-relaxed text-muted">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-4xl scroll-mt-6 px-5 py-16">
        <Heading kicker="Pricing">Free for everyone</Heading>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">Everything you need is free and stays free. A small supporter plan is coming later for people who want to help cover the costs.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border-2 border-accent bg-surface p-6">
            <p className="text-sm font-semibold uppercase tracking-wide text-accent">Free</p>
            <p className="mt-1 text-3xl font-semibold text-ink">$0</p>
            <ul className="mt-5 space-y-2 text-[15px] text-ink">
              {['The whole Bible reader, in four translations', 'Logging, streaks, and your Bible map', 'Groups, churches, friends, and prayer', 'Reading plans and devotionals', `${AI.dailyLimit.free} Bible assistant questions a day`, 'No ads'].map((t) => (
                <li key={t} className="flex gap-2">
                  <span aria-hidden className="text-accent">✓</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <Link to="/signin" className={`${primary} mt-6 w-full`}>Open the app</Link>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-6">
            <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
              Supporter <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] normal-case tracking-normal text-accent">Coming soon</span>
            </p>
            <p className="mt-1 text-3xl font-semibold text-ink">A few dollars a month</p>
            <ul className="mt-5 space-y-2 text-[15px] text-ink">
              {['Everything in Free', `${AI.dailyLimit.supporter} Bible assistant questions a day`, 'Helps keep the app free for others'].map((t) => (
                <li key={t} className="flex gap-2">
                  <span aria-hidden className="text-accent">✓</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-sm text-muted">Not available yet. Nothing in the app asks for payment today.</p>
          </div>
        </div>
      </section>

      {/* Closing call */}
      <section className="px-5 pb-16">
        <div className="mx-auto max-w-4xl rounded-3xl bg-accent px-6 py-12 text-center text-accent-ink">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Start today, and bring someone with you</h2>
          <p className="mx-auto mt-3 max-w-lg opacity-90">Create an account in under a minute, log your first reading, and send your group the invite link.</p>
          <Link to="/signin" className="mt-7 inline-flex h-12 items-center justify-center rounded-full bg-surface px-7 font-medium text-ink hover:opacity-90">Sign in or create an account</Link>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted">
          <p>© {new Date().getFullYear()} {BRAND.operator}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            <Link to="/about" className="underline">About</Link>
            <Link to="/privacy" className="underline">Privacy</Link>
            <Link to="/terms" className="underline">Terms</Link>
            <Link to="/guidelines" className="underline">Community guidelines</Link>
          </p>
        </div>
      </footer>
    </div>
  );
}
