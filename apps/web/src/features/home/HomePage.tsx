import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { BRAND, SESSION_TYPE_LABEL, diffDays, formatDuration, formatRange, formatRanges, parseRangeId, verseOfDay, type Enrollment, type Session, type VerseRange } from '@app/shared';
import { Button, Card, EmptyState, PageSpinner, SectionTitle, cx } from '@/components/ui';
import { Icon, ICONS, Logo, Page } from '@/components/Layout';
import { Passage } from '@/components/Passage';
import { db } from '@/lib/firebase';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { InstallGuide } from '@/features/pwa/InstallGuide';
import { useMyStats } from '@/features/progress/useProgress';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { Feed } from '@/features/social/Feed';
import { openShare } from '@/features/social/shareStore';
import { useUnreadCount } from '@/features/notifications/useUnread';
import { lastPosition } from '@/features/reader/ReaderPage';
import { book } from '@app/shared';

function Landing() {
  return (
    <div className="mx-auto flex min-h-[80dvh] max-w-xl flex-col justify-center px-6 py-10">
      <div className="flex items-center gap-3">
        <Logo size={48} />
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{BRAND.name}</h1>
      </div>
      <p className="mt-5 font-serif text-2xl leading-snug text-ink">
        “{BRAND.tagline}.” <span className="text-base text-muted">{BRAND.taglineRef}</span>
      </p>
      <p className="mt-4 text-[17px] leading-relaxed text-muted">{BRAND.description}</p>
      <ul className="mt-6 space-y-3 text-[15px] text-ink">
        {[
          ['📖', 'Log any time in the Word: a paper Bible, a sermon, a devotional, or reading right here.'],
          ['🌿', 'See your own progress privately: streaks with grace days, and a map of what you have read.'],
          ['🤝', 'Walk with a small group. The group grows together; nobody is ranked.'],
          ['🙏', 'Share prayer requests and know when someone has prayed.'],
        ].map(([e, t]) => (
          <li key={t} className="flex gap-3">
            <span aria-hidden>{e}</span>
            <span>{t}</span>
          </li>
        ))}
      </ul>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link to="/signin" className="inline-flex h-12 items-center rounded-full bg-accent px-6 font-medium text-accent-ink hover:opacity-90">
          Get started
        </Link>
        <Link to="/read" className="inline-flex h-12 items-center rounded-full border border-line bg-surface px-6 font-medium text-ink hover:bg-raised">
          Just read the Bible
        </Link>
      </div>
      <p className="mt-8 text-xs text-muted">
        Free, with no ads. <Link to="/about" className="underline">About</Link> · <Link to="/privacy" className="underline">Privacy</Link> · <Link to="/terms" className="underline">Terms</Link>
      </p>
    </div>
  );
}

function TodayCard() {
  const { stats, streak, activeToday, loading } = useMyStats();
  const pos = lastPosition();
  if (loading) return <Card className="h-28 animate-pulse" aria-hidden />;
  const fresh = stats.totalSessions === 0;
  return (
    <Card>
      <div className="flex items-center gap-4">
        <div className={cx('flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl', activeToday ? 'bg-accent text-accent-ink' : 'bg-accent-soft text-accent')} aria-hidden>
          <span className="text-2xl font-semibold leading-none">{streak.current}</span>
          <span className="text-[10px] uppercase tracking-wide">{streak.current === 1 ? 'day' : 'days'}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">
            {fresh ? 'Welcome. Ready when you are.' : activeToday ? 'You have been in the Word today.' : streak.current > 0 ? `${streak.current}-day streak. Today is still open.` : 'A good day to begin again.'}
          </p>
          <p className="text-sm text-muted">
            {fresh
              ? 'Log your first reading, or open the Bible below.'
              : streak.graceBanked > 0
                ? `${streak.graceBanked} grace ${streak.graceBanked === 1 ? 'day' : 'days'} saved for a day you miss.`
                : 'Seven days in a row earns a grace day.'}
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => openQuickLog()}>Log time</Button>
        <Link to={`/read/${pos.book}/${pos.chapter}`} className="inline-flex h-10 items-center rounded-full border border-line bg-raised px-4 text-[15px] font-medium text-ink hover:bg-accent-soft">
          Continue {book(pos.book).short} {pos.chapter}
        </Link>
      </div>
    </Card>
  );
}

