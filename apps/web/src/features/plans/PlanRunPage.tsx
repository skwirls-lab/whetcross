import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { doc } from 'firebase/firestore';
import { formatRange, isBuiltinPlanId, parseRangeId, type Enrollment, type Group, type Plan, type PlanRun } from '@app/shared';
import { Button, Card, EmptyState, Menu, PageSpinner, ProgressBar, SectionTitle, cx, toast } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { readerLink } from '@/components/Passage';
import { rememberPlanDay } from '@/features/reader/trackerStore';
import { call, db } from '@/lib/firebase';
import { useDoc } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Comments } from '@/features/social/Comments';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { ConfirmSheet, DayBlocks } from './GroupPlans';
import { dateOfDay, dayHasContent, formatLocalDate, formatPassages, isBehind, nextUnfinishedDay, plural, scheduledDay, todayDayNumber, usePlanDays, useToday } from './plansData';

export default function PlanRunPage() {
  const { enrollmentId } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const uid = useSession((s) => s.user?.uid);
  const today = useToday();
  const e = useDoc<Enrollment>(uid && enrollmentId ? doc(db, 'users', uid, 'enrollments', enrollmentId) : null);
  const builtin = e ? isBuiltinPlanId(e.planId) : false;
  // The plan document tells us the live revision, the fallback when the enrollment's own revision has been replaced.
  const plan = useDoc<Plan>(e && !builtin ? doc(db, 'plans', e.planId) : null);
  const days = usePlanDays(e?.planId, e ? (builtin ? [] : [e.revision, plan === undefined ? undefined : (plan?.liveRevision ?? null)]) : [undefined]);
  const isGroup = Boolean(e?.groupId && e?.runId);
  const run = useDoc<PlanRun & { joinedCount?: number }>(e?.groupId && e?.runId ? doc(db, 'groups', e.groupId, 'planRuns', e.runId) : null);
  const group = useDoc<Group>(e?.groupId ? doc(db, 'groups', e.groupId) : null);
  const [confirm, setConfirm] = useState<'leave' | 'catchup' | null>(null);
  const [left, setLeft] = useState(false);

  const todayN = e ? todayDayNumber(e, today) : 1;
  const wanted = Number(params.get('day'));
  const selected = e ? (Number.isInteger(wanted) && wanted >= 1 && wanted <= e.dayCount ? wanted : scheduledDay(e, today) > e.dayCount ? (nextUnfinishedDay(e) ?? e.dayCount) : todayN) : 1;

  if (e === undefined) {
    return (
      <>
        <PageHeader title="Plan" back="/plans" />
        <PageSpinner />
      </>
    );
  }
  if (!e || !enrollmentId) {
    return (
      <>
        <PageHeader title="Plan" back="/plans" />
        <EmptyState emoji="🗓️" title={left ? 'You have left this plan' : 'This plan could not be found'} action={<Link to="/plans" className="font-semibold text-accent hover:underline">My plans</Link>}>
          {left ? 'What you read stays in your history.' : 'You may have left it, or it belongs to another account.'}
        </EmptyState>
      </>
    );
  }

  const done = new Set(e.completedDays);
  const sched = scheduledDay(e, today);
  const day = days?.[selected - 1] ?? null;
  const hasContent = dayHasContent(day);
  const next = nextUnfinishedDay(e);
  const behind = !isGroup && isBehind(e, today);
  const select = (n: number) => setParams({ day: String(n) }, { replace: true });

  const markComplete = () => {
    openQuickLog({
      type: hasContent ? 'devotional' : 'bible',
      source: 'in_app',
      passages: day?.passages ?? [],
      title: `${e.planTitle} — Day ${selected}`,
      planRef: { planId: e.planId, enrollmentId, day: selected },
      onDone: (how) => {
        if (how === 'saved') toast(`Day ${selected} is done.`);
      },
    });
  };

  const finishedCount = run?.completedCounts?.[String(selected)] ?? 0;
  const memberTotal = Math.max(run?.joinedCount ?? 0, group?.memberCount ?? 0, finishedCount, 1);

  return (
    <>
      <PageHeader
        title={e.planTitle}
        subtitle={isGroup && group ? `With ${group.name}` : undefined}
        back="/plans"
        actions={
          <Menu
            label="Plan options"
            items={[
              { label: 'About this plan', onSelect: () => nav(`/plans/${e.planId}`) },
              ...(isGroup && e.groupId ? [{ label: 'Go to the group', onSelect: () => nav(`/groups/${e.groupId}?tab=plans`) }] : []),
              { label: 'Leave plan', danger: true, onSelect: () => setConfirm('leave') },
            ]}
          />
        }
      />
      <Page>
        <div className="flex items-center justify-between gap-3 text-sm text-muted">
          <span>{e.completedDays.length} of {plural(e.dayCount, 'day')} done</span>
          <span>{sched < 1 ? `Starts ${formatLocalDate(e.startDate)}` : sched > e.dayCount ? 'Schedule ended' : `Today is day ${sched}`}</span>
        </div>
        <div className="mt-2">
          <ProgressBar value={e.completedDays.length} max={e.dayCount} label="Plan progress" />
        </div>

        {e.finishedAt && (
          <Card className="mt-4 text-center">
            <p aria-hidden className="text-3xl">🏁</p>
            <p className="mt-1 font-semibold text-ink">You finished {e.planTitle}</p>
            <p className="text-sm text-muted">Every day is done. You can still look back at any of them.</p>
          </Card>
        )}

        {behind && next !== null && (
          <Card className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-sm text-ink">Life happens. You can move the schedule so that day {next} is today, and carry on from here.</p>
            <Button size="sm" variant="secondary" onClick={() => setConfirm('catchup')}>Catch up</Button>
          </Card>
        )}

        {/* The selected day */}
        <Card className="mt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                Day {selected} · {formatLocalDate(dateOfDay(e, selected))}
                {selected === sched ? ' · today' : ''}
              </p>
              {day?.title && <h2 className="mt-0.5 text-xl font-semibold text-ink">{day.title}</h2>}
            </div>
            {done.has(selected) && <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-good">✓ Done</span>}
          </div>

          {days === undefined ? (
            <PageSpinner />
          ) : !day ? (
            <p className="mt-3 text-sm text-muted">This day could not be loaded. The plan may have been changed or taken down; you can still mark the day complete.</p>
          ) : (
            <>
              {day.passages.length > 0 && (
                <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
                  {day.passages.map((p) => {
                    const r = parseRangeId(p);
                    return r ? (
                      <li key={p} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="font-medium text-ink">{formatRange(r)}</span>
                        <Link to={readerLink(p)} onClick={() => rememberPlanDay({ planId: e.planId, enrollmentId, day: selected }, day.passages)} className="inline-flex h-9 items-center rounded-full px-3 text-sm font-medium text-accent hover:bg-accent-soft" aria-label={`Read ${formatRange(r)}`}>
                          Read →
                        </Link>
                      </li>
                    ) : null;
                  })}
                </ul>
              )}
              {hasContent && (
                <div className="mt-4">
                  <DayBlocks blocks={day.blocks} />
                </div>
              )}
              {!day.passages.length && !hasContent && <p className="mt-3 text-sm text-muted">Nothing is set for this day. Take it as a day of rest, or mark it complete.</p>}
            </>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {done.has(selected) ? (
              <p className="text-sm text-muted">You have completed this day.</p>
            ) : (
              <Button onClick={markComplete}>Mark complete</Button>
            )}
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" disabled={selected <= 1} onClick={() => select(selected - 1)} aria-label="Previous day">← Day {Math.max(1, selected - 1)}</Button>
              <Button size="sm" variant="ghost" disabled={selected >= e.dayCount} onClick={() => select(selected + 1)} aria-label="Next day">Day {Math.min(e.dayCount, selected + 1)} →</Button>
            </span>
          </div>
          {!done.has(selected) && <p className="mt-2 text-xs text-muted">Marking it complete opens the log sheet, already filled in. Saving it adds the reading to your history and ticks off the day.</p>}
        </Card>

        {/* Reading together */}
        {isGroup && e.groupId && e.runId && (
          <>
            <SectionTitle>Together</SectionTitle>
            {run === null ? (
              <p className="text-sm text-muted">The group’s plan is no longer available. You may have left the group.</p>
            ) : (
              <>
                <p className="text-[15px] text-ink">
                  {finishedCount} of {memberTotal} finished day {selected}
                  {run?.status === 'finished' ? ' · this group plan has ended' : ''}
                </p>
                <h3 className="mb-2 mt-4 text-sm font-semibold text-ink">Day {selected} discussion</h3>
                <Comments key={selected} parentPath={`groups/${e.groupId}/planRuns/${e.runId}/days/${selected}`} placeholder="Share a thought about today’s reading" emptyText="Nobody has written anything for this day yet." />
              </>
            )}
          </>
        )}

        {/* All days */}
        <SectionTitle>All days</SectionTitle>
        <ol className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {Array.from({ length: e.dayCount }, (_, i) => i + 1).map((n) => {
            const d = days?.[n - 1];
            const isToday = n === sched;
            const label = d ? [d.title, formatPassages(d.passages, { short: true })].filter(Boolean).join(' · ') : '';
            return (
              <li key={n}>
                <button
                  type="button"
                  onClick={() => {
                    select(n);
                    window.scrollTo({ top: 0 });
                  }}
                  aria-current={n === selected ? 'true' : undefined}
                  className={cx('flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left', n === selected ? 'bg-accent-soft' : 'hover:bg-raised', isToday && 'font-semibold')}
                >
                  <span aria-hidden className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs', done.has(n) ? 'border-transparent bg-gold text-white' : 'border-line text-transparent')}>✓</span>
                  <span className="w-14 shrink-0 text-sm text-muted">Day {n}</span>
                  <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{label || (d ? '—' : '')}</span>
                  {isToday && <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-ink">Today</span>}
                  <span className="sr-only">{done.has(n) ? 'Done' : 'Not done yet'}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 flex justify-center">
          <Button variant="ghost" className="!text-danger" onClick={() => setConfirm('leave')}>Leave plan</Button>
        </div>
      </Page>

      <ConfirmSheet open={confirm === 'catchup'} onClose={() => setConfirm(null)} title="Catch up?" confirmLabel="Move the schedule" onConfirm={async () => { await call('catchUpPlan', { enrollmentId }); toast('The schedule has moved. Today is a fresh start.'); }}>
        The schedule shifts so that day {next ?? 1} is today. Nothing you have already read is lost, and the plan simply ends a little later.
      </ConfirmSheet>
      <ConfirmSheet open={confirm === 'leave'} onClose={() => setConfirm(null)} title="Leave this plan?" confirmLabel="Leave plan" danger onConfirm={async () => { setLeft(true); await call('leavePlan', { enrollmentId }).catch((err) => { setLeft(false); throw err; }); nav('/plans', { replace: true }); }}>
        Your place in “{e.planTitle}” will be removed. The reading you logged stays in your history.{isGroup ? ' The group carries on, and you can join again from the group’s Plans tab.' : ''}
      </ConfirmSheet>
    </>
  );
}
