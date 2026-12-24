import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Timestamp, collection, doc, orderBy, query, where } from 'firebase/firestore';
import { LIMITS, type Meetup, type MeetupKind, type MeetupRsvp, type RsvpStatus } from '@app/shared';
import { Avatar, Button, Card, Chip, EmptyState, Field, Input, Menu, PageSpinner, SectionTitle, Sheet, Textarea, cx, toast, toastError } from '@/components/ui';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis } from '@/lib/data';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openReport } from '@/features/social/reportStore';

const HOUR = 3600_000;
/** A meetup stays in the "coming up" list for a while after it starts, so people arriving can still find it. */
const STILL_ON_MS = 3 * HOUR;

/** "Today", "Tomorrow", or "Thu, Mar 5", then the time, all in the reader's own time zone. */
export function meetupWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const dayOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayOf(d) - dayOf(new Date(now))) / 86400_000);
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
  return `${day} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** The value a `datetime-local` input shows for a moment in time, in the device's zone. */
export function toInputValue(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Tomorrow evening at seven: a sensible place to start when planning something. */
function defaultStart(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(19, 0, 0, 0);
  return toInputValue(d.getTime());
}

/** Meetups from a few hours ago onward, soonest first. The key changes each hour so a finished one drops away. */
function useUpcoming(gid: string) {
  const hour = Math.floor(Date.now() / HOUR);
  const q = useMemo(() => query(collection(db, 'groups', gid, 'meetups'), where('startsAt', '>=', Timestamp.fromMillis(hour * HOUR - STILL_ON_MS)), orderBy('startsAt', 'asc')), [gid, hour]);
  return useQuery<Meetup>(q, `meetups:${gid}:${hour}`);
}

// ----- planning and changing -----

interface Draft {
  id?: string;
  title: string;
  kind: MeetupKind;
  place: string;
  note: string;
  at: string;
}

function MeetupSheet({ gid, editing, onClose }: { gid: string; editing: WithId<Meetup> | 'new' | null; onClose: () => void }) {
  const [d, setD] = useState<Draft>({ title: '', kind: 'in_person', place: '', note: '', at: defaultStart() });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!editing) return;
    setD(editing === 'new' ? { title: '', kind: 'in_person', place: '', note: '', at: defaultStart() } : { id: editing.id, title: editing.title, kind: editing.kind, place: editing.place, note: editing.note, at: toInputValue(tsMillis(editing.startsAt)) });
  }, [editing]);
  if (!editing) return null;

  const at = d.at ? new Date(d.at) : null;
  const validTime = Boolean(at && !Number.isNaN(at.getTime()));
  const past = validTime && at!.getTime() < Date.now() - 5 * 60_000;
  const canSave = d.title.trim().length >= 2 && validTime && !past;

  const save = async () => {
    setBusy(true);
    try {
      const body = { groupId: gid, title: d.title.trim(), kind: d.kind, place: d.kind === 'in_app' ? '' : d.place.trim(), note: d.note.trim(), startsAt: at!.toISOString() };
      if (d.id) await call('updateMeetup', { ...body, meetupId: d.id });
      else await call('createMeetup', body);
      toast(d.id ? 'Meetup updated.' : 'Meetup planned. Your group has been told.');
      onClose();
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={d.id ? 'Change this meetup' : 'Plan a meetup'} footer={<Button block busy={busy} disabled={!canSave} onClick={save}>{d.id ? 'Save changes' : 'Plan it'}</Button>}>
      <div className="space-y-4">
        <Field label="What is it?">{(id) => <Input id={id} value={d.title} maxLength={LIMITS.meetupTitleMax} placeholder="For example: Thursday Bible study" onChange={(e) => setD({ ...d, title: e.target.value })} />}</Field>
        <div>
          <p className="mb-2 text-sm font-medium text-ink">Where?</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Where">
            <Chip active={d.kind === 'in_person'} onClick={() => setD({ ...d, kind: 'in_person' })}>📍 In person</Chip>
            <Chip active={d.kind === 'in_app'} onClick={() => setD({ ...d, kind: 'in_app' })}>📖 Together in the app</Chip>
          </div>
          <p className="mt-2 text-xs text-muted">{d.kind === 'in_app' ? 'A set time when everyone opens the app to read or pray, wherever they are.' : 'A place to gather face to face.'}</p>
        </div>
        {d.kind === 'in_person' && (
          <Field label="Place" hint="Optional. An address, a room, or “my place”.">{(id) => <Input id={id} value={d.place} maxLength={LIMITS.meetupPlaceMax} onChange={(e) => setD({ ...d, place: e.target.value })} />}</Field>
        )}
        <Field label="When?" hint="In your own time zone. Everyone sees it in theirs." error={past ? 'That time has already passed.' : null}>
          {(id) => <Input id={id} type="datetime-local" value={d.at} onChange={(e) => setD({ ...d, at: e.target.value })} />}
        </Field>
        <Field label="Anything else?" hint="Optional. What to read beforehand, what to bring.">
          {(id) => <Textarea id={id} rows={3} value={d.note} maxLength={LIMITS.meetupNoteMax} onChange={(e) => setD({ ...d, note: e.target.value })} />}
        </Field>
      </div>
    </Sheet>
  );
}

// ----- who is coming -----

function ReplySheet({ gid, meetup, onClose }: { gid: string; meetup: WithId<Meetup> | null; onClose: () => void }) {
  const replies = useQuery<MeetupRsvp>(meetup ? collection(db, 'groups', gid, 'meetups', meetup.id, 'rsvps') : null, `rsvps:${gid}:${meetup?.id}`);
  if (!meetup) return null;
  const list = (status: RsvpStatus) => (replies ?? []).filter((r) => r.status === status).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const section = (title: string, people: WithId<MeetupRsvp>[]) =>
    people.length > 0 && (
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{title} · {people.length}</h3>
        <ul className="space-y-2" aria-label={title}>
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <Avatar name={p.displayName} photo={p.photoURL} size={32} />
              <Link to={`/u/${p.id}`} className="truncate text-[15px] text-ink hover:underline">{p.displayName}</Link>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <Sheet open onClose={onClose} title={meetup.title}>
      {!replies ? (
        <PageSpinner />
      ) : replies.length === 0 ? (
        <p className="text-sm text-muted">Nobody has answered yet.</p>
      ) : (
        <div className="space-y-5">
          {section('Going', list('going'))}
          {section('Can’t make it', list('no'))}
        </div>
      )}
    </Sheet>
  );
}

// ----- one meetup -----

function MeetupCard({ gid, meetup, canLead, onEdit, onWho }: { gid: string; meetup: WithId<Meetup>; canLead: boolean; onEdit: () => void; onWho: () => void }) {
  const user = useSession((s) => s.user);
  const mine = useDoc<MeetupRsvp>(user ? doc(db, 'groups', gid, 'meetups', meetup.id, 'rsvps', user.uid) : null);
  // Shown at once; the stored reply catches up a moment later.
  const [chosen, setChosen] = useState<RsvpStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const status = chosen !== undefined ? chosen : (mine?.status ?? null);
  const starts = tsMillis(meetup.startsAt);
  const started = starts <= Date.now();
  const canChange = canLead || meetup.createdBy === user?.uid;

  const reply = async (next: RsvpStatus) => {
    const value = status === next ? null : next;
    setChosen(value);
    setBusy(true);
    try {
      await call('rsvpMeetup', { groupId: gid, meetupId: meetup.id, status: value });
    } catch (e) {
      setChosen(undefined);
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      await call('cancelMeetup', { groupId: gid, meetupId: meetup.id });
      toast('Meetup cancelled.');
    } catch (e) {
      toastError(errorMessage(e));
      setBusy(false);
    }
  };

  // The counts on the meetup lag my own tap by a moment, so my own reply is folded in here.
  const stored = mine?.status ?? null;
  const going = Math.max(0, meetup.goingCount + (status === 'going' ? 1 : 0) - (stored === 'going' ? 1 : 0));
  const no = Math.max(0, meetup.noCount + (status === 'no' ? 1 : 0) - (stored === 'no' ? 1 : 0));

  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-xl">{meetup.kind === 'in_app' ? '📖' : '📍'}</span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold text-ink">{meetup.title}</h3>
          <p className="text-[15px] text-ink">
            {meetupWhen(starts)}
            {started && <span className="text-muted"> · started</span>}
          </p>
          <p className="break-words text-sm text-muted">{meetup.kind === 'in_app' ? 'Together in the app' : meetup.place || 'In person'}</p>
        </div>
        <Menu
          label={`Options for ${meetup.title}`}
          items={[
            ...(canChange ? [{ label: 'Change', onSelect: onEdit }, { label: 'Cancel meetup', danger: true, onSelect: () => setConfirming(true) }] : []),
            ...(meetup.createdBy !== user?.uid ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'meetup', targetPath: `groups/${gid}/meetups/${meetup.id}`, groupId: gid }) }] : []),
          ]}
        />
      </div>
      {meetup.note && <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{meetup.note}</p>}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Your answer for ${meetup.title}`}>
        <Button size="sm" variant={status === 'going' ? 'primary' : 'secondary'} className="h-9" aria-pressed={status === 'going'} disabled={busy} onClick={() => void reply('going')}>
          <span aria-hidden>✓</span> Going
        </Button>
        <Button size="sm" variant={status === 'no' ? 'primary' : 'secondary'} className="h-9" aria-pressed={status === 'no'} disabled={busy} onClick={() => void reply('no')}>
          Can’t make it
        </Button>
        <button type="button" onClick={onWho} className={cx('ml-auto min-h-9 rounded-lg px-1 text-sm text-muted hover:text-accent')}>
          {going} going{no > 0 ? ` · ${no} can’t` : ''}
        </button>
      </div>
      <p className="text-xs text-muted">Planned by {meetup.createdByName}</p>
      <Sheet open={confirming} onClose={() => setConfirming(false)} title="Cancel this meetup?" footer={<Button block variant="danger" busy={busy} onClick={cancel}>Cancel meetup</Button>}>
        <p className="text-[15px] text-ink">“{meetup.title}” will be removed, and everyone who said they were going will be told.</p>
      </Sheet>
    </Card>
  );
}

