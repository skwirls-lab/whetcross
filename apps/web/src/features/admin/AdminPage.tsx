/** The admin area (§13.5). Reads go straight to Firestore (rules allow admins); every change goes through the backend. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, limit as qLimit, orderBy, query, where } from 'firebase/firestore';
import type { AdminQueueItem, AiConfig, BrokenScreen, Church, Feedback, Plan, PlanBlock, PlanDay, RemoteTranslationConfig, ReportTargetType, ReviewFinding } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, Field, Input, PageSpinner, ProgressBar, SectionTitle, Sheet, Tabs, Textarea, Toggle, cx, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { Passage, RefChip } from '@/components/Passage';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { tsMillis } from '@/lib/data';
import { ReportedText, type Reported } from '@/features/social/ReportedText';
import { useSession } from '@/lib/session';
import { FeedbackTab } from './FeedbackTab';

const TAB_IDS = ['review', 'feedback', 'reports', 'users', 'churches', 'library', 'ai', 'metrics', 'alerts'] as const;
type TabId = (typeof TAB_IDS)[number];
type QueueItem = WithId<AdminQueueItem>;

/** Runs one backend action at a time per screen section and reports failures. */
function useAct() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      toastError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, run };
}

function Badge({ tone = 'muted', children }: { tone?: 'muted' | 'good' | 'danger' | 'accent' | 'gold'; children: ReactNode }) {
  const cls = { muted: 'text-muted', good: 'text-good', danger: 'text-danger', accent: 'text-accent', gold: 'text-gold' }[tone];
  return <span className={cx('inline-flex items-center rounded-full border border-line bg-raised px-2 py-0.5 text-xs font-medium', cls)}>{children}</span>;
}

function ConfirmSheet({ open, title, children, confirmLabel, danger, busy, onConfirm, onClose }: { open: boolean; title: string; children: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="text-sm text-ink">{children}</div>
    </Sheet>
  );
}

export default function AdminPage() {
  const admin = useSession((s) => s.admin);
  if (!admin) {
    return (
      <>
        <PageHeader title="Admin" back />
        <EmptyState emoji="🔒" title="Administrators only" action={<Link className="font-semibold text-accent" to="/">Go home</Link>}>
          This area is for the people who look after the app.
        </EmptyState>
      </>
    );
  }
  return <AdminArea />;
}

function AdminArea() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabId = (TAB_IDS as readonly string[]).includes(raw ?? '') ? (raw as TabId) : 'review';
  const setTab = (id: TabId) => setParams({ tab: id }, { replace: true });

  const queue = useQuery<AdminQueueItem>(query(collection(db, 'adminQueue'), where('status', '==', 'open'), qLimit(300)), 'adminQueue:open');
  const sorted = useMemo(() => (queue ? [...queue].sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt)) : undefined), [queue]);
  const reviewItems = useMemo(() => sorted?.filter((q) => q.kind === 'review' || q.kind === 'unpublished'), [sorted]);
  const alertItems = useMemo(() => sorted?.filter((q) => q.kind === 'alert' || q.kind === 'report'), [sorted]);
  const wrote = useQuery<Feedback>(query(collection(db, 'feedback'), where('status', '==', 'open'), qLimit(200)), 'feedback:open');
  const broken = useQuery<BrokenScreen>(query(collection(db, 'brokenScreens'), where('status', '==', 'open'), qLimit(100)), 'brokenScreens:open');
  const messages = useMemo(() => (wrote ? [...wrote].sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt)) : undefined), [wrote]);
  const faults = useMemo(() => (broken ? [...broken].sort((a, b) => tsMillis(b.lastAt) - tsMillis(a.lastAt)) : undefined), [broken]);
  const count = (n: number | undefined) => (n ? ` (${n})` : '');

  return (
    <>
      <PageHeader title="Admin" back />
      <Tabs
        tabs={[
          { id: 'review', label: `Review${count(reviewItems?.length)}` },
          { id: 'feedback', label: `Feedback${count((messages?.length ?? 0) + (faults?.length ?? 0))}` },
          { id: 'reports', label: 'Reports' },
          { id: 'users', label: 'Users' },
          { id: 'churches', label: 'Churches' },
          { id: 'library', label: 'Library' },
          { id: 'ai', label: 'AI and translations' },
          { id: 'metrics', label: 'Metrics' },
          { id: 'alerts', label: `Alerts${count(alertItems?.length)}` },
        ]}
        value={tab}
        onChange={setTab}
      />
      <Page>
        {tab === 'review' && <ReviewTab items={reviewItems} />}
        {tab === 'feedback' && <FeedbackTab messages={messages} broken={faults} />}
        {tab === 'reports' && <ReportsTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'churches' && <ChurchesTab />}
        {tab === 'library' && <LibraryTab />}
        {tab === 'ai' && <AiTab />}
        {tab === 'metrics' && <MetricsTab />}
        {tab === 'alerts' && <AlertsTab items={alertItems} openReports={() => setTab('reports')} />}
      </Page>
    </>
  );
}

// ---------- review queue ----------

interface ReviewDoc {
  revision: number;
  stage: 'mechanical' | 'ai' | 'error' | 'human';
  verdict: string;
  categories?: string[];
  findings?: ReviewFinding[];
  summary?: string;
  model?: string | null;
  createdAt?: unknown;
}
type Decision = 'approve' | 'changes' | 'reject';

const DECISION_COPY: Record<Decision, { title: string; confirm: string; done: string; help: string }> = {
  approve: { title: 'Approve and publish?', confirm: 'Approve', done: 'Published to the library', help: 'This puts the devotional in the public library and tells the author.' },
  changes: { title: 'Request changes', confirm: 'Send to the author', done: 'Sent back to the author', help: 'The author sees your note and can edit and submit again.' },
  reject: { title: 'Reject this devotional', confirm: 'Reject', done: 'Rejected', help: 'The author sees your reason. Be specific and kind.' },
};

