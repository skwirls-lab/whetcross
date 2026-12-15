import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { collection, query, where } from 'firebase/firestore';
import { BUILTIN_PLANS, bookPlan, type BookId, type Enrollment, type Plan } from '@app/shared';
import { Button, Card, Chip, EmojiBadge, EmptyState, Input, PageSpinner, ProgressBar, SectionTitle, Select, Tabs } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { db } from '@/lib/firebase';
import { useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { BookPlanFields, PlanRow, StatusChip } from './GroupPlans';
import { SCOPE_LABEL, formatLocalDate, formatPassages, isBehind, matchesSearch, millis, plural, scheduledDay, summaryOfBuiltin, summaryOfPlan, todayDayNumber, useBuiltinUsage, useMyEnrollments, usePlanDays, usePublicPlans, useToday } from './plansData';

type Tab = 'mine' | 'browse' | 'writing';
const TABS: { id: Tab; label: string }[] = [
  { id: 'mine', label: 'My plans' },
  { id: 'browse', label: 'Browse' },
  { id: 'writing', label: 'Writing' },
];

export default function PlansPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = raw === 'browse' || raw === 'writing' ? raw : 'mine';
  return (
    <>
      <PageHeader title="Plans and devotionals" back="/" />
      <Tabs tabs={TABS} value={tab} onChange={(t) => setParams(t === 'mine' ? {} : { tab: t }, { replace: true })} />
      <Page>
        {tab === 'mine' && <MineTab />}
        {tab === 'browse' && <BrowseTab />}
        {tab === 'writing' && <WritingTab />}
      </Page>
    </>
  );
}

// ---------- my plans ----------