function PlansToday() {
  const user = useSession((s) => s.user);
  const { today } = useMyStats();
  const enrollments = useQuery<Enrollment>(user ? query(collection(db, 'users', user.uid, 'enrollments'), where('finishedAt', '==', null)) : null, `enr:${user?.uid}`);
  const due = (enrollments ?? []).map((e) => ({ e, day: diffDays(e.startDate, today) + 1 })).filter(({ e, day }) => day >= 1 && day <= e.dayCount);
  if (!due.length) return null;
  return (
    <section>
      <SectionTitle action={<Link to="/plans" className="text-sm font-medium text-accent">All plans</Link>}>Today’s plan</SectionTitle>
      <div className="space-y-2">
        {due.map(({ e, day }) => {
          const done = e.completedDays.includes(day);
          return (
            <Link key={e.id} to={`/plans/run/${e.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 hover:bg-raised">
              <span aria-hidden className="text-2xl">{e.planEmoji || '📖'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{e.planTitle}</span>
                <span className="block text-sm text-muted">Day {day} of {e.dayCount}{done ? ' · done' : ''}</span>
              </span>
              <span className={cx('rounded-full px-3 py-1 text-sm font-medium', done ? 'bg-raised text-good' : 'bg-accent text-accent-ink')}>{done ? '✓' : 'Open'}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function VerseOfDay({ open }: { open: boolean }) {
  const { today } = useMyStats();
  const ref = verseOfDay(today);
  const r = parseRangeId(ref);
  if (!r) return null;
  return (
    <section id="votd">
      <SectionTitle
        action={
          <button type="button" className="text-sm font-medium text-accent" onClick={() => openShare({ kind: 'note', text: '', ref })}>
            Share
          </button>
        }
      >
        Verse of the day
      </SectionTitle>
      <Card className={cx(open && 'ring-2 ring-accent')}>
        <Passage refId={ref} />
        <span className="sr-only">{formatRange(r)}</span>
      </Card>
    </section>
  );
}

/**
 * Someone with no friends or groups yet has nobody's posts to see, so home shows their own latest entries
 * instead (§7.3). These are private; the list is only ever shown to its owner.
 */
function MyActivity({ uid }: { uid: string }) {
  const sessions = useQuery<Session>(query(collection(db, 'sessions'), where('uid', '==', uid), orderBy('localDate', 'desc'), orderBy('createdAt', 'desc'), limit(5)), `home-activity:${uid}`);
  if (!sessions) return <Card className="h-20 animate-pulse" aria-hidden />;
  if (!sessions.length)
    return (
      <Card className="text-sm text-muted">
        Nothing logged yet. Your readings, sermons, and times of prayer will be listed here as you log them.{' '}
        <button type="button" className="font-medium text-accent hover:underline" onClick={() => openQuickLog()}>
          Log your first entry
        </button>
      </Card>
    );
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <ul aria-label="Your recent entries" className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
      {sessions.map((s) => {
        const passages = describePassages(s.passages);
        return (
          <li key={s.id} className="flex items-baseline gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{s.title || SESSION_TYPE_LABEL[s.type]}</span>
              <span className="block truncate text-sm text-muted">{[passages, day(s.localDate), s.groupIds.length || s.friends ? 'Shared' : 'Private'].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="shrink-0 text-sm text-muted">{s.durationSec ? formatDuration(s.durationSec) : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function HomePage() {
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const idx = useSession((s) => s.memberIndex);
  const unread = useUnreadCount();
  const [params] = useSearchParams();
  if (user === undefined || (user && profile === undefined)) return <PageSpinner />;
  if (!user) return <Landing />;
  if (!profile) return <Navigate to="/welcome" replace />;
  const alone = idx.groupIds.length === 0 && idx.friendCount === 0;

  return (
    <>
      <header className="safe-top sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur md:hidden">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4">
          <Logo />
          <span className="flex-1 text-lg font-semibold tracking-tight text-ink">{BRAND.name}</span>
          <Link to="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative flex h-10 w-10 items-center justify-center rounded-full text-ink hover:bg-raised">
            <Icon d={ICONS.bell} />
            {unread > 0 && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-accent" />}
          </Link>
        </div>
      </header>
      <Page className="space-y-6">
        <h1 className="hidden text-2xl font-semibold text-ink md:block">Hello, {profile.displayName.split(' ')[0]}</h1>
        <TodayCard />
        <InstallGuide compact />
        <PlansToday />
        <VerseOfDay open={params.get('votd') === '1'} />
        <nav aria-label="Shortcuts" className="grid grid-cols-4 gap-2 text-center text-xs text-ink">
          {[
            ['/prayer', '🙏', 'Prayer'],
            ['/plans', '🗓️', 'Plans'],
            ['/assistant', '💬', 'Ask'],
            ['/library', '🔖', 'Library'],
          ].map(([to, e, label]) => (
            <Link key={to} to={to!} className="rounded-2xl border border-line bg-surface py-3 hover:bg-raised">
              <span aria-hidden className="block text-2xl">{e}</span>
              {label}
            </Link>
          ))}
        </nav>
        {alone ? (
          <section>
            <SectionTitle action={<Link to="/history" className="text-sm font-medium text-accent">History</Link>}>Your activity</SectionTitle>
            <div className="space-y-3">
              <MyActivity uid={user.uid} />
              {/* Anything of their own that is still shared (for example after leaving a group) shows as well. */}
              <Feed path={`users/${user.uid}/feed`} empty={null} />
            </div>
            <EmptyState emoji="🤝" title="Better together" action={<Link to="/groups" className="inline-flex h-10 items-center rounded-full bg-accent px-4 font-medium text-accent-ink">Find or start a group</Link>}>
              Join a small group or add a friend, and what they choose to share will show up here. <Link to="/friends" className="font-medium text-accent">Add a friend</Link>
            </EmptyState>
          </section>
        ) : (
          <section>
            <SectionTitle
              action={
                <button type="button" className="text-sm font-medium text-accent" onClick={() => openShare({ kind: 'text', text: '' })}>
                  Share something
                </button>
              }
            >
              From your people
            </SectionTitle>
            <Feed path={`users/${user.uid}/feed`} empty={<EmptyState emoji="🌱" title="Quiet so far">When you or the people you walk with share a reading or an encouragement, it appears here.</EmptyState>} />
          </section>
        )}
      </Page>
    </>
  );
}

export const describePassages = (ids: string[]) => formatRanges(ids.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null), { short: true });
