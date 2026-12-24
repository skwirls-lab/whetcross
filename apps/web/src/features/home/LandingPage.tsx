import { Link } from 'react-router-dom';
import { BRAND } from '@app/shared';
import { Logo } from '@/components/Layout';

const primary = 'inline-flex h-12 items-center justify-center rounded-full bg-accent px-7 font-medium text-accent-ink hover:opacity-90';
const secondary = 'inline-flex h-12 items-center justify-center rounded-full border border-line bg-surface px-7 font-medium text-ink hover:bg-raised';

const FEATURES: [string, string, string][] = [
  ['🤝', 'Accountability partners', 'Pair up with a friend, or a few. Turn on open accountability and each of you can see whether the others read today, and for how long.'],
  ['🌱', 'Small groups that grow together', 'Invite up to 50 people with a link. The group earns progress when more of you show up, and celebrates milestones together.'],
  ['⏱️', 'Log any time in the Word', 'A paper Bible, a sermon, a devotional, or reading right here. Quick log in a few taps, run a stopwatch, or let the reader time you.'],
  ['🌿', 'See your own progress', 'Streaks with grace days, a calendar of active days, and a map of every chapter you have read.'],
  ['🙏', 'Pray for one another', 'Share a request with a group, your church, or friends. Tap “I prayed”, keep a personal list, and mark prayers answered.'],
  ['🗺️', 'Plans and devotionals', 'Built-in reading plans, plans you write yourself, and plans a whole group walks through day by day.'],
  ['📖', 'A full Bible reader', 'Read in the BSB, KJV, NIV, NKJV, NLT and more, with highlights, notes, bookmarks, search and side-by-side compare.'],
  ['💬', 'Ask about what you read', 'Stuck on a passage? Ask a question and get a clear answer with the verses to read next.'],
];

const DIFFERENT: [string, string][] = [
  ['Built for accountability', 'Most Bible apps are built for reading alone. This one is built for two or more people who have agreed to keep each other in the Word.'],
  ['Counts whatever Bible you read', 'The reading you did in your worn paper Bible this morning counts just the same as reading in the app.'],
  ['You choose how open to be', 'Keep your reading to yourself, share what you like, or join an open accountability group where everyone sees everyone’s daily reading.'],
  ['Encouragement, not competition', 'There are no rankings. A group grows when more of its people show up, so everyone pulls for everyone.'],
  ['Grace built in', 'Everyone starts with a grace day, and seven days in a row earns another. Miss a day and your streak carries on.'],
  ['Free, with no ads', 'Every account gets everything.'],
];

const STEPS: [string, string][] = [
  ['Invite your people', 'Start a group for you and a partner, or your whole small group, and send the link.'],
  ['Read and log it', 'Open any Bible. Logging takes about five seconds.'],
  ['Keep each other going', 'See who has read today, encourage one another, and pray together.'],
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
          <a href="#accountability" className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:block">Accountability</a>
          <a href="#features" className="hidden rounded-full px-3 py-2 text-muted hover:text-ink sm:block">Features</a>
          <Link to="/signin" className="rounded-full border border-line bg-surface px-4 py-2 font-medium text-ink hover:bg-raised">Sign in</Link>
        </nav>
      </header>

      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-8 md:grid-cols-[1.1fr_0.9fr] md:pt-14">
        <div>
          <p className="font-serif text-lg text-muted">
            “{BRAND.tagline}.” <span className="text-sm">{BRAND.taglineRef}</span>
          </p>
          <h1 className="mt-3 text-4xl font-semibold leading-[1.1] tracking-tight text-ink sm:text-5xl">Keep each other in the Word.</h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted">
            {BRAND.name} is Bible reading accountability for partners and small groups. Log your time in Scripture, see that your people have been in it too, and grow together.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/signin?new=1" className={primary}>Get started</Link>
            <Link to="/read" className={secondary}>Just read the Bible</Link>
          </div>
          <p className="mt-4 text-sm text-muted">Free, with no ads. Works on any phone or computer, and installs like an app.</p>
        </div>
        <div className="relative mx-auto w-full max-w-sm md:max-w-none">
          <div aria-hidden className="absolute inset-x-6 inset-y-10 rounded-full bg-accent-soft blur-3xl" />
          <div className="relative flex items-start justify-center gap-4">
            <Phone src="/marketing/accountability.webp" alt="A group with open accountability: each member, and whether they have read today" className="w-[58%]" />
            <Phone src="/marketing/home.webp" alt={`The ${BRAND.name} home screen: today's streak, plan and verse of the day`} className="mt-12 w-[42%]" />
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

      {/* Accountability */}
      <section id="accountability" className="mx-auto max-w-6xl scroll-mt-6 px-5 py-16">
        <Heading kicker="Accountability">Made for people who have agreed to keep each other reading</Heading>
        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border-2 border-accent bg-surface p-6">
            <h3 className="text-lg font-semibold text-ink">Accountability partners</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">
              Start a group for the two of you, or a handful of friends, and switch on <strong className="text-ink">open accountability</strong>. From then on each of you can see, every day, whether the others have read, for how long, and how many chapters. It works both ways, for everyone in the group.
            </p>
            <ul className="mt-4 space-y-2 text-[15px] text-ink">
              {['See who has been in the Word today the moment you open the app', 'Hear when your partner reads, and who might need a word in the evening', 'Send a quick encouragement in two taps', 'Everyone is told before they join, and can always see that it is on'].map((t) => (
                <li key={t} className="flex gap-2">
                  <span aria-hidden className="text-accent">✓</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-6">
            <h3 className="text-lg font-semibold text-ink">Small group growth</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">
              Bring your Sunday school class, life group or Bible study. The group levels up when more of its people show up, so the goal is everyone reading, not anyone reading the most.
            </p>
            <ul className="mt-4 space-y-2 text-[15px] text-ink">
              {['Shared progress, levels and milestones for the whole group', 'Reading plans the group walks through together', 'Ask the group a question about any passage, and talk it through', 'Plan meetups, see who is coming, and get a reminder', 'Prayer requests and encouragement in one place'].map((t) => (
                <li key={t} className="flex gap-2">
                  <span aria-hidden className="text-accent">✓</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-6 border-t border-line px-5 py-16">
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
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">Accountability that feels like friendship</h2>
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

      {/* Free */}
      <section id="free" className="mx-auto max-w-4xl scroll-mt-6 px-5 py-16">
        <Heading kicker="Free">Free, with no ads, for everyone</Heading>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">Every account gets all of it.</p>
        <ul className="mx-auto mt-8 grid max-w-2xl gap-2 text-[15px] text-ink sm:grid-cols-2">
          {['Accountability groups and partners', 'Logging, streaks, and your Bible map', 'The whole Bible reader', 'Churches, friends, and prayer', 'Reading plans and devotionals', 'No ads'].map((t) => (
            <li key={t} className="flex gap-2">
              <span aria-hidden className="text-accent">✓</span>
              <span>{t}</span>
            </li>
          ))}
        </ul>
        <div className="mt-8 text-center">
          <Link to="/signin" className={primary}>Open the app</Link>
        </div>
      </section>

      {/* Closing call */}
      <section className="px-5 pb-16">
        <div className="mx-auto max-w-4xl rounded-3xl bg-accent px-6 py-12 text-center text-accent-ink">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Start today, and bring someone with you</h2>
          <p className="mx-auto mt-3 max-w-lg opacity-90">Create an account in under a minute, start a group, and send your accountability partner the link.</p>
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
