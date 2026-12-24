import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AREAS, BRAND, FEEDBACK_KINDS, type BrokenScreen, type Feedback } from '@app/shared';
import { Button, Card, EmptyState, PageSpinner, SectionTitle, timeAgo, toastError } from '@/components/ui';
import { call, errorMessage } from '@/lib/firebase';
import type { WithId } from '@/lib/hooks';
import { tsMillis } from '@/lib/data';

const settle = (kind: 'feedback' | 'broken', id: string) => call('adminSettleFeedback', { kind, id, done: true });

function DoneButton({ kind, id, label }: { kind: 'feedback' | 'broken'; id: string; label: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      className="h-9"
      busy={busy}
      onClick={() => {
        setBusy(true);
        // Once it is settled the live list drops it, and this button with it.
        settle(kind, id).catch((e) => {
          toastError(errorMessage(e));
          setBusy(false);
        });
      }}
    >
      {label}
    </Button>
  );
}

/** What people wrote, and screens that broke for them, newest first. */
export function FeedbackTab({ messages, broken }: { messages: WithId<Feedback>[] | undefined; broken: WithId<BrokenScreen>[] | undefined }) {
  if (!messages || !broken) return <PageSpinner />;
  if (!messages.length && !broken.length) {
    return (
      <EmptyState emoji="💬" title="Nothing new">
        What people send with “Send feedback” appears here, and so does any screen that could not be shown to someone.
      </EmptyState>
    );
  }
  return (
    <div className="space-y-6">
      {broken.length > 0 && (
        <section aria-label="Broken screens">
          <SectionTitle>Broken screens</SectionTitle>
          <p className="mb-2 text-xs text-muted">Whose screen it was is not recorded. To have one looked into, pass on the lines in the box.</p>
          <ul className="space-y-3">
            {broken.map((b) => (
              <li key={b.id}>
                <Card className="space-y-2">
                  <p className="font-semibold text-ink">{b.count === 1 ? 'Once' : `${b.count} times`} · last {timeAgo(tsMillis(b.lastAt))}</p>
                  <p className="text-sm text-muted">{b.devices.join(' · ')}</p>
                  <p className="select-all whitespace-pre-wrap break-words rounded-xl bg-raised p-3 font-mono text-xs text-ink">{[b.screen, b.message, ...b.frames, `Version ${b.version}`].join('\n')}</p>
                  <DoneButton kind="broken" id={b.id} label="Mark as fixed" />
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
      {messages.length > 0 && (
        <section aria-label="What people wrote">
          <SectionTitle>What people wrote</SectionTitle>
          <ul className="space-y-3">
            {messages.map((m) => (
              <li key={m.id}>
                <Card className="space-y-2">
                  <p className="text-xs text-muted">{FEEDBACK_KINDS[m.kind]} · {AREAS[m.area]} · {timeAgo(tsMillis(m.createdAt))}</p>
                  <p className="whitespace-pre-wrap break-words text-[15px] text-ink">{m.text}</p>
                  <p className="text-sm text-muted"><Link to={`/u/${m.uid}`} className="font-medium text-ink hover:underline">{m.name}</Link> · {m.device}{m.screen && m.screen !== '/' ? ` · ${m.screen}` : ''} · version {m.version}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <DoneButton kind="feedback" id={m.id} label="Done" />
                    {m.replyTo && <a href={`mailto:${m.replyTo}?subject=${encodeURIComponent(`Your ${BRAND.name} feedback`)}`} className="inline-flex h-9 items-center rounded-full px-3 text-sm font-medium text-accent hover:bg-accent-soft">Write back</a>}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
