import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { collection, query, where } from 'firebase/firestore';
import { isLocalDate, type PlanDay, type ReviewReport } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, Field, Input, Menu, PageSpinner, SectionTitle, Sheet, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openReport } from '@/features/social/reportStore';
import { ConfirmSheet, DayBlocks, StatusChip } from './GroupPlans';
import { SCOPE_LABEL, formatLocalDate, formatPassages, millis, plural, startPlan, useMyEnrollments, usePlan, usePlanDays, useToday, usedByText } from './plansData';

const PREVIEW_DAYS = 7;

export default function PlanDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const uid = useSession((s) => s.user?.uid);
  const loaded = usePlan(id);
  const plan = loaded?.plan ?? null;
  const isAuthor = Boolean(plan && uid && plan.authorUid === uid);
  // Authors see their newest revision; readers the live one (a church admin reviewing may read the newest).
  const days = usePlanDays(id, loaded === undefined ? [undefined] : plan ? (isAuthor ? [plan.latestRevision] : [plan.liveRevision, plan.latestRevision]) : []);
  const enrollments = useMyEnrollments();
  const [starting, setStarting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirm, setConfirm] = useState<'unpublish' | 'delete' | null>(null);

  if (loaded === undefined) {
    return (
      <>
        <PageHeader title="Plan" back />
        <PageSpinner />
      </>
    );
  }
  if (!loaded || !id) {
    return (
      <>
        <PageHeader title="Plan" back />
        <EmptyState emoji="🔎" title="This plan is not available" action={<Link to="/plans?tab=browse" className="font-semibold text-accent hover:underline">Browse plans</Link>}>
          It may have been removed, or it is shared only with a group or church you are not part of.
        </EmptyState>
      </>
    );
  }

  const s = loaded.summary;
  const available = s.builtin || (plan !== null && plan.liveRevision !== null);
  const current = (enrollments ?? []).find((e) => e.planId === id && !e.finishedAt && !e.runId);
  const shown = showAll ? (days ?? []) : (days ?? []).slice(0, PREVIEW_DAYS);
  const menu = [
    ...(isAuthor && plan?.status !== 'in_review' ? [{ label: 'Edit', onSelect: () => nav(`/plans/${id}/edit`) }] : []),
    ...(!s.builtin && !isAuthor ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'plan', targetPath: `plans/${id}` }) }] : []),
  ];

  return (
    <>
      <PageHeader title={s.hasContent ? 'Devotional' : 'Reading plan'} back actions={<Menu label="Plan options" items={menu} />} />
      <Page>
        <div className="flex items-start gap-4">
          <EmojiBadge emoji={s.emoji || '📖'} color={s.color} size={64} />
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl font-semibold leading-tight text-ink">{s.title}</h2>
            <p className="mt-1 text-sm text-muted">
              {[s.authorName && `by ${s.authorName}`, s.churchName, plural(s.dayCount, 'day'), usedByText(s.usedBy)].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        {s.description && <p className="mt-4 whitespace-pre-wrap text-[16px] leading-relaxed text-ink">{s.description}</p>}
        {s.topics.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Topics">
            {s.topics.map((t) => (
              <li key={t} className="rounded-full border border-line bg-surface px-3 py-1 text-sm text-muted">{t}</li>
            ))}
          </ul>
        )}

        {isAuthor && plan && <AuthorPanel planId={id} plan={plan} onUnpublish={() => setConfirm('unpublish')} onDelete={() => setConfirm('delete')} />}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {current ? (
            <Button size="lg" onClick={() => nav(`/plans/run/${current.id}`)}>Continue</Button>
          ) : available ? (
            <Button size="lg" onClick={() => setStarting(true)}>Start this plan</Button>
          ) : (
            <p className="text-sm text-muted">{isAuthor ? 'Share it (even privately, just for you) to start reading it.' : 'This plan is not available to start yet.'}</p>
          )}
          {!s.builtin && !isAuthor && (
            <Button variant="ghost" onClick={() => openReport({ targetType: 'plan', targetPath: `plans/${id}` })}>Report</Button>
          )}
        </div>
        {available && <p className="mt-2 text-xs text-muted">To read it with a group, a group leader can start it from the group’s Plans tab.</p>}

        <SectionTitle>{isAuthor && plan && plan.latestRevision !== plan.liveRevision && plan.liveRevision !== null ? 'Days (your newest edits)' : 'Days'}</SectionTitle>
        {days === undefined ? (
          <PageSpinner />
        ) : !days ? (
          <p className="text-sm text-muted">The days could not be loaded just now.</p>
        ) : (
          <>
            <ol className="space-y-2">
              {shown.map((d) => (
                <DayPreview key={d.n} day={d} />
              ))}
            </ol>
            {days.length > PREVIEW_DAYS && (
              <Button className="mt-3" variant="ghost" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${days.length} days`}
              </Button>
            )}
          </>
        )}
      </Page>

      {starting && <StartSheet planId={id} title={s.title} onClose={() => setStarting(false)} />}
      <ConfirmSheet open={confirm === 'unpublish'} onClose={() => setConfirm(null)} title={plan?.liveRevision !== null ? 'Unpublish this plan?' : 'Withdraw this plan?'} confirmLabel={plan?.liveRevision !== null ? 'Unpublish' : 'Withdraw'} danger onConfirm={async () => { await call('unpublishPlan', { planId: id }); toast('It is a private draft again.'); }}>
        It goes back to being a private draft that only you can see. People who already started it keep their progress, but nobody new can start it until you share it again.
      </ConfirmSheet>
      <ConfirmSheet open={confirm === 'delete'} onClose={() => setConfirm(null)} title="Delete this plan?" confirmLabel="Delete for good" danger onConfirm={async () => { await call('deletePlan', { planId: id }); toast('Deleted.'); nav('/plans?tab=writing', { replace: true }); }}>
        “{s.title}” and everything written in it will be deleted. This cannot be undone.
      </ConfirmSheet>
    </>
  );
}

function DayPreview({ day }: { day: PlanDay }) {
  const passages = formatPassages(day.passages);
  const head = (
    <>
      <span className="text-xs font-semibold uppercase tracking-wider text-muted">Day {day.n}</span>
      {day.title && <span className="block font-medium text-ink">{day.title}</span>}
      {passages && <span className="block text-[15px] text-ink">{passages}</span>}
      {!day.title && !passages && !day.blocks.length && <span className="block text-sm text-muted">Nothing set for this day.</span>}
    </>
  );
  if (!day.blocks.length) return <li className="rounded-2xl border border-line bg-surface p-3">{head}</li>;
  return (
    <li className="rounded-2xl border border-line bg-surface">
      <details>
        <summary className="cursor-pointer p-3">
          <span className="inline-block align-top">{head}</span>
          <span className="mt-1 block text-sm font-medium text-accent">Read the devotional</span>
        </summary>
        <div className="border-t border-line p-3">
          <DayBlocks blocks={day.blocks} compact />
        </div>
      </details>
    </li>
  );
}

function StartSheet({ planId, title, onClose }: { planId: string; title: string; onClose: () => void }) {
  const nav = useNavigate();
  const today = useToday();
  const [when, setWhen] = useState<'today' | 'date'>('today');
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const startDate = when === 'today' ? today : date;
  const start = async () => {
    if (!isLocalDate(startDate)) return toastError('Choose a start date.');
    setBusy(true);
    try {
      const enrollmentId = await startPlan({ planId, startDate });
      onClose();
      nav(`/plans/run/${enrollmentId}`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={`Start “${title}”`} footer={<Button block busy={busy} onClick={start}>Start{isLocalDate(startDate) ? ` ${when === 'today' ? 'today' : formatLocalDate(startDate)}` : ''}</Button>}>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm text-muted">When would you like day 1 to be?</legend>
        {(['today', 'date'] as const).map((w) => (
          <label key={w} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-[15px] text-ink">
            <input type="radio" name="start" checked={when === w} onChange={() => setWhen(w)} className="accent-[var(--accent)]" />
            {w === 'today' ? 'Today' : 'Pick a date'}
          </label>
        ))}
      </fieldset>
      {when === 'date' && (
        <div className="mt-3">
          <Field label="Start date">{(fid) => <Input id={fid} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">You can shift the schedule later if you miss some days. Nobody else sees your progress.</p>
    </Sheet>
  );
}

function AuthorPanel({ planId, plan, onUnpublish, onDelete }: { planId: string; plan: NonNullable<ReturnType<typeof usePlan>>['plan'] & object; onUnpublish: () => void; onDelete: () => void }) {
  const nav = useNavigate();
  // Authors may read only the mechanical notes, so the query has to say so.
  const reviews = useQuery<ReviewReport>(query(collection(db, 'plans', planId, 'reviews'), where('stage', '==', 'mechanical')), `reviews:${planId}`);
  const latest = useMemo(() => [...(reviews ?? [])].sort((a, b) => millis(b.createdAt) - millis(a.createdAt))[0], [reviews]);
  const showNotes = latest && latest.findings.length > 0 && plan.status !== 'published' && plan.status !== 'in_review';
  const live = plan.liveRevision !== null;
  const pendingEdits = live && plan.latestRevision !== plan.liveRevision;
  const explain: Record<typeof plan.status, string> = {
    draft: 'Only you can see this. Open the editor and choose Share when you are ready.',
    in_review: plan.scope === 'church' ? 'Waiting for a church admin to approve it.' : 'Being reviewed now. This usually takes a few minutes; you will get a notification.',
    held: 'Under review. A person will take a look, and you will be told what they decide. There is nothing you need to do.',
    published: pendingEdits ? 'Shared. You also have newer edits that are not shared yet; open the editor and choose Share to send them.' : 'Shared and available.',
    changes_requested: 'A reviewer asked for some changes before this can be shared.',
    rejected: 'This was not accepted.',
    unpublished: 'This was taken down. You can edit it and share it again.',
  };
  return (
    <Card className="mt-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">Your plan</span>
        <StatusChip status={plan.status} />
        <span className="text-xs text-muted">{live || plan.status !== 'draft' ? SCOPE_LABEL[plan.scope] : 'Not shared'}</span>
      </div>
      <p className="mt-2 text-sm text-ink">{explain[plan.status]}</p>
      {live && plan.status !== 'published' && <p className="mt-1 text-sm text-muted">The version already shared stays available in the meantime.</p>}
      {(plan.status === 'rejected' || plan.status === 'changes_requested') && plan.rejectionReason && (
        <div className="mt-3 rounded-xl bg-raised p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">{plan.status === 'rejected' ? 'Reason' : 'What to change'}</p>
          <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{plan.rejectionReason}</p>
        </div>
      )}
      {showNotes && (
        <div className="mt-3 rounded-xl bg-raised p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Notes from the automatic check · {timeAgo(millis(latest.createdAt))}</p>
          {latest.summary && <p className="mt-1 text-sm text-ink">{latest.summary}</p>}
          <ul className="mt-2 space-y-2">
            {[...latest.findings].sort((a, b) => a.day - b.day).map((f, i) => (
              <li key={i} className="text-sm text-ink">
                <span className="font-semibold">{f.day > 0 ? `Day ${f.day}` : 'Title and description'}:</span> {f.issue}
                {f.excerpt && <span className="block text-muted">“{f.excerpt}”</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={plan.status === 'in_review'} onClick={() => nav(`/plans/${planId}/edit`)}>Edit</Button>
        {(live || plan.status === 'in_review' || plan.status === 'held') && <Button size="sm" variant="secondary" onClick={onUnpublish}>{live ? 'Unpublish' : 'Withdraw'}</Button>}
        <Button size="sm" variant="ghost" className="!text-danger" onClick={onDelete}>Delete</Button>
      </div>
    </Card>
  );
}