function ReviewTab({ items }: { items: QueueItem[] | undefined }) {
  const groups = useMemo(() => {
    const byPlan = new Map<string, QueueItem[]>();
    for (const it of items ?? []) {
      const key = it.planId ?? `queue:${it.id}`;
      byPlan.set(key, [...(byPlan.get(key) ?? []), it]);
    }
    return [...byPlan.values()];
  }, [items]);
  if (items === undefined) return <PageSpinner />;
  if (!groups.length) {
    return (
      <EmptyState emoji="✅" title="Nothing is waiting for review">
        Devotionals the AI reviewer flags, and ones unpublished after reports, show up here for a decision.
      </EmptyState>
    );
  }
  return (
    <ul className="space-y-4">
      {groups.map((g) => (
        <li key={g[0]!.id}>{g[0]!.planId ? <ReviewItem planId={g[0]!.planId} items={g} /> : <OrphanQueueItem item={g[0]!} />}</li>
      ))}
    </ul>
  );
}

function OrphanQueueItem({ item }: { item: QueueItem }) {
  const { busy, run } = useAct();
  return (
    <Card className="space-y-2">
      <p className="font-semibold text-ink">{item.title}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-muted">{item.detail}</p>
      <Button size="sm" className="h-9" variant="secondary" busy={busy === 'close'} onClick={() => void run('close', () => call('adminCloseQueueItem', { id: item.id }), 'Marked as done')}>
        Done
      </Button>
    </Card>
  );
}

