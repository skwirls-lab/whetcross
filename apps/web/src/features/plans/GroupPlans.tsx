/** Plans inside a group or a church, plus the small pieces the other plan screens share. */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, doc, query, where } from 'firebase/firestore';
import { BOOKS, BUILTIN_PLANS, bookPlan, isLocalDate, type BookId, type Group, type Plan, type PlanBlock, type PlanRun, type PlanStatus } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, Field, Input, Menu, SectionTitle, Select, Sheet, Tabs, Textarea, cx, toast, toastError } from '@/components/ui';
import { Passage } from '@/components/Passage';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDoc, useQuery } from '@/lib/hooks';
import { LinkedText } from '@/features/social/PostCard';
import { STATUS_LABEL, formatLocalDate, matchesSearch, millis, plural, scheduledDay, startPlan, summaryOfBuiltin, summaryOfPlan, useBuiltinUsage, useMyEnrollments, usePublicPlans, useToday, usedByText, type PlanSummary } from './plansData';

// ---------- shared pieces ----------

/** One plan in a list. Renders as a link, or as a choice when `onSelect` is given. */
export function PlanRow({ plan, to, onSelect, selected, trailing, note }: { plan: PlanSummary; to?: string; onSelect?: () => void; selected?: boolean; trailing?: ReactNode; note?: ReactNode }) {
  const meta = [plural(plan.dayCount, 'day'), plan.hasContent ? 'Devotional' : 'Reading plan', plan.authorName && `by ${plan.authorName}`, plan.churchName, usedByText(plan.usedBy)].filter(Boolean).join(' · ');
  const body = (
    <>
      <EmojiBadge emoji={plan.emoji || '📖'} color={plan.color} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-semibold text-ink">{plan.title}</span>
          {plan.featured && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">Featured</span>}
        </span>
        <span className="block text-xs text-muted">{meta}</span>
        {plan.description && <span className="mt-0.5 line-clamp-2 block text-sm text-muted">{plan.description}</span>}
        {note}
      </span>
    </>
  );
  const cls = cx('flex min-w-0 flex-1 items-start gap-3 rounded-2xl p-3 text-left', selected ? 'bg-accent-soft' : 'hover:bg-raised');
  return (
    <li className={cx('flex items-center gap-1 rounded-2xl border bg-surface', selected ? 'border-accent' : 'border-line')}>
      {onSelect ? (
        <button type="button" aria-pressed={selected} onClick={onSelect} className={cls}>
          {body}
        </button>
      ) : (
        <Link to={to ?? `/plans/${plan.id}`} className={cls}>
          {body}
        </Link>
      )}
      {trailing && <span className="shrink-0 pr-2">{trailing}</span>}
    </li>
  );
}

export function StatusChip({ status }: { status: PlanStatus }) {
  const tone = status === 'published' ? 'text-good' : status === 'rejected' || status === 'changes_requested' ? 'text-danger' : status === 'draft' || status === 'unpublished' ? 'text-muted' : 'text-gold';
  return <span className={cx('inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-raised px-2 text-xs font-medium', tone)}>{STATUS_LABEL[status] ?? status}</span>;
}

/** A day's written content. Scripture is always rendered from the app's Bible text. */
export function DayBlocks({ blocks, compact }: { blocks: PlanBlock[]; compact?: boolean }) {
  if (!blocks.length) return null;
  return (
    <div className="space-y-3">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading':
            return <h3 key={i} className="pt-1 text-lg font-semibold text-ink">{b.text}</h3>;
          case 'paragraph':
            return <LinkedText key={i} text={b.text} className="text-[16px] leading-relaxed text-ink" />;
          case 'scripture':
            return <Passage key={i} refId={b.ref} compact={compact} />;
          case 'question':
            return (
              <div key={i} className="rounded-2xl bg-accent-soft p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-accent">Reflect</p>
                <LinkedText text={b.text} className="mt-1 text-[16px] text-ink" />
              </div>
            );
          case 'prayer':
            return (
              <div key={i} className="rounded-2xl border border-line bg-raised p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">Prayer</p>
                <LinkedText text={b.text} className="mt-1 text-[16px] italic text-ink" />
              </div>
            );
          case 'quote':
            return (
              <figure key={i} className="border-l-4 border-line pl-3">
                <LinkedText text={b.text} className="text-[16px] text-ink" />
                {b.source && <figcaption className="mt-1 text-sm text-muted">— {b.source}</figcaption>}
              </figure>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

/** "Pick a book": any book at N chapters a day. Reports the generated plan id. */
export function BookPlanFields({ book, perDay, onChange }: { book: BookId; perDay: number; onChange: (book: BookId, perDay: number) => void }) {
  const plan = bookPlan(book, perDay);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Book">
          {(id) => (
            <Select id={id} value={book} onChange={(e) => onChange(e.target.value as BookId, perDay)}>
              {BOOKS.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Chapters a day">
          {(id) => (
            <Select id={id} value={String(perDay)} onChange={(e) => onChange(book, Number(e.target.value))}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <p className="text-sm text-muted">{plan.description}</p>
    </div>
  );
}

/** A confirm step, in the shared sheet. */
export function ConfirmSheet({ open, onClose, title, children, confirmLabel, danger, onConfirm }: { open: boolean; onClose: () => void; title: string; children: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} block busy={busy} onClick={go}>{confirmLabel}</Button>
        </div>
      }
    >
      <div className="text-[15px] text-ink">{children}</div>
    </Sheet>
  );
}

// ---------- group ----------

type Run = PlanRun & { joinedCount?: number };

export function GroupPlans({ groupId, canLead }: { groupId: string; canLead: boolean }) {
  const nav = useNavigate();
  const today = useToday();
  const group = useDoc<Group>(doc(db, 'groups', groupId));
  const runs = useQuery<Run>(collection(db, 'groups', groupId, 'planRuns'), `runs:${groupId}`);
  const sharedRaw = useQuery<Plan>(query(collection(db, 'plans'), where('scope', '==', 'group'), where('groupId', '==', groupId), where('liveRevision', '>', 0)), `plans:group:${groupId}`);
  const enrollments = useMyEnrollments();
  const [picking, setPicking] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const [joining, setJoining] = useState<string | null>(null);

  const shared = useMemo(() => (sharedRaw ?? []).filter((p) => p.liveRevision !== null).sort((a, b) => a.title.localeCompare(b.title)), [sharedRaw]);
  const sorted = useMemo(() => [...(runs ?? [])].sort((a, b) => millis(b.createdAt) - millis(a.createdAt)), [runs]);
  const active = sorted.filter((r) => r.status === 'active');
  const finished = sorted.filter((r) => r.status !== 'active');
  const mine = useMemo(() => new Map((enrollments ?? []).filter((e) => e.runId).map((e) => [e.runId!, e.id])), [enrollments]);

  const join = async (run: Run & { id: string }) => {
    setJoining(run.id);
    try {
      nav(`/plans/run/${await startPlan({ planId: run.planId, groupId, runId: run.id })}`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setJoining(null);
    }
  };

  const runCard = (run: Run & { id: string }) => {
    const day = scheduledDay(run, today);
    const shown = Math.max(1, Math.min(run.dayCount, day));
    const total = Math.max(run.joinedCount ?? 0, group?.memberCount ?? 0, 1);
    const done = run.completedCounts?.[String(shown)] ?? 0;
    const enrollmentId = mine.get(run.id);
    const isActive = run.status === 'active';
    return (
      <li key={run.id}>
        <Card className="flex items-start gap-3">
          <EmojiBadge emoji={run.planEmoji || '📖'} />
          <div className="min-w-0 flex-1">
            <Link to={`/plans/${run.planId}`} className="font-semibold text-ink hover:underline">{run.planTitle}</Link>
            <p className="text-xs text-muted">
              {day < 1 ? `Starts ${formatLocalDate(run.startDate)}` : `Started ${formatLocalDate(run.startDate)}`} · {plural(run.dayCount, 'day')}
              {isActive && day >= 1 && day <= run.dayCount ? ` · today is day ${day}` : ''}
            </p>
            {isActive && day >= 1 ? (
              <p className="mt-1 text-sm text-ink">{done} of {total} finished day {shown}</p>
            ) : !isActive ? (
              <p className="mt-1 text-sm text-ink">{plural(run.finishedCount ?? 0, 'person', 'people')} finished the whole plan</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {enrollmentId ? (
                <Button size="sm" variant={isActive ? 'primary' : 'secondary'} onClick={() => nav(`/plans/run/${enrollmentId}`)}>{isActive ? 'Open' : 'Look back'}</Button>
              ) : isActive ? (
                <Button size="sm" busy={joining === run.id} onClick={() => join(run)}>Join in</Button>
              ) : null}
            </div>
          </div>
          {canLead && isActive && <Menu label={`Options for ${run.planTitle}`} items={[{ label: 'End this plan for the group', danger: true, onSelect: () => setEnding(run.id) }]} />}
        </Card>
      </li>
    );
  };

  return (
    <section aria-label="Group plans">
      {canLead && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setPicking(true)}>Start a plan together</Button>
        </div>
      )}
      {runs !== undefined && !active.length && !finished.length && (
        <EmptyState emoji="🗓️" title="No plan running yet" action={canLead ? <Button onClick={() => setPicking(true)}>Start a plan together</Button> : undefined}>
          Read the same passages on the same days and talk about each day together.{canLead ? '' : ' A group leader can start one.'}
        </EmptyState>
      )}
      {active.length > 0 && (
        <>
          <SectionTitle>Reading together now</SectionTitle>
          <ul className="space-y-3">{active.map(runCard)}</ul>
        </>
      )}
      {finished.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer py-2 text-xs font-semibold uppercase tracking-wider text-muted">Finished ({finished.length})</summary>
          <ul className="mt-2 space-y-3">{finished.map(runCard)}</ul>
        </details>
      )}

      <SectionTitle action={<Link to="/plans?tab=writing" className="text-sm font-medium text-accent hover:underline">Write one</Link>}>Shared with this group</SectionTitle>
      {shared.length ? (
        <ul className="space-y-2">
          {shared.map((p) => (
            <PlanRow key={p.id} plan={summaryOfPlan(p)} trailing={canLead ? <Menu label={`Options for ${p.title}`} items={[{ label: 'Remove from this group', danger: true, onSelect: () => setRemoving({ id: p.id, title: p.title }) }]} /> : undefined} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Plans and devotionals that members write and share with this group appear here.</p>
      )}

      {picking && <StartRunSheet groupId={groupId} shared={shared.map(summaryOfPlan)} onClose={() => setPicking(false)} />}
      <ConfirmSheet open={Boolean(ending)} onClose={() => setEnding(null)} title="End this plan?" confirmLabel="End plan" danger onConfirm={async () => { await call('endGroupRun', { groupId, runId: ending }); toast('The plan has ended for the group.'); }}>
        The plan moves to Finished for everyone. Members keep what they have read, and the day discussions stay.
      </ConfirmSheet>
      <ConfirmSheet open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this plan?" confirmLabel="Remove" danger onConfirm={async () => { await call('unpublishPlan', { planId: removing?.id }); toast('Removed from the group.'); }}>
        “{removing?.title}” will no longer be shared with this group. The author is told, and keeps their copy.
      </ConfirmSheet>
    </section>
  );
}

type Source = 'builtin' | 'shared' | 'public';

function StartRunSheet({ groupId, shared, onClose }: { groupId: string; shared: PlanSummary[]; onClose: () => void }) {
  const nav = useNavigate();
  const today = useToday();
  const usage = useBuiltinUsage();
  const [source, setSource] = useState<Source>('builtin');
  const [picked, setPicked] = useState<PlanSummary | null>(null);
  const [book, setBook] = useState<BookId>('JHN');
  const [perDay, setPerDay] = useState(1);
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const publicPlans = usePublicPlans(source === 'public');
  const bookSummary = summaryOfBuiltin(bookPlan(book, perDay));
  const results = (publicPlans ?? []).map(summaryOfPlan).filter((p) => matchesSearch(p, search)).slice(0, 40);

  const start = async () => {
    if (!picked || !isLocalDate(startDate)) return;
    setBusy(true);
    try {
      const r = await call<unknown, { runId: string; enrollmentId: string }>('startGroupRun', { groupId, planId: picked.id, startDate });
      toast('The plan has started. Everyone in the group has been told.');
      onClose();
      nav(`/plans/run/${r.enrollmentId}`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const choice = (p: PlanSummary) => <PlanRow key={p.id} plan={p} selected={picked?.id === p.id} onSelect={() => setPicked(p)} />;

  return (
    <Sheet
      open
      wide
      onClose={onClose}
      title="Start a plan together"
      footer={
        <div className="space-y-2">
          <Field label="First day" hint="Everyone follows the same dates.">
            {(id) => <Input id={id} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />}
          </Field>
          <Button block busy={busy} disabled={!picked || !isLocalDate(startDate)} onClick={start}>
            {picked ? `Start “${picked.title}”` : 'Choose a plan'}
          </Button>
        </div>
      }
    >
      <Tabs<Source>
        tabs={[
          { id: 'builtin', label: 'Reading plans' },
          { id: 'shared', label: 'Shared with this group' },
          { id: 'public', label: 'Public library' },
        ]}
        value={source}
        onChange={(s) => {
          setSource(s);
          setPicked(null);
        }}
      />
      <div className="pt-3">
        {source === 'builtin' && (
          <>
            <ul className="space-y-2">{BUILTIN_PLANS.map((b) => choice(summaryOfBuiltin(b, usage[b.id] ?? 0)))}</ul>
            <SectionTitle>Pick a book</SectionTitle>
            <BookPlanFields
              book={book}
              perDay={perDay}
              onChange={(b, n) => {
                setBook(b);
                setPerDay(n);
                setPicked(summaryOfBuiltin(bookPlan(b, n)));
              }}
            />
            <ul className="mt-2">{choice(bookSummary)}</ul>
          </>
        )}
        {source === 'shared' &&
          (shared.length ? <ul className="space-y-2">{shared.map(choice)}</ul> : <p className="py-6 text-center text-sm text-muted">Nothing has been shared with this group yet. A member can write a plan and share it with the group.</p>)}
        {source === 'public' && (
          <>
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title, author, or church" aria-label="Search the public library" />
            {publicPlans === undefined ? (
              <p className="py-6 text-center text-sm text-muted">Loading…</p>
            ) : results.length ? (
              <ul className="mt-3 space-y-2">{results.map(choice)}</ul>
            ) : (
              <p className="py-6 text-center text-sm text-muted">{search ? 'Nothing matches that search.' : 'The public library is empty for now.'}</p>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

// ---------- church ----------

export function ChurchPlans({ churchId, isAdmin }: { churchId: string; isAdmin: boolean }) {
  const all = useQuery<Plan>(query(collection(db, 'plans'), where('scope', '==', 'church'), where('churchId', '==', churchId), ...(isAdmin ? [] : [where('liveRevision', '>', 0)])), `plans:church:${churchId}:${isAdmin}`);
  const [declining, setDeclining] = useState<{ id: string; title: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);

  const waiting = useMemo(() => (isAdmin ? (all ?? []).filter((p) => p.status === 'in_review') : []), [all, isAdmin]);
  const live = useMemo(() => (all ?? []).filter((p) => p.liveRevision !== null).sort((a, b) => a.title.localeCompare(b.title)), [all]);

  const review = async (planId: string, approve: boolean, why = '') => {
    setBusy(planId);
    try {
      await call('reviewChurchPlan', { planId, approve, reason: why });
      toast(approve ? 'Approved. Your church can now use it.' : 'Declined. The author has been told.');
      setDeclining(null);
      setReason('');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Church plans">
      {waiting.length > 0 && (
        <>
          <SectionTitle>Waiting for your approval</SectionTitle>
          <ul className="space-y-3">
            {waiting.map((p) => (
              <li key={p.id}>
                <Card>
                  <div className="flex items-start gap-3">
                    <EmojiBadge emoji={p.emoji || '📖'} color={p.color} />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">{p.title}</p>
                      <p className="text-xs text-muted">by {p.authorName} · {plural(p.dayCount, 'day')}{p.liveRevision !== null ? ' · an update to a plan already shared' : ''}</p>
                      {p.description && <p className="mt-1 text-sm text-muted">{p.description}</p>}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link to={`/plans/${p.id}`} className="inline-flex h-8 items-center rounded-full border border-line bg-raised px-3 text-sm font-medium text-ink hover:bg-accent-soft">Read it</Link>
                    <Button size="sm" busy={busy === p.id} onClick={() => review(p.id, true)}>Approve</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeclining({ id: p.id, title: p.title })}>Decline</Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}

      <SectionTitle action={<Link to="/plans?tab=writing" className="text-sm font-medium text-accent hover:underline">Write one</Link>}>Plans and devotionals</SectionTitle>
      {all !== undefined && !live.length ? (
        <EmptyState emoji="📚" title="Nothing shared yet">Members can write a plan or devotional and share it with the church. A church admin approves it first.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {live.map((p) => (
            <PlanRow key={p.id} plan={summaryOfPlan(p)} trailing={isAdmin ? <Menu label={`Options for ${p.title}`} items={[{ label: 'Remove from the church', danger: true, onSelect: () => setRemoving({ id: p.id, title: p.title }) }]} /> : undefined} />
          ))}
        </ul>
      )}

      <Sheet
        open={Boolean(declining)}
        onClose={() => setDeclining(null)}
        title="Decline this plan"
        footer={<Button block variant="danger" busy={busy === declining?.id} onClick={() => declining && review(declining.id, false, reason.trim())}>Decline</Button>}
      >
        <p className="mb-3 text-sm text-muted">“{declining?.title}” will not be shared with the church. The author sees your reason, so a kind and clear note helps them.</p>
        <Field label="Reason (shown to the author)">{(id) => <Textarea id={id} rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Sheet>
      <ConfirmSheet open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this plan?" confirmLabel="Remove" danger onConfirm={async () => { await call('unpublishPlan', { planId: removing?.id }); toast('Removed from the church.'); }}>
        “{removing?.title}” will no longer be shared with the church. The author is told, and keeps their copy.
      </ConfirmSheet>
    </section>
  );
}