function MineTab() {
  const enrollments = useMyEnrollments();
  if (enrollments === undefined) return <PageSpinner />;
  const active = enrollments.filter((e) => !e.finishedAt);
  const finished = enrollments.filter((e) => e.finishedAt);
  if (!enrollments.length) {
    return (
      <EmptyState emoji="🗓️" title="No plan yet" action={<Link to="/plans?tab=browse" className="inline-flex h-10 items-center rounded-full bg-accent px-4 font-medium text-accent-ink hover:opacity-90">Browse plans</Link>}>
        A plan gives you a reading for each day, at whatever pace suits you. Start one alone or with a group.
      </EmptyState>
    );
  }
  return (
    <>
      {active.length > 0 ? (
        <ul className="space-y-3">
          {active.map((e) => (
            <EnrollmentCard key={e.id} e={e} />
          ))}
        </ul>
      ) : (
        <p className="py-4 text-sm text-muted">
          Nothing in progress. <Link to="/plans?tab=browse" className="font-medium text-accent hover:underline">Browse plans</Link>
        </p>
      )}
      {finished.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer py-2 text-xs font-semibold uppercase tracking-wider text-muted">Finished ({finished.length})</summary>
          <ul className="mt-2 divide-y divide-line">
            {finished.map((e) => (
              <li key={e.id}>
                <Link to={`/plans/run/${e.id}`} className="flex items-center gap-3 py-3 hover:text-accent">
                  <span aria-hidden className="text-xl">{e.planEmoji || '📖'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{e.planTitle}</span>
                    <span className="block text-xs text-muted">{plural(e.dayCount, 'day')} · finished {new Date(millis(e.finishedAt)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function EnrollmentCard({ e }: { e: WithId<Enrollment> }) {
  const today = useToday();
  const days = usePlanDays(e.planId, [e.revision]);
  const done = e.completedDays.length;
  const sched = scheduledDay(e, today);
  const n = todayDayNumber(e, today);
  const day = days?.[n - 1];
  const todayDone = e.completedDays.includes(n);
  const reading = day ? formatPassages(day.passages, { short: true }) || day.title : '';
  return (
    <li>
      <Link to={`/plans/run/${e.id}`} className="block">
        <Card className="hover:bg-raised">
          <div className="flex items-start gap-3">
            <EmojiBadge emoji={e.planEmoji || '📖'} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink">{e.planTitle}</p>
              <p className="text-xs text-muted">
                {done} of {plural(e.dayCount, 'day')} done{e.runId ? ' · with a group' : ''}
              </p>
            </div>
          </div>
          <div className="mt-3">
            <ProgressBar value={done} max={e.dayCount} label={`${e.planTitle} progress`} />
          </div>
          <p className="mt-3 text-sm text-ink">
            {sched < 1 ? (
              <>Starts {formatLocalDate(e.startDate)}</>
            ) : sched > e.dayCount ? (
              <>The schedule has ended. Finish the remaining days whenever you like.</>
            ) : (
              <>
                <span className="font-medium">{todayDone ? 'Done today' : 'Today'} · Day {n}</span>
                {reading ? `: ${reading}` : ''}
              </>
            )}
          </p>
          {!e.runId && isBehind(e, today) && <p className="mt-1 text-xs text-muted">A few days are waiting. You can catch up inside whenever you are ready.</p>}
        </Card>
      </Link>
    </li>
  );
}

// ---------- browse ----------

const LENGTHS = [
  { id: 'any', label: 'Any length', test: (_n: number) => true },
  { id: 'week', label: 'Up to a week', test: (n: number) => n <= 7 },
  { id: 'month', label: '8 to 31 days', test: (n: number) => n > 7 && n <= 31 },
  { id: 'season', label: '32 to 100 days', test: (n: number) => n > 31 && n <= 100 },
  { id: 'long', label: 'Longer', test: (n: number) => n > 100 },
] as const;

function BrowseTab() {
  const nav = useNavigate();
  const usage = useBuiltinUsage();
  const library = usePublicPlans();
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('');
  const [length, setLength] = useState<(typeof LENGTHS)[number]['id']>('any');
  const [book, setBook] = useState<BookId>('JHN');
  const [perDay, setPerDay] = useState(1);

  const all = useMemo(() => (library ?? []).map(summaryOfPlan), [library]);
  const topics = useMemo(() => {
    const count = new Map<string, number>();
    for (const p of all) for (const t of p.topics) count.set(t, (count.get(t) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 16).map(([t]) => t);
  }, [all]);
  const lengthTest = LENGTHS.find((l) => l.id === length)!.test;
  const results = all.filter((p) => matchesSearch(p, search) && (!topic || p.topics.includes(topic)) && lengthTest(p.dayCount));
  const filtering = Boolean(search.trim() || topic || length !== 'any');

  return (
    <>
      <SectionTitle>Reading plans</SectionTitle>
      <ul className="space-y-2">
        {BUILTIN_PLANS.map((b) => (
          <PlanRow key={b.id} plan={summaryOfBuiltin(b, usage[b.id] ?? 0)} />
        ))}
      </ul>

      <SectionTitle>Pick a book</SectionTitle>
      <Card>
        <BookPlanFields
          book={book}
          perDay={perDay}
          onChange={(b, n) => {
            setBook(b);
            setPerDay(n);
          }}
        />
        <Button className="mt-3" variant="secondary" onClick={() => nav(`/plans/${bookPlan(book, perDay).id}`)}>See this plan</Button>
      </Card>

      <SectionTitle>Public library</SectionTitle>
      <p className="mb-3 text-sm text-muted">Plans and devotionals written by others and reviewed before they are listed.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title, author, or church" aria-label="Search the public library" />
        <Select aria-label="Length" className="sm:!w-48" value={length} onChange={(e) => setLength(e.target.value as typeof length)}>
          {LENGTHS.map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </Select>
      </div>
      {topics.length > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Topic">
          <Chip active={!topic} onClick={() => setTopic('')}>All topics</Chip>
          {topics.map((t) => (
            <Chip key={t} active={topic === t} onClick={() => setTopic(topic === t ? '' : t)}>{t}</Chip>
          ))}
        </div>
      )}
      {library === undefined ? (
        <PageSpinner />
      ) : results.length ? (
        <ul className="mt-3 space-y-2">
          {results.map((p) => (
            <PlanRow key={p.id} plan={p} />
          ))}
        </ul>
      ) : (
        <EmptyState emoji="📚" title={filtering ? 'Nothing matches' : 'The library is just getting started'} action={<Link to="/plans/new" className="font-semibold text-accent hover:underline">Write a plan or devotional</Link>}>
          {filtering ? 'Try a different search, topic, or length.' : 'Plans and devotionals shared with everyone will be listed here.'}
        </EmptyState>
      )}
    </>
  );
}

// ---------- writing ----------

function WritingTab() {
  const nav = useNavigate();
  const uid = useSession((s) => s.user?.uid);
  const verified = useSession((s) => s.user?.emailVerified);
  const list = useQuery<Plan>(uid ? query(collection(db, 'plans'), where('authorUid', '==', uid)) : null, `plans:author:${uid ?? ''}`);
  const mine = useMemo(() => [...(list ?? [])].sort((a, b) => millis(b.updatedAt) - millis(a.updatedAt)), [list]);
  if (list === undefined) return <PageSpinner />;
  const write = <Button onClick={() => nav('/plans/new')}>Write a plan or devotional</Button>;
  return (
    <>
      {verified === false && <p className="mb-3 rounded-xl bg-raised px-3 py-2 text-sm text-muted">Verify your email address (in Settings) before saving what you write.</p>}
      {!mine.length ? (
        <EmptyState emoji="✍️" title="Write for yourself, a group, or everyone" action={write}>
          A plan is a list of days. Give each day passages to read, and, for a devotional, something you have written. It stays private until you choose to share it.
        </EmptyState>
      ) : (
        <>
          <div className="flex justify-end">{write}</div>
          <ul className="mt-3 space-y-2">
            {mine.map((p) => (
              <PlanRow
                key={p.id}
                plan={{ ...summaryOfPlan(p), authorName: '', usedBy: p.liveRevision !== null ? (p.usedBy ?? 0) : 0 }}
                note={
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <StatusChip status={p.status} />
                    <span className="text-xs text-muted">{p.liveRevision !== null || p.status !== 'draft' ? SCOPE_LABEL[p.scope] : 'Not shared'}</span>
                    {p.liveRevision !== null && p.latestRevision !== p.liveRevision && p.status === 'published' && <span className="text-xs text-muted">· has unshared edits</span>}
                  </span>
                }
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