function ReviewItem({ planId, items }: { planId: string; items: QueueItem[] }) {
  const plan = useDoc<Plan>(doc(db, 'plans', planId));
  const reviews = useQuery<ReviewDoc>(query(collection(db, 'plans', planId, 'reviews'), orderBy('createdAt', 'desc'), qLimit(6)), `reviews:${planId}`);
  const [showContent, setShowContent] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const { busy, run } = useAct();
  const first = items[0]!;

  if (plan === undefined) return <Card className="text-sm text-muted">Loading…</Card>;
  if (plan === null) {
    return (
      <Card className="space-y-2">
        <p className="font-semibold text-ink">{first.title}</p>
        <p className="text-sm text-muted">This devotional no longer exists.</p>
        <Button size="sm" className="h-9" variant="secondary" busy={busy === 'close'} onClick={() => void run('close', async () => void (await Promise.all(items.map((it) => call('adminCloseQueueItem', { id: it.id })))), 'Marked as done')}>
          Done
        </Button>
      </Card>
    );
  }
  // The same choice the backend makes when it approves: a pulled item goes back to its live revision.
  const revision = plan.status === 'unpublished' && plan.liveRevision !== null ? plan.liveRevision : plan.latestRevision;
  const copy = decision ? DECISION_COPY[decision] : null;
  const decide = async () => {
    if (!decision) return;
    const ok = await run('decide', () => call('adminReviewDecision', { planId, decision, reason: reason.trim() }), DECISION_COPY[decision].done);
    if (ok) {
      setDecision(null);
      setReason('');
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <EmojiBadge emoji={plan.emoji || '📖'} color={plan.color} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-base font-semibold text-ink">
            <Link to={`/plans/${planId}`} className="hover:text-accent hover:underline">
              {plan.title || 'Untitled'}
            </Link>
          </h2>
          <p className="text-sm text-muted">
            by {plan.authorName || 'Unknown'}
            {plan.churchName ? ` · ${plan.churchName}` : ''} · {plan.dayCount} {plan.dayCount === 1 ? 'day' : 'days'} · revision {revision}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone={plan.status === 'unpublished' ? 'danger' : 'accent'}>{plan.status.replace('_', ' ')}</Badge>
            {plan.reportCount > 0 && <Badge tone="danger">{plan.reportCount} {plan.reportCount === 1 ? 'report' : 'reports'}</Badge>}
            <Badge>queued {timeAgo(tsMillis(first.createdAt))}</Badge>
          </div>
        </div>
      </div>
      {plan.description && <p className="break-words text-sm text-ink">{plan.description}</p>}
      {items.map((it) => (
        <p key={it.id} className="break-words rounded-xl bg-raised px-3 py-2 text-sm text-ink">
          {it.detail || it.title}
        </p>
      ))}

      <div>
        <SectionTitle>Review reports</SectionTitle>
        {reviews === undefined ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : !reviews.length ? (
          <p className="text-sm text-muted">No review reports are stored for this devotional.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={r.verdict === 'pass' || r.verdict === 'approve' ? 'good' : r.verdict === 'flag' || r.verdict === 'error' || r.verdict === 'reject' ? 'danger' : 'gold'}>
                    {r.stage} · {r.verdict}
                  </Badge>
                  <Badge>revision {r.revision}</Badge>
                  {(r.categories ?? []).map((c) => (
                    <Badge key={c} tone="gold">
                      {c.replace(/_/g, ' ')}
                    </Badge>
                  ))}
                  <span className="text-xs text-muted">{r.createdAt ? timeAgo(tsMillis(r.createdAt)) : ''}</span>
                </div>
                {r.summary && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink">{r.summary}</p>}
                {(r.findings ?? []).length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {[...(r.findings ?? [])]
                      .sort((a, b) => a.day - b.day)
                      .map((f, i) => (
                        <li key={i} className="border-l-2 border-line pl-3 text-sm">
                          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <span className="font-semibold text-ink">{f.day > 0 ? `Day ${f.day}` : 'Whole devotional'}</span>
                            <Badge tone={f.severity === 'high' ? 'danger' : 'muted'}>{f.severity === 'high' ? 'high' : 'low'} severity</Badge>
                          </p>
                          {f.excerpt && <p className="mt-1 break-words italic text-muted">Excerpt: {f.excerpt}</p>}
                          <p className="mt-1 break-words text-ink">{f.issue}</p>
                        </li>
                      ))}
                  </ul>
                )}
                {r.model && <p className="mt-2 text-xs text-muted">Model: {r.model}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Button variant="ghost" size="sm" className="-ml-3 h-9" aria-expanded={showContent} onClick={() => setShowContent((v) => !v)}>
          {showContent ? 'Hide the content' : `Read the content (revision ${revision})`}
        </Button>
        {showContent && <RevisionContent planId={planId} revision={revision} />}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Button onClick={() => setDecision('approve')}>Approve</Button>
        <Button variant="secondary" onClick={() => setDecision('changes')}>
          Request changes
        </Button>
        <Button variant="danger" onClick={() => setDecision('reject')}>
          Reject
        </Button>
      </div>

      <Sheet
        open={Boolean(decision)}
        onClose={() => setDecision(null)}
        title={copy?.title ?? ''}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDecision(null)} disabled={busy === 'decide'}>
              Cancel
            </Button>
            <Button variant={decision === 'reject' ? 'danger' : 'primary'} busy={busy === 'decide'} disabled={decision !== 'approve' && !reason.trim()} onClick={() => void decide()}>
              {copy?.confirm}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-ink">
            “{plan.title}” by {plan.authorName || 'Unknown'}. {copy?.help}
          </p>
          <Field label={decision === 'approve' ? 'Note for the record (optional)' : 'Reason shown to the author'}>
            {(id) => <Textarea id={id} rows={4} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        </div>
      </Sheet>
    </Card>
  );
}

function RevisionContent({ planId, revision }: { planId: string; revision: number }) {
  const [state, setState] = useState<{ key: string; days: PlanDay[] | null; meta: { title?: string; description?: string } | null } | undefined>(undefined);
  const key = `${planId}/${revision}`;
  useEffect(() => {
    let live = true;
    const rev = doc(db, 'plans', planId, 'revisions', String(revision));
    Promise.all([getDoc(rev), getDocs(collection(rev, 'days'))]).then(
      ([r, d]) => {
        if (!live) return;
        const days = d.docs.map((x) => x.data() as PlanDay).sort((a, b) => a.n - b.n);
        setState({ key: `${planId}/${revision}`, days, meta: (r.data()?.meta as { title?: string; description?: string } | undefined) ?? null });
      },
      () => live && setState({ key: `${planId}/${revision}`, days: null, meta: null }),
    );
    return () => {
      live = false;
    };
  }, [planId, revision]);

  if (!state || state.key !== key) return <p className="py-3 text-sm text-muted">Loading…</p>;
  if (!state.days) return <p className="py-3 text-sm text-muted">This revision could not be loaded.</p>;
  if (!state.days.length) return <p className="py-3 text-sm text-muted">This revision has no days.</p>;
  return (
    <div className="mt-2 space-y-5 rounded-xl border border-line p-3">
      {state.meta?.title && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">As submitted</p>
          <p className="break-words font-semibold text-ink">{state.meta.title}</p>
          {state.meta.description && <p className="break-words text-sm text-muted">{state.meta.description}</p>}
        </div>
      )}
      {state.days.map((d) => (
        <section key={d.n} className="space-y-2">
          <h3 className="text-sm font-semibold text-ink">
            Day {d.n}
            {d.title ? `: ${d.title}` : ''}
          </h3>
          {(d.passages ?? []).length > 0 && (
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
              Reading:
              {d.passages.map((p) => (
                <RefChip key={p} refId={p} />
              ))}
            </p>
          )}
          {(d.blocks ?? []).map((b, i) => (
            <BlockView key={i} block={b} />
          ))}
        </section>
      ))}
    </div>
  );
}

function BlockView({ block: b }: { block: PlanBlock }) {
  const text = 'text' in b ? b.text : '';
  switch (b.type) {
    case 'scripture':
      return <Passage refId={b.ref} compact />;
    case 'heading':
      return <h4 className="break-words pt-1 text-[15px] font-semibold text-ink">{text}</h4>;
    case 'question':
      return (
        <p className="whitespace-pre-wrap break-words text-[15px] text-ink">
          <span className="font-medium text-accent">Question: </span>
          {text}
        </p>
      );
    case 'prayer':
      return (
        <p className="whitespace-pre-wrap break-words text-[15px] italic text-ink">
          <span className="font-medium not-italic text-accent">Prayer: </span>
          {text}
        </p>
      );
    case 'quote':
      return (
        <blockquote className="border-l-2 border-line pl-3 text-[15px] text-ink">
          <p className="whitespace-pre-wrap break-words">{text}</p>
          <footer className="mt-1 text-xs text-muted">Quote (not Scripture){b.source ? ` — ${b.source}` : ''}</footer>
        </blockquote>
      );
    default:
      return <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{text}</p>;
  }
}

// ---------- reports ----------

interface ReportRow extends Reported {
  id: string;
  targetType: ReportTargetType;
  targetPath: string;
  reason: string;
  createdAt: number;
  authorName: string;
}

/** The backend can delete these in place; other kinds are handled with the tools on the other tabs. */
const REMOVABLE: ReportTargetType[] = ['post', 'comment', 'prayer', 'announcement', 'meetup', 'encouragement'];

function targetLink(r: ReportRow): string | null {
  const p = r.targetPath.split('/');
  if (p[0] === 'posts' && p[1]) return `/post/${p[1]}`;
  if (p[0] === 'prayerRequests' && p[1]) return `/prayer/${p[1]}`;
  if (p[0] === 'plans' && p[1]) return `/plans/${p[1]}`;
  if (p[0] === 'users' && p[1]) return `/u/${p[1]}`;
  if (p[0] === 'groups' && p[2] === 'meetups') return `/groups/${p[1]}?tab=meetups`;
  if (p[0] === 'groups' && p[1]) return `/groups/${p[1]}`;
  // An encouragement leads to whoever sent it.
  if (p[0] === 'nudges' && p[1]) return `/u/${p[1].split('_')[0]}`;
  if (p[0] === 'churches' && p[1]) return `/churches/${p[1]}`;
  return null;
}

function ReportsTab() {
  const [rows, setRows] = useState<ReportRow[] | null | undefined>(undefined);
  const [removing, setRemoving] = useState<ReportRow | null>(null);
  const { busy, run } = useAct();
  const load = useCallback(async () => {
    try {
      const res = await call<Record<string, never>, { reports: ReportRow[] }>('listReports', {});
      setRows([...res.reports].sort((a, b) => b.createdAt - a.createdAt));
    } catch (e) {
      setRows(null);
      toastError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const resolve = async (r: ReportRow, remove: boolean) => {
    const ok = await run(`${remove ? 'rm' : 'ok'}:${r.id}`, () => call('resolveReport', { id: r.id, remove }), remove ? 'Removed and resolved' : 'Resolved');
    if (ok) {
      setRemoving(null);
      // Resolving closes every report about the same item.
      setRows((cur) => cur?.filter((x) => x.targetPath !== r.targetPath) ?? cur);
    }
  };

  if (rows === undefined) return <PageSpinner />;
  if (rows === null) {
    return <EmptyState emoji="⚠️" title="Reports could not be loaded" action={<Button onClick={() => { setRows(undefined); void load(); }}>Try again</Button>} />;
  }
  if (!rows.length) {
    return (
      <EmptyState emoji="📭" title="No open reports" action={<Button variant="secondary" onClick={() => { setRows(undefined); void load(); }}>Refresh</Button>}>
        When someone reports a post, comment, prayer request, meetup, encouragement, profile, group, church, or plan, it lands here.
      </EmptyState>
    );
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-muted">
          {rows.length} open {rows.length === 1 ? 'report' : 'reports'}
        </p>
        <Button variant="ghost" size="sm" className="h-9" onClick={() => { setRows(undefined); void load(); }}>
          Refresh
        </Button>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => {
          const link = targetLink(r);
          const canRemove = REMOVABLE.includes(r.targetType) && r.state !== 'gone';
          return (
            <li key={r.id}>
              <Card className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="accent">{r.targetType}</Badge>
                  {r.authorName && <span className="text-sm text-ink">by {r.authorName}</span>}
                  <span className="text-xs text-muted">{r.createdAt ? timeAgo(r.createdAt) : ''}</span>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">What was reported</p>
                  <ReportedText r={r} />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">Reason given</p>
                  <p className="whitespace-pre-wrap break-words text-[15px] text-ink">{r.reason}</p>
                </div>
                <p className="break-all text-xs text-muted">
                  Target: {r.targetPath}
                  {link && (
                    <>
                      {' · '}
                      <Link to={link} className="font-medium text-accent hover:underline">
                        Open
                      </Link>
                    </>
                  )}
                </p>
                {!REMOVABLE.includes(r.targetType) && <p className="text-xs text-muted">This kind of item is not removed from here. Use the Users, Churches, or Library tab to act on it, then resolve the report.</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" className="h-9" variant="secondary" busy={busy === `ok:${r.id}`} onClick={() => void resolve(r, false)}>
                    Resolve
                  </Button>
                  {canRemove && (
                    <Button size="sm" className="h-9" variant="danger" onClick={() => setRemoving(r)}>
                      Remove and resolve
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      <ConfirmSheet open={Boolean(removing)} title="Remove this and resolve?" confirmLabel="Remove and resolve" danger busy={Boolean(removing) && busy === `rm:${removing?.id}`} onClose={() => setRemoving(null)} onConfirm={() => removing && void resolve(removing, true)}>
        <p>The reported {removing?.targetType} will be deleted for everyone and every report about it closed. This cannot be undone.</p>
        {removing?.preview && <p className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-raised px-3 py-2">{removing.preview}</p>}
      </ConfirmSheet>
    </>
  );
}

// ---------- users ----------

interface LookedUpUser {
  uid: string;
  displayName: string;
  username: string;
  email: string | null;
  createdAt: string | null;
  lastSignIn: string | null;
  standing: { suspended?: boolean; suspendedFromPublishing?: boolean } | null;
  groups: number;
  totalSessions: number;
}

function UsersTab() {
  const [q, setQ] = useState('');
  const [searched, setSearched] = useState<string | null>(null);
  const [user, setUser] = useState<LookedUpUser | null>(null);
  const [confirm, setConfirm] = useState<'suspend' | 'rebuild' | null>(null);
  const { busy, run } = useAct();

  const lookup = async (text: string) => {
    const term = text.trim();
    if (!term) return;
    await run('lookup', async () => {
      const res = await call<{ query: string }, { user: LookedUpUser | null }>('adminLookupUser', { query: term });
      setUser(res.user);
      setSearched(term);
    });
  };
  const change = async (key: string, patch: { suspended?: boolean; suspendedFromPublishing?: boolean }, done: string) => {
    if (!user) return false;
    const ok = await run(key, () => call('adminSetUser', { uid: user.uid, ...patch }), done);
    if (ok) setUser((u) => (u ? { ...u, standing: { ...(u.standing ?? {}), ...patch } } : u));
    return ok;
  };
  const ent = user?.standing ?? {};
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'never');

  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(q);
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label="Find a person" hint="Email address, username, or user id.">
            {(id) => <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />}
          </Field>
        </div>
        <Button type="submit" busy={busy === 'lookup'} disabled={!q.trim()} className="mb-5">
          Look up
        </Button>
      </form>

      {searched === null ? (
        <EmptyState emoji="🔎" title="Look someone up">
          Suspend an account, stop someone publishing to the library, or rebuild their progress totals.
        </EmptyState>
      ) : !user ? (
        <EmptyState emoji="🤷" title="No one found">
          Nothing matches “{searched}”. Check the spelling, or try their email address.
        </EmptyState>
      ) : (
        <Card className="mt-4 space-y-3">
          <div>
            <h2 className="break-words text-base font-semibold text-ink">
              <Link to={`/u/${user.uid}`} className="hover:text-accent hover:underline">
                {user.displayName || 'No name'}
              </Link>
            </h2>
            <p className="break-all text-sm text-muted">
              {user.username ? `@${user.username} · ` : ''}
              {user.email ?? 'no email'}
            </p>
            <p className="break-all text-xs text-muted">User id: {user.uid}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ent.suspended && <Badge tone="danger">Suspended</Badge>}
              {ent.suspendedFromPublishing && <Badge tone="danger">Cannot publish</Badge>}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
            {(
              [
                ['Joined', fmt(user.createdAt)],
                ['Last sign-in', fmt(user.lastSignIn)],
                ['Groups', String(user.groups)],
                ['Sessions', String(user.totalSessions)],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="border-t border-line pt-3">
            <Toggle
              label="Suspend from publishing"
              description="They can still read, log, and take part in groups, but cannot submit to the public library."
              checked={Boolean(ent.suspendedFromPublishing)}
              disabled={busy !== null}
              onChange={(v) => void change('pub', { suspendedFromPublishing: v }, v ? 'Publishing turned off for this person' : 'Publishing allowed again')}
            />
            <div className="flex flex-wrap gap-2 pt-2">
              {ent.suspended ? (
                <Button variant="secondary" busy={busy === 'suspend'} onClick={() => void change('suspend', { suspended: false }, 'Account restored')}>
                  Lift suspension
                </Button>
              ) : (
                <Button variant="danger" onClick={() => setConfirm('suspend')}>
                  Suspend account
                </Button>
              )}
              <Button variant="secondary" onClick={() => setConfirm('rebuild')}>
                Rebuild progress
              </Button>
            </div>
          </div>
        </Card>
      )}

      <ConfirmSheet
        open={confirm === 'suspend'}
        title="Suspend this account?"
        confirmLabel="Suspend"
        danger
        busy={busy === 'suspend'}
        onClose={() => setConfirm(null)}
        onConfirm={() => void change('suspend', { suspended: true }, 'Account suspended').then((ok) => ok && setConfirm(null))}
      >
        {user?.displayName || 'This person'} will be signed out and unable to sign in until you lift the suspension. Their data is kept.
      </ConfirmSheet>
      <ConfirmSheet
        open={confirm === 'rebuild'}
        title="Rebuild progress?"
        confirmLabel="Rebuild"
        busy={busy === 'rebuild'}
        onClose={() => setConfirm(null)}
        onConfirm={() => user && void run('rebuild', () => call('adminRebuildUser', { uid: user.uid }), 'Progress rebuilt').then((ok) => ok && setConfirm(null))}
      >
        This recalculates {user?.displayName || 'this person'}’s progress totals from their saved sessions. Nothing they logged is changed. It can take a little while for a long history.
      </ConfirmSheet>
    </>
  );
}

// ---------- churches ----------

function ChurchesTab() {
  const churches = useQuery<Church>(query(collection(db, 'churches'), qLimit(300)), 'admin:churches');
  const [filter, setFilter] = useState('');
  const { busy, run } = useAct();
  const list = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return [...(churches ?? [])].filter((c) => !needle || `${c.name} ${c.city}`.toLowerCase().includes(needle)).sort((a, b) => Number(a.verified) - Number(b.verified) || (a.name ?? '').localeCompare(b.name ?? ''));
  }, [churches, filter]);
  if (churches === undefined) return <PageSpinner />;
  if (!churches.length) {
    return (
      <EmptyState emoji="⛪" title="No churches yet">
        Churches people create appear here so you can mark the ones you have confirmed as verified.
      </EmptyState>
    );
  }
  return (
    <>
      <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by name or city" aria-label="Filter churches" />
      {!list.length && <EmptyState emoji="🔎" title="Nothing matches" />}
      <ul className="mt-3 divide-y divide-line">
        {list.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-3">
            <EmojiBadge emoji={c.emoji || '⛪'} color={c.color} size={40} />
            <div className="min-w-0 flex-1">
              <Link to={`/churches/${c.id}`} className="block truncate font-medium text-ink hover:text-accent">
                {c.name}
              </Link>
              <p className="truncate text-xs text-muted">
                {[c.city, `${c.memberCount ?? 0} ${c.memberCount === 1 ? 'member' : 'members'}`, `${c.groupCount ?? 0} ${c.groupCount === 1 ? 'group' : 'groups'}`].filter(Boolean).join(' · ')}
              </p>
            </div>
            {c.verified && <Badge tone="good">Verified</Badge>}
            <Button
              size="sm"
              className="h-9 shrink-0"
              variant={c.verified ? 'secondary' : 'primary'}
              busy={busy === c.id}
              onClick={() => void run(c.id, () => call('adminVerifyChurch', { churchId: c.id, verified: !c.verified }), c.verified ? 'Verification removed' : 'Marked as verified')}
            >
              {c.verified ? 'Unverify' : 'Verify'}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- library ----------

function LibraryTab() {
  const plans = useQuery<Plan>(query(collection(db, 'plans'), where('scope', '==', 'public'), where('listed', '==', true), qLimit(300)), 'admin:library');
  const [filter, setFilter] = useState('');
  const [pulling, setPulling] = useState<WithId<Plan> | null>(null);
  const { busy, run } = useAct();
  const list = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return [...(plans ?? [])].filter((p) => !needle || `${p.title} ${p.authorName} ${p.churchName ?? ''}`.toLowerCase().includes(needle)).sort((a, b) => Number(b.featured) - Number(a.featured) || (a.title ?? '').localeCompare(b.title ?? ''));
  }, [plans, filter]);
  if (plans === undefined) return <PageSpinner />;
  if (!plans.length) {
    return (
      <EmptyState emoji="📚" title="The public library is empty">
        Devotionals that pass review are listed here. You can feature the best ones or take one down.
      </EmptyState>
    );
  }
  return (
    <>
      <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by title, author, or church" aria-label="Filter the library" />
      {!list.length && <EmptyState emoji="🔎" title="Nothing matches" />}
      <ul className="mt-3 divide-y divide-line">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
            <EmojiBadge emoji={p.emoji || '📖'} color={p.color} size={40} />
            <div className="min-w-0 flex-1 basis-48">
              <Link to={`/plans/${p.id}`} className="block truncate font-medium text-ink hover:text-accent">
                {p.title}
              </Link>
              <p className="truncate text-xs text-muted">
                {[p.authorName ? `by ${p.authorName}` : '', p.churchName ?? '', `${p.dayCount} ${p.dayCount === 1 ? 'day' : 'days'}`, `used by ${p.usedBy ?? 0}`].filter(Boolean).join(' · ')}
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
                {p.featured && <Badge tone="gold">Featured</Badge>}
                {p.reportCount > 0 && <Badge tone="danger">{p.reportCount} {p.reportCount === 1 ? 'report' : 'reports'}</Badge>}
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" className="h-9" variant={p.featured ? 'secondary' : 'primary'} busy={busy === `f:${p.id}`} onClick={() => void run(`f:${p.id}`, () => call('adminFeaturePlan', { planId: p.id, featured: !p.featured }), p.featured ? 'No longer featured' : 'Featured')}>
                {p.featured ? 'Unfeature' : 'Feature'}
              </Button>
              <Button size="sm" className="h-9" variant="ghost" onClick={() => setPulling(p)}>
                Unpublish
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmSheet
        open={Boolean(pulling)}
        title="Unpublish this devotional?"
        confirmLabel="Unpublish"
        danger
        busy={Boolean(pulling) && busy === `u:${pulling?.id}`}
        onClose={() => setPulling(null)}
        onConfirm={() => pulling && void run(`u:${pulling.id}`, () => call('unpublishPlan', { planId: pulling.id }), 'Unpublished').then((ok) => ok && setPulling(null))}
      >
        “{pulling?.title}” will be taken out of the public library and the author will be told.
      </ConfirmSheet>
    </>
  );
}

// ---------- AI and translations ----------

const usd = (n: number | undefined) => `$${(n ?? 0).toFixed(2)}`;
const emptyRow: RemoteTranslationConfig = { id: '', name: '', copyright: '', apiBibleId: '', offlineAllowed: false };

function AiTab() {
  const cfg = useDoc<Partial<AiConfig>>(doc(db, 'config', 'ai'));
  const tr = useDoc<{ remote?: RemoteTranslationConfig[] }>(doc(db, 'config', 'translations'));
  const usage = useDoc<{ month: string; used: number; day: string; usedToday: number; limit: number }>(doc(db, 'adminData', 'bibleUsage'));
  const [budget, setBudget] = useState<string | null>(null);
  const [turnOff, setTurnOff] = useState(false);
  const [editing, setEditing] = useState<{ index: number; row: RemoteTranslationConfig } | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const { busy, run } = useAct();

  const rows = tr?.remote ?? [];
  const enabled = cfg?.enabled !== false;
  const budgetText = budget ?? (cfg?.monthlyBudgetUsd !== undefined ? String(cfg.monthlyBudgetUsd) : '');
  const budgetNum = Number(budgetText);
  const budgetValid = budgetText.trim() !== '' && Number.isFinite(budgetNum) && budgetNum >= 0 && budgetNum <= 10_000;
  const over = cfg?.monthlyBudgetUsd !== undefined && (cfg.spentUsd ?? 0) >= cfg.monthlyBudgetUsd;

  const setEnabled = (v: boolean) => run('enabled', () => call('adminSetAiConfig', { enabled: v }), v ? 'AI features are on' : 'AI features are off');
  const saveRows = (next: RemoteTranslationConfig[], done: string) => run('translations', () => call('adminSetTranslations', { remote: next }), done);

  const row = editing?.row;
  const idClash = Boolean(row && rows.some((r, i) => i !== editing!.index && r.id === row.id));
  const rowError = !row ? null : !/^[A-Z0-9]{2,10}$/.test(row.id) ? 'The short code is 2 to 10 capital letters or digits, for example ESV.' : idClash ? 'Another translation already uses that code.' : !row.name.trim() ? 'Give the translation a name.' : !row.apiBibleId.trim() ? 'Enter the API.Bible id for this translation.' : null;
  const saveRow = async () => {
    if (!editing || rowError) return;
    const clean = { ...editing.row, name: editing.row.name.trim(), copyright: editing.row.copyright.trim(), apiBibleId: editing.row.apiBibleId.trim() };
    const next = editing.index < 0 ? [...rows, clean] : rows.map((r, i) => (i === editing.index ? clean : r));
    if (await saveRows(next, 'Translations saved')) setEditing(null);
  };

  if (cfg === undefined || tr === undefined) return <PageSpinner />;
  return (
    <>
      <SectionTitle>AI assistant and review</SectionTitle>
      <Card className="space-y-3">
        <Toggle
          label="AI features on"
          description="Off stops the assistant and the author's helper for everyone. Devotionals submitted while it is off are held for you."
          checked={enabled}
          disabled={busy !== null}
          onChange={(v) => (v ? void setEnabled(true) : setTurnOff(true))}
        />
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Spent this month (estimate)</dt>
            <dd className={cx('text-lg font-semibold', over ? 'text-danger' : 'text-ink')}>{usd(cfg?.spentUsd)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Monthly budget</dt>
            <dd className="text-lg font-semibold text-ink">{cfg?.monthlyBudgetUsd !== undefined ? usd(cfg.monthlyBudgetUsd) : 'Default'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Month</dt>
            <dd className="text-lg font-semibold text-ink">{cfg?.month || '—'}</dd>
          </div>
        </dl>
        {over && <p className="text-sm text-danger">The budget has been reached, so AI features are paused until next month or until you raise the budget.</p>}
        <form
          className="flex items-end gap-2 border-t border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (budgetValid) void run('budget', () => call('adminSetAiConfig', { monthlyBudgetUsd: budgetNum }), 'Budget saved').then((ok) => ok && setBudget(null));
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="Monthly budget in US dollars" hint="When the estimated spend passes this, AI features turn off for the rest of the month." error={budgetText && !budgetValid ? 'Enter an amount from 0 to 10000.' : null}>
              {(id) => <Input id={id} type="number" inputMode="decimal" min={0} max={10000} step="1" value={budgetText} onChange={(e) => setBudget(e.target.value)} />}
            </Field>
          </div>
          <Button type="submit" variant="secondary" className="mb-5" busy={busy === 'budget'} disabled={!budgetValid || budget === null}>
            Save
          </Button>
        </form>
      </Card>

      <SectionTitle
        action={
          <Button size="sm" className="h-9" variant="ghost" disabled={rows.length >= 20} onClick={() => setEditing({ index: -1, row: emptyRow })}>
            Add a translation
          </Button>
        }
      >
        Licensed translations
      </SectionTitle>
      <p className="mb-3 text-sm text-muted">
        These are served through API.Bible with the key held on the server. Add one only when you hold a licence for it, and paste the copyright notice exactly as the licence gives it. The four built-in public-domain translations are not listed here.
      </p>
      {usage && usage.month === new Date().toISOString().slice(0, 7) && (
        <Card className="mb-3 space-y-2">
          <p className="text-[15px] text-ink">
            <span className="font-semibold">{usage.used.toLocaleString()}</span> of {usage.limit.toLocaleString()} API.Bible requests used this month, {(usage.day === new Date().toISOString().slice(0, 10) ? usage.usedToday : 0).toLocaleString()} today.
          </p>
          <ProgressBar value={usage.used} max={usage.limit} label="API.Bible requests used this month" />
          <p className="text-xs text-muted">Each new chapter opened in a licensed translation is one request. When they run out, the built-in translations carry on. You will be told at 70% and 90%.</p>
        </Card>
      )}
      {!rows.length ? (
        <Card className="text-sm text-muted">No licensed translations are set up.</Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((r, i) => (
            <li key={`${r.id}:${i}`}>
              <Card className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{r.id}</span>
                  <span className="min-w-0 flex-1 truncate text-ink">{r.name}</span>
                  <Badge tone={r.offlineAllowed ? 'good' : 'muted'}>{r.offlineAllowed ? 'Offline allowed' : 'Online only'}</Badge>
                </div>
                <p className="break-all text-xs text-muted">API.Bible id: {r.apiBibleId}</p>
                {r.copyright && <p className="whitespace-pre-wrap break-words text-xs text-muted">{r.copyright}</p>}
                <div className="flex gap-2 pt-1">
                  <Button size="sm" className="h-9" variant="secondary" onClick={() => setEditing({ index: i, row: r })}>
                    Edit
                  </Button>
                  <Button size="sm" className="h-9 text-danger" variant="ghost" onClick={() => setRemoving(i)}>
                    Remove
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <ConfirmSheet open={turnOff} title="Turn AI features off?" confirmLabel="Turn off" danger busy={busy === 'enabled'} onClose={() => setTurnOff(false)} onConfirm={() => void setEnabled(false).then((ok) => ok && setTurnOff(false))}>
        The assistant stops answering for everyone straight away, and new public devotionals wait for you instead of the AI reviewer. You can turn it back on at any time.
      </ConfirmSheet>
      <ConfirmSheet
        open={removing !== null}
        title="Remove this translation?"
        confirmLabel="Remove"
        danger
        busy={busy === 'translations'}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing !== null && void saveRows(rows.filter((_, i) => i !== removing), 'Translation removed').then((ok) => ok && setRemoving(null))}
      >
        {removing !== null && rows[removing] ? `${rows[removing].name} (${rows[removing].id})` : 'This translation'} will no longer be offered. Readers who chose it fall back to a built-in translation.
      </ConfirmSheet>
      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing && editing.index < 0 ? 'Add a translation' : 'Edit translation'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy === 'translations'}>
              Cancel
            </Button>
            <Button busy={busy === 'translations'} disabled={Boolean(rowError)} onClick={() => void saveRow()}>
              Save
            </Button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-3">
            <Field label="Short code" hint="Shown in the reader, for example ESV.">
              {(id) => <Input id={id} value={editing.row.id} maxLength={10} autoCapitalize="characters" spellCheck={false} onChange={(e) => setEditing({ ...editing, row: { ...editing.row, id: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') } })} />}
            </Field>
            <Field label="Name">{(id) => <Input id={id} value={editing.row.name} maxLength={80} onChange={(e) => setEditing({ ...editing, row: { ...editing.row, name: e.target.value } })} />}</Field>
            <Field label="API.Bible id">{(id) => <Input id={id} value={editing.row.apiBibleId} maxLength={64} spellCheck={false} autoCapitalize="none" onChange={(e) => setEditing({ ...editing, row: { ...editing.row, apiBibleId: e.target.value } })} />}</Field>
            <Field label="Copyright notice" hint="Shown wherever this translation's text appears.">
              {(id) => <Textarea id={id} rows={4} maxLength={1000} value={editing.row.copyright} onChange={(e) => setEditing({ ...editing, row: { ...editing.row, copyright: e.target.value } })} />}
            </Field>
            <Toggle label="Offline download allowed" description="Turn on only if the licence permits storing the text on a reader's device." checked={editing.row.offlineAllowed} onChange={(v) => setEditing({ ...editing, row: { ...editing.row, offlineAllowed: v } })} />
            {rowError && (editing.row.id || editing.row.name || editing.row.apiBibleId) && (
              <p role="alert" className="text-xs text-danger">
                {rowError}
              </p>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
}

// ---------- metrics ----------

interface MetricsRow {
  day?: string;
  users?: number;
  groups?: number;
  churches?: number;
  sessionsDay?: number;
  sessionsWeek?: number;
  weeklyActive?: number;
  publicPlans?: number;
}
const METRIC_COLUMNS: { key: Exclude<keyof MetricsRow, 'day'>; label: string; short: string }[] = [
  { key: 'users', label: 'People', short: 'People' },
  { key: 'weeklyActive', label: 'Active this week', short: 'Active (7d)' },
  { key: 'sessionsDay', label: 'Sessions in the last day', short: 'Sessions (1d)' },
  { key: 'sessionsWeek', label: 'Sessions in the last week', short: 'Sessions (7d)' },
  { key: 'groups', label: 'Groups', short: 'Groups' },
  { key: 'churches', label: 'Churches', short: 'Churches' },
  { key: 'publicPlans', label: 'Public plans', short: 'Plans' },
];
const num = (n: number | undefined) => (typeof n === 'number' ? n.toLocaleString() : '—');

function MetricsTab() {
  const metrics = useDoc<{ latest?: MetricsRow }>(doc(db, 'adminData', 'metrics'));
  const days = useQuery<MetricsRow>(query(collection(db, 'adminData', 'metrics', 'days'), orderBy('day', 'desc'), qLimit(30)), 'admin:metricDays');
  if (metrics === undefined || days === undefined) return <PageSpinner />;
  const latest = metrics?.latest;
  if (!latest && !days.length) {
    return (
      <EmptyState emoji="📈" title="No numbers yet">
        A daily job counts people, groups, churches, and sessions. The first figures appear after it has run once.
      </EmptyState>
    );
  }
  return (
    <>
      {latest && (
        <>
          <p className="mb-3 text-sm text-muted">Totals only, counted once a day{latest.day ? `; last counted ${latest.day}` : ''}. Nothing here identifies a person.</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {METRIC_COLUMNS.map((c) => (
              <Card key={c.key} className="p-3">
                <dt className="text-xs text-muted">{c.label}</dt>
                <dd className="mt-0.5 text-2xl font-semibold tabular-nums text-ink">{num(latest[c.key])}</dd>
              </Card>
            ))}
          </dl>
        </>
      )}
      <SectionTitle>Last 30 days</SectionTitle>
      {!days.length ? (
        <p className="text-sm text-muted">No daily rows have been recorded yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[40rem] text-left text-sm tabular-nums">
            <caption className="sr-only">Daily totals for the last 30 days, newest first</caption>
            <thead className="bg-raised text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Day
                </th>
                {METRIC_COLUMNS.map((c) => (
                  <th key={c.key} scope="col" className="px-3 py-2 text-right font-medium">
                    {c.short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {days.map((d) => (
                <tr key={d.id}>
                  <th scope="row" className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                    {d.day ?? d.id}
                  </th>
                  {METRIC_COLUMNS.map((c) => (
                    <td key={c.key} className="px-3 py-2 text-right text-ink">
                      {num(d[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ---------- alerts ----------

function AlertsTab({ items, openReports }: { items: QueueItem[] | undefined; openReports: () => void }) {
  const { busy, run } = useAct();
  if (items === undefined) return <PageSpinner />;
  if (!items.length) {
    return (
      <EmptyState emoji="🔔" title="No open alerts">
        Notices for you appear here: new reports, the AI budget being reached, and anything else the app needs you to look at.
      </EmptyState>
    );
  }
  return (
    <ul className="space-y-3">
      {items.map((it) => {
        const planId = it.planId ?? (it.path?.startsWith('plans/') ? it.path.split('/')[1] : null);
        return (
          <li key={it.id}>
            <Card className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={it.kind === 'report' ? 'danger' : 'accent'}>{it.kind}</Badge>
                <span className="text-xs text-muted">{timeAgo(tsMillis(it.createdAt))}</span>
              </div>
              <p className="break-words font-semibold text-ink">{it.title}</p>
              {it.detail && <p className="whitespace-pre-wrap break-words text-sm text-ink">{it.detail}</p>}
              {it.path && <p className="break-all text-xs text-muted">About: {it.path}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" className="h-9" variant="secondary" busy={busy === it.id} onClick={() => void run(it.id, () => call('adminCloseQueueItem', { id: it.id }), 'Marked as done')}>
                  Done
                </Button>
                {it.kind === 'report' && (
                  <Button size="sm" className="h-9" variant="ghost" onClick={openReports}>
                    Open reports
                  </Button>
                )}
                {planId && (
                  <Link to={`/plans/${planId}`} className="inline-flex h-9 items-center rounded-full px-3 text-sm font-medium text-accent hover:bg-accent-soft">
                    Open the plan
                  </Link>
                )}
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
