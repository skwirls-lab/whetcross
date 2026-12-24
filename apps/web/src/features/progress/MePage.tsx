import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ALL_CHAPTER_IDS, BOOKS, SESSION_TYPES, SESSION_TYPE_LABEL, addDays, diffDays, formatDuration, type BookInfo, type UserCoverage } from '@app/shared';
import { Avatar, Button, Card, Chip, PageSpinner, SectionTitle, Sheet, cx } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { useSession } from '@/lib/session';
import { nameList, useOpenGroups } from '@/features/groups/Accountability';
import { openShare } from '@/features/social/shareStore';
import { BarList, HeatMap, HourChart, StatTile } from './charts';
import { useMyCoverage, useMyDays, useMyMilestones, useMyStats } from './useProgress';
import { openFeedback } from '@/features/feedback/feedbackStore';

type Scope = 'all' | 'year' | 'current';

/** A stored calendar date (YYYY-MM-DD) in words. */
const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

/** Which chapters count as read under a filter. `lastRead` holds the most recent date for each chapter. */
function readSet(cov: UserCoverage, scope: Scope, today: string): Set<string> {
  const ids = Object.keys(cov.chapters);
  if (scope === 'all') return new Set(ids);
  if (scope === 'year') return new Set(ids.filter((c) => (cov.lastRead[c] ?? '') >= `${today.slice(0, 4)}-01-01`));
  // Current read-through: chapters read since the last time the whole Bible was completed.
  const since = cov.bibleCompletions.at(-1) ?? '';
  return new Set(ids.filter((c) => (cov.lastRead[c] ?? '') > since));
}

function BookRow({ b, read, counts, onOpen }: { b: BookInfo; read: Set<string>; counts: Record<string, number>; onOpen: () => void }) {
  const done = Array.from({ length: b.chapters }, (_, i) => read.has(`${b.id}.${i + 1}`)).filter(Boolean).length;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left hover:bg-raised" aria-label={`${b.name}: ${done} of ${b.chapters} chapters read`}>
        <span className="w-24 shrink-0 truncate text-sm text-ink">{b.name}</span>
        <span className="flex flex-1 flex-wrap gap-[2px]" aria-hidden>
          {Array.from({ length: b.chapters }, (_, i) => {
            const id = `${b.id}.${i + 1}`;
            const n = read.has(id) ? (counts[id] ?? 1) : 0;
            return <span key={id} className={cx('h-2.5 w-2.5 rounded-[2px]', n === 0 ? 'bg-raised' : n === 1 ? 'bg-accent/60' : 'bg-accent')} />;
          })}
        </span>
        <span className={cx('w-12 shrink-0 text-right text-xs tabular-nums', done === b.chapters ? 'font-semibold text-good' : 'text-muted')}>{done === b.chapters ? '✓' : `${done}/${b.chapters}`}</span>
      </button>
    </li>
  );
}

