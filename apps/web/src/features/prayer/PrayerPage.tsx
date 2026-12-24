import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { addDoc, collection, deleteDoc, doc, limit, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore';
import { create } from 'zustand';
import { LIMITS, type PrayerListItem } from '@app/shared';
import { Button, Card, Chip, EmptyState, Field, Menu, PageSpinner, Select, Sheet, Tabs, Textarea, Toggle, cx, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { db, errorMessage } from '@/lib/firebase';
import { useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openQuickLog } from '@/features/sessions/quickLogStore';
import { LinkedText } from '@/features/social/PostCard';
import { NewPrayerButton, PrayerCard, usePrayerCards, usePrayerIndexes } from './PrayerList';

type Tab = 'requests' | 'list' | 'time';
const TABS: { id: Tab; label: string }[] = [
  { id: 'requests', label: 'Requests' },
  { id: 'list', label: 'My list' },
  { id: 'time', label: 'Prayer time' },
];

export default function PrayerPage() {
  const user = useSession((s) => s.user);
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = raw === 'list' || raw === 'time' ? raw : 'requests';
  const setTab = (t: Tab) => setParams(t === 'requests' ? {} : { tab: t }, { replace: true });

  return (
    <>
      <PageHeader title="Prayer" actions={user && tab === 'requests' ? <NewPrayerButton /> : undefined} />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <Page>
        {!user ? (
          <EmptyState emoji="🙏" title="Prayer" action={<Link to="/signin" className="font-medium text-accent">Sign in</Link>}>
            Keep a private prayer list, pray with your group, and set aside time to pray.
          </EmptyState>
        ) : tab === 'requests' ? (
          <Requests uid={user.uid} />
        ) : tab === 'list' ? (
          <MyList uid={user.uid} />
        ) : (
          <PrayerTime uid={user.uid} />
        )}
      </Page>
    </>
  );
}

// ---------- requests shared with me ----------

type Filter = 'all' | 'mine' | 'answered';

function Requests({ uid }: { uid: string }) {
  const churchIds = useSession((s) => s.memberIndex.churchIds) ?? [];
  const [filter, setFilter] = useState<Filter>('all');
  // My feed holds everything from my groups and friends plus my own; church requests are listed per church.
  const paths = useMemo(() => [`users/${uid}/prayerFeed`, ...churchIds.map((c) => `churches/${c}/prayers`)], [uid, churchIds.join('|')]);
  const entries = usePrayerIndexes(paths, 60);
  const { cards, loading } = usePrayerCards(entries);
  const uidMine = (c: (typeof cards)[number]) => c.entry.mine === true || c.request.authorUid === uid;
  // "All" is everything still open, then what has been answered; archived requests only show under "Mine".
  const rank = (c: (typeof cards)[number]) => (c.request.status === 'active' ? 0 : 1);
  const shown = cards
    .filter((c) => (filter === 'mine' ? uidMine(c) : filter === 'answered' ? c.request.status === 'answered' : c.request.status !== 'archived'))
    .sort((x, y) => (filter === 'all' ? rank(x) - rank(y) : 0));

  if (loading && !cards.length) return <PageSpinner />;
  if (!cards.length) {
    return (
      <EmptyState emoji="🙏" title="No prayer requests yet" action={<NewPrayerButton />}>
        Requests from your groups, your church, and your friends appear here, along with your own. You can also keep things to pray about privately in <Link to="/prayer?tab=list" className="font-medium text-accent">My list</Link>.
      </EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="Show">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')}>All</Chip>
        <Chip active={filter === 'mine'} onClick={() => setFilter('mine')}>Mine</Chip>
        <Chip active={filter === 'answered'} onClick={() => setFilter('answered')}>Answered</Chip>
      </div>
      {!shown.length && (
        <p className="py-8 text-center text-sm text-muted">
          {filter === 'mine' ? 'You have not asked for prayer yet.' : filter === 'answered' ? 'Answered prayers will be gathered here.' : 'Nothing to show right now.'}
        </p>
      )}
      {shown.map((c) => (
        <PrayerCard key={c.request.id} request={c.request} mine={uidMine(c)} />
      ))}
    </div>
  );
}

// ---------- my private list ----------

const REMIND_LABEL: Record<PrayerListItem['remind'], string> = { none: 'No reminder', daily: 'Remind me daily', weekly: 'Remind me weekly' };

function useMyList(uid: string) {
  return useQuery<PrayerListItem>(query(collection(db, `users/${uid}/prayerList`), orderBy('createdAt', 'desc'), limit(200)), `prayerList:${uid}`);
}

function MyList({ uid }: { uid: string }) {
  const items = useMyList(uid);
  const col = collection(db, `users/${uid}/prayerList`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string; remind: PrayerListItem['remind'] } | null>(null);
  const [deleting, setDeleting] = useState<WithId<PrayerListItem> | null>(null);

  const guard = async (run: () => Promise<unknown>) => {
    try {
      await run();
      return true;
    } catch (e) {
      toastError(errorMessage(e));
      return false;
    }
  };
  const add = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    if (await guard(() => addDoc(col, { text: body, requestId: null, remind: 'none', done: false, createdAt: serverTimestamp() }))) setText('');
    setBusy(false);
  };
  const saveEdit = async () => {
    if (!editing?.text.trim()) return;
    if (await guard(() => updateDoc(doc(col, editing.id), { text: editing.text.trim(), remind: editing.remind }))) setEditing(null);
  };

  if (items === undefined) return <PageSpinner />;
  const open = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);

  const row = (i: WithId<PrayerListItem>) => (
    <li key={i.id} className="flex items-start gap-3 py-3">
      <input
        type="checkbox"
        checked={i.done}
        aria-label={i.done ? `Mark as not done: ${i.text.slice(0, 60)}` : `Mark as done: ${i.text.slice(0, 60)}`}
        onChange={() => void guard(() => updateDoc(doc(col, i.id), { done: !i.done }))}
        className="mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]"
      />
      <div className="min-w-0 flex-1">
        <LinkedText text={i.text} className={cx('text-[15px]', i.done ? 'text-muted line-through' : 'text-ink')} />
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
          {i.remind !== 'none' && !i.done && <span>🔔 {i.remind === 'daily' ? 'Daily' : 'Weekly'}</span>}
          {i.requestId && <Link to={`/prayer/${i.requestId}`} className="font-medium text-accent hover:underline">Open the request</Link>}
        </p>
      </div>
      <Menu
        label="Item options"
        items={[
          { label: 'Edit', onSelect: () => setEditing({ id: i.id, text: i.text, remind: i.remind }) },
          { label: i.done ? 'Mark as not done' : 'Mark as done', onSelect: () => void guard(() => updateDoc(doc(col, i.id), { done: !i.done })) },
          { label: 'Delete', danger: true, onSelect: () => setDeleting(i) },
        ]}
      />
    </li>
  );

  return (
    <div>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Textarea aria-label="Something to pray about" placeholder="Something to pray about…" rows={1} maxLength={LIMITS.prayerTextMax} value={text} onChange={(e) => setText(e.target.value)} className="min-h-10" />
        <Button type="submit" busy={busy} disabled={!text.trim()}>Add</Button>
      </form>
      <p className="mt-1 text-xs text-muted">🔒 Only you can see this list.</p>

      {!items.length ? (
        <EmptyState emoji="📝" title="Your prayer list is empty">Write down people and things you want to keep praying for. You can also add a shared request to this list from its page.</EmptyState>
      ) : (
        <>
          {open.length > 0 ? <ul className="mt-3 divide-y divide-line">{open.map(row)}</ul> : <p className="py-8 text-center text-sm text-muted">Everything here is marked done.</p>}
          {done.length > 0 && (
            <details className="mt-4">
              <summary className="flex min-h-9 cursor-pointer items-center text-xs font-semibold uppercase tracking-wider text-muted">Done ({done.length})</summary>
              <ul className="divide-y divide-line">{done.map(row)}</ul>
            </details>
          )}
          {open.length > 0 && (
            <div className="mt-6 flex justify-center">
              <Link to="/prayer?tab=time" className="text-sm font-medium text-accent hover:underline">Pray through this list →</Link>
            </div>
          )}
        </>
      )}

      <Sheet open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit item" footer={<Button block disabled={!editing?.text.trim()} onClick={saveEdit}>Save</Button>}>
        {editing && (
          <div className="space-y-4">
            <Field label="What to pray about">
              {(id) => <Textarea id={id} rows={4} maxLength={LIMITS.prayerTextMax} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />}
            </Field>
            <Field label="Reminder" hint="A gentle nudge at your usual reminder time. Weekly reminders come on the weekday you added the item.">
              {(id) => (
                <Select id={id} value={editing.remind} onChange={(e) => setEditing({ ...editing, remind: e.target.value as PrayerListItem['remind'] })}>
                  {(['none', 'daily', 'weekly'] as const).map((r) => (
                    <option key={r} value={r}>{REMIND_LABEL[r]}</option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        )}
      </Sheet>

      <Sheet
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete this item?"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setDeleting(null)}>Keep it</Button>
            <Button
              variant="danger"
              block
              onClick={async () => {
                if (deleting && (await guard(() => deleteDoc(doc(col, deleting.id))))) setDeleting(null);
              }}
            >
              Delete
            </Button>
          </div>
        }
      >
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-[15px] text-ink">{deleting?.text}</p>
        {deleting?.requestId && <p className="mt-2 text-xs text-muted">This only removes it from your list. The shared request stays where it is.</p>}
      </Sheet>
    </div>
  );
}

// ---------- prayer time ----------

interface TimerState {
  /** When the first stretch began; null before the timer has been started. */
  startedAt: number | null;
  /** Milliseconds counted in earlier stretches. */
  banked: number;
  /** When the current stretch began; null while paused. */
  runningSince: number | null;
  guided: boolean;
  step: number;
}
const IDLE: TimerState = { startedAt: null, banked: 0, runningSince: null, guided: false, step: 0 };
/** Kept outside the component so the timer keeps going while the person looks at another screen. */
const useTimer = create<TimerState>(() => IDLE);
const elapsedMs = (t: TimerState) => t.banked + (t.runningSince ? Date.now() - t.runningSince : 0);
const MAX_SECONDS = 8 * 3600;

function clock(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function PrayerTime({ uid }: { uid: string }) {
  const t = useTimer();
  const items = useMyList(uid);
  const open = useMemo(() => (items ?? []).filter((i) => !i.done).reverse(), [items]);
  const [, tick] = useState(0);
  const running = t.runningSince !== null;
  const started = t.startedAt !== null;

  useEffect(() => {
    if (!running) return;
    const h = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(h);
  }, [running]);

  const seconds = Math.min(MAX_SECONDS, Math.floor(elapsedMs(t) / 1000));
  const step = Math.min(t.step, Math.max(0, open.length - 1));
  const current = open[step];

  const start = () => useTimer.setState((s) => ({ startedAt: s.startedAt ?? Date.now(), runningSince: Date.now() }));
  const pause = () => useTimer.setState((s) => ({ banked: elapsedMs(s), runningSince: null }));
  const finish = () => {
    const s = useTimer.getState();
    const endedAt = Date.now();
    useTimer.setState({ banked: elapsedMs(s), runningSince: null });
    openQuickLog({
      type: 'prayer',
      source: 'none',
      durationSec: Math.min(MAX_SECONDS, Math.round(elapsedMs(s) / 1000)),
      startedAt: s.startedAt,
      endedAt,
      title: 'Prayer',
      // Saved: this time of prayer is over. Closing the sheet leaves it paused here, with its time.
      onDone: () => useTimer.setState({ ...IDLE, guided: useTimer.getState().guided }),
    });
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-5 py-8 text-center">
        <p className="text-sm text-muted">{!started ? 'Set aside a few minutes to pray.' : running ? 'Praying…' : 'Paused'}</p>
        <p role="timer" aria-label={`${Math.floor(seconds / 60)} minutes ${seconds % 60} seconds`} className="text-6xl font-semibold tabular-nums text-ink">
          {clock(seconds)}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {running ? (
            <Button size="lg" variant="secondary" onClick={pause}>Pause</Button>
          ) : (
            <Button size="lg" onClick={start}>{started ? 'Resume' : 'Start'}</Button>
          )}
          {started && <Button size="lg" variant={running ? 'primary' : 'secondary'} onClick={finish}>Finish</Button>}
        </div>
        {started && !running && (
          <button className="min-h-9 text-sm text-muted underline hover:text-ink" onClick={() => useTimer.setState({ ...IDLE, guided: t.guided })}>
            Start over without saving
          </button>
        )}
      </Card>

      <Card>
        <Toggle label="Go through my list" description="Shows the items on your prayer list one at a time while you pray." checked={t.guided} onChange={(guided) => useTimer.setState({ guided, step: 0 })} />
        {t.guided &&
          (items === undefined ? (
            <PageSpinner />
          ) : !current ? (
            <p className="py-3 text-sm text-muted">
              Your list has nothing waiting. <Link to="/prayer?tab=list" className="font-medium text-accent">Add something to pray about</Link>.
            </p>
          ) : (
            <div className="mt-2 space-y-3 border-t border-line pt-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted" aria-live="polite">{step + 1} of {open.length}</p>
              <LinkedText text={current.text} className="text-lg leading-relaxed text-ink" />
              {current.requestId && <Link to={`/prayer/${current.requestId}`} className="inline-block text-sm font-medium text-accent hover:underline">Open the request</Link>}
              <div className="flex items-center justify-between gap-2">
                <Button variant="ghost" disabled={step === 0} onClick={() => useTimer.setState({ step: step - 1 })}>← Previous</Button>
                <Button variant="secondary" disabled={step >= open.length - 1} onClick={() => useTimer.setState({ step: step + 1 })}>Next →</Button>
              </div>
            </div>
          ))}
      </Card>
      <p className="text-center text-xs text-muted">When you finish, this is saved as a prayer session. You choose whether anyone else sees it.</p>
    </div>
  );
}
