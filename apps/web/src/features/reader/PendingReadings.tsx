import { toLocalDate } from '@app/shared';
import { Button, SectionTitle } from '@/components/ui';
import { useSession } from '@/lib/session';
import { describeReading, tracker, usePendingReadings } from './trackerStore';

/** Readings timed in the reader whose "Log this reading?" was closed without an answer. They wait here until logged or discarded. */
export function PendingReadings() {
  const list = usePendingReadings();
  const tz = useSession((s) => s.settings.timeZone);
  if (!list.length) return null;
  const today = toLocalDate(new Date(), tz);
  const when = (ms: number) => {
    const d = new Date(ms);
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return toLocalDate(d, tz) === today ? `Today, ${time}` : `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
  };
  return (
    <section aria-label="Readings to log">
      <SectionTitle>Not logged yet</SectionTitle>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {list.map(({ sum }) => {
          const what = `${Math.max(1, Math.round(sum.durationSec / 60))} min in ${describeReading(sum)}`;
          return (
            <li key={sum.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="min-w-0 flex-1 basis-40">
                <span className="block break-words font-medium text-ink">{what}</span>
                <span className="block text-sm text-muted">{when(sum.endedAt)}</span>
              </span>
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" className="h-9" aria-label={`Discard ${what}`} onClick={() => tracker.discardPending(sum.id)}>Discard</Button>
                <Button size="sm" className="h-9" aria-label={`Log ${what}`} onClick={() => tracker.logPending(sum.id)}>Log it</Button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