export default function MePage() {
  const profile = useSession((s) => s.profile)!;
  const idx = useSession((s) => s.memberIndex);
  const openGroups = useOpenGroups();
  const admin = useSession((s) => s.admin);
  const { stats, streak, today, loading } = useMyStats();
  const coverage = useMyCoverage();
  const milestones = useMyMilestones();
  const weeks = 26;
  const days = useMyDays(addDays(today, -weeks * 7));
  const [scope, setScope] = useState<Scope>('all');
  const [openBook, setOpenBook] = useState<BookInfo | null>(null);
  const [testament, setTestament] = useState<'OT' | 'NT'>('NT');

  const secondsByDay = useMemo(() => Object.fromEntries((days ?? []).map((d) => [d.date, d.seconds])), [days]);
  const read = useMemo(() => (coverage ? readSet(coverage, scope, today) : new Set<string>()), [coverage, scope, today]);
  if (loading || !coverage) return <PageSpinner />;

  const first = stats.activeDays[0];
  const weeksActive = first ? Math.max(1, Math.ceil((diffDays(first, today) + 1) / 7)) : 1;
  const pct = Math.round((read.size / ALL_CHAPTER_IDS.length) * 1000) / 10;
  const byType = SESSION_TYPES.map((t) => ({ label: SESSION_TYPE_LABEL[t], value: stats.secondsByType[t] ?? 0 })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const byBook = BOOKS.map((b) => ({ label: b.name, value: Array.from({ length: b.chapters }, (_, i) => coverage.chapters[`${b.id}.${i + 1}`] ?? 0).reduce((a, c) => a + c, 0) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
  const finishedBooks = BOOKS.filter((b) => coverage.booksCompleted[b.id]).sort((a, b) => (coverage.booksCompleted[b.id]! < coverage.booksCompleted[a.id]! ? -1 : 1));
  const testamentCount = (t: 'OT' | 'NT') => BOOKS.filter((b) => b.testament === t).reduce((n, b) => n + Array.from({ length: b.chapters }, (_, i) => read.has(`${b.id}.${i + 1}`)).filter(Boolean).length, 0);
  const testamentTotal = (t: 'OT' | 'NT') => BOOKS.filter((b) => b.testament === t).reduce((n, b) => n + b.chapters, 0);

  return (
    <>
      <PageHeader title="Me" actions={<Link to="/settings" className="rounded-full px-3 py-2 text-sm font-medium text-accent hover:bg-accent-soft">Settings</Link>} />
      <Page className="space-y-7">
        <div className="flex items-center gap-4">
          <Avatar name={profile.displayName} photo={profile.photoURL} size={56} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xl font-semibold text-ink">{profile.displayName}</p>
            <p className="text-sm text-muted">@{profile.username} · <Link to="/friends" className="text-accent hover:underline">{idx.friendCount} {idx.friendCount === 1 ? 'friend' : 'friends'}</Link></p>
          </div>
        </div>
        <p className="-mt-3 text-xs text-muted">
          🔒 Everything on this page is private to you{profile.showStatsToFriends ? ' and the friends you chose to show it to' : ''}.
          {openGroups.length > 0 && ` One exception: members of ${nameList(openGroups.map((g) => g.name))}, where open accountability is on, see your daily reading (whether you read, how long, and how many chapters).`}
        </p>

        <nav aria-label="More" className="flex flex-wrap gap-2">
          {[
            ['/history', 'History'],
            ['/plans', 'Plans'],
            ['/prayer', 'Prayer'],
            ['/library', 'Library'],
            ['/assistant', 'Ask'],
            ['/churches', 'Church'],
            ...(admin ? [['/admin', 'Admin']] : []),
          ].map(([to, label]) => (
            <Link key={to} to={to!} className="inline-flex h-9 items-center rounded-full border border-line bg-surface px-3 text-sm text-ink hover:bg-accent-soft">{label}</Link>
          ))}
          <button type="button" onClick={openFeedback} className="inline-flex h-9 items-center rounded-full border border-line bg-surface px-3 text-sm text-ink hover:bg-accent-soft">Send feedback</button>
        </nav>

        <section>
          <SectionTitle>Streak</SectionTitle>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile label="Current streak" value={String(streak.current)} sub={streak.current === 1 ? 'day' : 'days'} />
            <StatTile label="Longest" value={String(Math.max(streak.longest, stats.longestStreak))} sub="days" />
            <StatTile label="Active days" value={String(streak.totalActiveDays)} sub="in all" />
            <StatTile label="Grace days" value={String(streak.graceBanked)} sub="saved (2 at most)" />
          </div>
          <Card className="mt-2 min-w-0 overflow-hidden">
            <HeatMap today={today} weeks={weeks} secondsByDay={secondsByDay} activeDays={new Set(stats.activeDays)} graceDays={new Set(streak.graceDays)} />
          </Card>
          <p className="mt-2 text-xs text-muted">Every streak starts with a grace day, and every 7 days in a row earns another. If you miss a day, one is used and your streak carries on. You can also log a missed day within two days.</p>
        </section>

        <section>
          <SectionTitle>Bible map</SectionTitle>
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show">
            <Chip active={scope === 'all'} onClick={() => setScope('all')}>All time</Chip>
            <Chip active={scope === 'year'} onClick={() => setScope('year')}>This year</Chip>
            <Chip active={scope === 'current'} onClick={() => setScope('current')}>Current read-through</Chip>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <StatTile label="Chapters read" value={`${pct}%`} sub={`${read.size} of ${ALL_CHAPTER_IDS.length}`} />
            <StatTile label="Books finished" value={String(Object.keys(coverage.booksCompleted).length)} sub="of 66" />
            <StatTile label="Whole Bible" value={String(coverage.bibleCompletions.length)} sub={coverage.bibleCompletions.length === 1 ? 'time through' : 'times through'} />
          </div>
          <Card className="mt-2">
            <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label="Testament">
              {(['OT', 'NT'] as const).map((t) => (
                <Chip key={t} active={testament === t} onClick={() => setTestament(t)}>
                  {t === 'OT' ? 'Old' : 'New'} Testament · {testamentCount(t)}/{testamentTotal(t)}
                </Chip>
              ))}
            </div>
            <ul>
              {BOOKS.filter((b) => b.testament === testament).map((b) => (
                <BookRow key={b.id} b={b} read={read} counts={coverage.chapters} onOpen={() => setOpenBook(b)} />
              ))}
            </ul>
          </Card>
          {(coverage.bibleCompletions.length > 0 || finishedBooks.length > 0) && (
            <Card className="mt-2">
              <p className="text-sm font-medium text-ink">Finished</p>
              {coverage.bibleCompletions.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-sm text-ink" aria-label="Times through the whole Bible">
                  {coverage.bibleCompletions.map((d, i) => (
                    <li key={`${d}:${i}`}>
                      <span aria-hidden>🎉</span> The whole Bible{coverage.bibleCompletions.length > 1 ? `, time ${i + 1}` : ''} · <span className="text-muted">{longDate(d)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {finishedBooks.length > 0 && (
                <details className="mt-1" open={finishedBooks.length <= 5}>
                  <summary className="flex min-h-9 cursor-pointer items-center text-sm text-accent">
                    {finishedBooks.length} {finishedBooks.length === 1 ? 'book' : 'books'} finished
                  </summary>
                  <ul className="divide-y divide-line text-sm" aria-label="Books finished">
                    {finishedBooks.map((b) => (
                      <li key={b.id} className="flex items-baseline justify-between gap-3 py-1.5">
                        <span className="text-ink">{b.name}</span>
                        <span className="shrink-0 text-muted">{longDate(coverage.booksCompleted[b.id]!)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <p className="mt-1 text-xs text-muted">Dates show when you first finished each one.</p>
            </Card>
          )}
        </section>

        <section>
          <SectionTitle>Totals</SectionTitle>
          <div className="grid grid-cols-3 gap-2">
            <StatTile label="Time" value={stats.totalSeconds >= 3600 ? `${Math.round(stats.totalSeconds / 360) / 10} hr` : `${Math.round(stats.totalSeconds / 60)} min`} sub={`${formatDuration(stats.totalSeconds / weeksActive)} a week`} />
            <StatTile label="Entries" value={String(stats.totalSessions)} sub={`${Math.round((stats.totalSessions / weeksActive) * 10) / 10} a week`} />
            <StatTile label="Chapters" value={String(stats.totalChapters)} sub={`${Math.round((stats.totalChapters / weeksActive) * 10) / 10} a week`} />
          </div>
          {byType.length > 0 && (
            <Card className="mt-2">
              <p className="mb-1 text-sm font-medium text-ink">Time by kind</p>
              <BarList rows={byType} format={formatDuration} caption="Time by kind of entry" />
            </Card>
          )}
          {byBook.length > 0 && (
            <Card className="mt-2">
              <p className="mb-1 text-sm font-medium text-ink">Most-read books</p>
              <BarList rows={byBook} format={(v) => `${v} ch`} caption="Chapters read by book, counting re-reads" />
            </Card>
          )}
          <Card className="mt-2">
            <p className="mb-2 text-sm font-medium text-ink">Time of day</p>
            <HourChart secondsByHour={stats.secondsByHour ?? []} />
          </Card>
        </section>

        <section>
          <SectionTitle>Milestones</SectionTitle>
          {milestones && milestones.length === 0 && <p className="text-sm text-muted">Milestones appear here as you go: first entry, streaks, each book you finish.</p>}
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(milestones ?? []).map((m) => (
              <li key={m.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-line bg-surface p-3">
                <span aria-hidden className="text-2xl">{m.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{m.title}</span>
                  <span className="block truncate text-xs text-muted">{m.detail}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => openShare({ kind: 'milestone', text: m.title, emoji: m.emoji, milestoneId: m.id })}>
                  {m.shared ? 'Share again' : 'Share'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      </Page>

      <Sheet open={Boolean(openBook)} onClose={() => setOpenBook(null)} title={openBook?.name ?? ''}>
        {openBook && (
          <>
            {coverage.booksCompleted[openBook.id] && (
              <p className="mb-2 rounded-xl bg-accent-soft px-3 py-2 text-sm font-medium text-ink">
                <span aria-hidden>✓</span> You finished {openBook.name} on {longDate(coverage.booksCompleted[openBook.id]!)}.
              </p>
            )}
            <p className="mb-3 text-sm text-muted">Tap a chapter to read it. Filled chapters are ones you have read{scope === 'all' ? '' : ' in this view'}.</p>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
              {Array.from({ length: openBook.chapters }, (_, i) => {
                const id = `${openBook.id}.${i + 1}`;
                const n = read.has(id) ? (coverage.chapters[id] ?? 1) : 0;
                return (
                  <Link
                    key={id}
                    to={`/read/${openBook.id}/${i + 1}`}
                    aria-label={`Chapter ${i + 1}${n ? `, read ${n} ${n === 1 ? 'time' : 'times'}` : ', not read yet'}`}
                    className={cx('flex h-11 items-center justify-center rounded-xl border text-sm font-medium', n ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink hover:bg-raised')}
                  >
                    {i + 1}
                  </Link>
                );
              })}
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}
