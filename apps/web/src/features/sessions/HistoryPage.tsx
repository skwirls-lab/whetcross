import { Link } from 'react-router-dom';
import { collection, limit, orderBy, query, where } from 'firebase/firestore';
import { SESSION_TYPE_LABEL, formatDuration, formatRange, formatRanges, parseRangeId, type Session, type VerseRange } from '@app/shared';
import { Button, EmptyState, PageSpinner } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { db } from '@/lib/firebase';
import { usePages } from '@/lib/data';
import { useKept, useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { reflectLink } from './QuickLogSheet';
import { openQuickLog } from './quickLogStore';

const PAGE = 40;

/** Everything I have logged, newest first. Tap an entry to edit or delete it. */
export default function HistoryPage() {
  const user = useSession((s) => s.user)!;
  const [pages, more] = usePages(`history:${user.uid}`);
  const loaded = useQuery<Session>(query(collection(db, 'sessions'), where('uid', '==', user.uid), orderBy('localDate', 'desc'), orderBy('createdAt', 'desc'), limit(pages * PAGE)), `history:${user.uid}:${pages}`);
  const sessions = useKept(loaded, `history:${user.uid}`);
  if (!sessions) return <PageSpinner />;
  const byDate = new Map<string, typeof sessions>();
  for (const s of sessions) byDate.set(s.localDate, [...(byDate.get(s.localDate) ?? []), s]);
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <>
      <PageHeader title="History" back actions={<Button size="sm" onClick={() => openQuickLog()}>Log time</Button>} />
      <Page>
        {!sessions.length ? (
          <EmptyState emoji="📓" title="Nothing logged yet" action={<Button onClick={() => openQuickLog()}>Log your first entry</Button>}>
            Every reading, sermon, devotional, or time of prayer you log shows up here.
          </EmptyState>
        ) : (
          <div className="space-y-5">
            {[...byDate.entries()].map(([date, list]) => (
              <section key={date}>
                <h2 className="mb-1 text-sm font-semibold text-muted">{label(date)}</h2>
                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                  {list.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => openQuickLog({ editId: s.id })} className="block w-full px-4 py-3 text-left hover:bg-raised" aria-label={`Edit ${s.title || SESSION_TYPE_LABEL[s.type]}`}>
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="font-medium text-ink">{s.title || SESSION_TYPE_LABEL[s.type]}</span>
                          <span className="shrink-0 text-sm text-muted">{s.durationSec ? formatDuration(s.durationSec) : ''}</span>
                        </span>
                        {s.passages.length > 0 && <span className="block text-sm font-medium text-accent">{formatRanges(s.passages.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null))}</span>}
                        {s.takeaway && <span className="mt-0.5 block text-sm text-muted">{s.takeaway}</span>}
                        <span className="mt-0.5 block text-xs text-muted">{s.groupIds.length || s.friends ? 'Shared' : 'Private'}{s.auto ? ' · logged from the reader' : ''}</span>
                      </button>
                      {s.passages[0] && parseRangeId(s.passages[0]) && (
                        <Link to={reflectLink(s.passages[0])} aria-label={`Reflect on ${formatRange(parseRangeId(s.passages[0])!)}`} className="-mt-1 flex min-h-9 items-center px-4 pb-2 text-sm font-medium text-accent hover:underline">
                          Reflect on this
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {sessions.length >= pages * PAGE && (
              <div className="flex justify-center">
                <Button variant="secondary" onClick={more}>Show more</Button>
              </div>
            )}
          </div>
        )}
      </Page>
    </>
  );
}