// ----- the tab, and the next one on the feed -----

export function MeetupsTab({ gid, canLead }: { gid: string; canLead: boolean }) {
  const meetups = useUpcoming(gid);
  const [editing, setEditing] = useState<WithId<Meetup> | 'new' | null>(null);
  const [who, setWho] = useState<WithId<Meetup> | null>(null);
  return (
    <div className="space-y-3">
      <Button block variant="secondary" onClick={() => setEditing('new')}>
        <span aria-hidden>📅</span> Plan a meetup
      </Button>
      {!meetups ? (
        <PageSpinner />
      ) : meetups.length === 0 ? (
        <EmptyState emoji="📅" title="Nothing planned yet">Plan a time to gather in person, or a set time to read or pray together in the app. Everyone in the group can say whether they are coming, and gets a reminder beforehand.</EmptyState>
      ) : (
        <>
          <SectionTitle>Coming up</SectionTitle>
          <ul className="space-y-3" aria-label="Meetups coming up">
            {meetups.map((m) => (
              <li key={m.id}>
                <MeetupCard gid={gid} meetup={m} canLead={canLead} onEdit={() => setEditing(m)} onWho={() => setWho(m)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <MeetupSheet gid={gid} editing={editing} onClose={() => setEditing(null)} />
      <ReplySheet gid={gid} meetup={who} onClose={() => setWho(null)} />
    </div>
  );
}

/** The soonest meetup, shown at the top of the group's feed so nobody has to go looking for it. */
export function NextMeetup({ gid, onOpen }: { gid: string; onOpen: () => void }) {
  const next = useUpcoming(gid)?.[0];
  if (!next) return null;
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-left hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
      <span aria-hidden className="text-2xl">📅</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{next.title}</span>
        <span className="block truncate text-sm text-muted">
          {meetupWhen(tsMillis(next.startsAt))} · {next.goingCount} going
        </span>
      </span>
      <span aria-hidden className="text-muted">›</span>
    </button>
  );
}
