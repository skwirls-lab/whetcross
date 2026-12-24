import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, query, where } from 'firebase/firestore';
import { toLocalDate, type Group, type GroupDay, type GroupMember, type GroupMemberDay } from '@app/shared';
import { Avatar, Button, Card, SectionTitle, cx } from '@/components/ui';
import { db } from '@/lib/firebase';
import { useDocs, useMyGroups } from '@/lib/data';
import { useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { isOpen } from './Accountability';
import { shareInvite, useInviteCode } from './invites';
import { NudgeSheet, type NudgeTarget } from './NudgeSheet';

const COUNTS_SHOWN = 4;

/**
 * The first thing on Home after one's own day: have my people been in the Word today? A group with open
 * accountability shows each person, one tap from a word of encouragement. Any other group shows only how many.
 */
export function PeopleToday() {
  const ids = useSession((s) => s.memberIndex.groupIds);
  const groups = useMyGroups();
  const open = groups.filter(isOpen);
  const rest = groups.filter((g) => !isOpen(g));
  if (!ids.length) return <StartWithSomeone />;
  if (!groups.length) return <Card className="h-28 animate-pulse" aria-hidden />;
  return (
    <section aria-label="Your people today">
      <SectionTitle action={<Link to="/groups" className="text-sm font-medium text-accent">All groups</Link>}>Your people today</SectionTitle>
      <div className="space-y-2">
        {open.map((g) => <OpenGroupToday key={g.id} group={g} />)}
        {rest.length > 0 && <GroupCounts groups={rest.slice(0, COUNTS_SHOWN)} />}
      </div>
    </section>
  );
}

function StartWithSomeone() {
  return (
    <Card role="region" aria-label="Your people today" className="flex flex-wrap items-center gap-3">
      <span aria-hidden className="text-3xl">🤝</span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold text-ink">Who are you reading with?</p>
        <p className="text-sm text-muted">Invite one person, and you will each see when the other has been in the Word.</p>
      </div>
      <Link to="/groups?new=partner" className="inline-flex h-10 items-center rounded-full bg-accent px-4 text-[15px] font-medium text-accent-ink hover:opacity-90">Invite a partner</Link>
    </Card>
  );
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function OpenGroupToday({ group }: { group: WithId<Group> }) {
  const uid = useSession((s) => s.user?.uid);
  const today = toLocalDate(new Date(), group.timeZone);
  const members = useQuery<GroupMember>(collection(db, 'groups', group.id, 'members'), `peopleToday:${group.id}`);
  const days = useQuery<GroupMemberDay>(query(collection(db, 'groups', group.id, 'memberDays'), where('date', '==', today)), `peopleToday:${group.id}:${today}`);
  const code = useInviteCode('groups', group.id, group, uid === group.ownerUid);
  const [target, setTarget] = useState<NudgeTarget | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});

  const people = useMemo(() => {
    const byUid = new Map((days ?? []).map((d) => [d.uid, d]));
    // Whoever has not read yet comes first: they are the ones a word might help.
    return (members ?? [])
      .filter((m) => m.id !== uid)
      .map((m) => ({ ...m, day: byUid.get(m.id)?.read ? byUid.get(m.id)! : null }))
      .sort((a, b) => Number(Boolean(a.day)) - Number(Boolean(b.day)) || a.displayName.localeCompare(b.displayName));
  }, [members, days, uid]);

  if (!members || !days) return <Card className="h-28 animate-pulse" aria-hidden />;
  const read = people.filter((p) => p.day).length;
  // One or two partners get a row each, with room for how their day went; more than that, a line of faces.
  const rows = people.length <= 2;
  const summary = !people.length ? 'Only you so far' : rows ? '' : read === people.length ? 'Everyone has read today' : `${read} of ${people.length} have read today`;
  const statusOf = (p: (typeof people)[number]) => (p.day ? ['Read today', p.day.minutes > 0 ? `${p.day.minutes} min` : '', p.day.chapters > 0 ? `${p.day.chapters} ${p.day.chapters === 1 ? 'chapter' : 'chapters'}` : ''].filter(Boolean) : ['Nothing logged yet today']);
  const encourage = (p: (typeof people)[number]) => setTarget({ uid: p.id, name: p.displayName, kind: 'cheering', status: statusOf(p).join(' · '), sent: sent[p.id] });
  const label = (p: (typeof people)[number]) => `${p.displayName}: ${statusOf(p).join(', ')}. Encourage`;

  return (
    <Card className="space-y-3">
      <Link to={`/groups/${group.id}?tab=progress`} className="flex items-center gap-2 rounded-lg hover:underline">
        <span aria-hidden>{group.emoji}</span>
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{group.name}</span>
        <span className="shrink-0 text-sm text-muted">{summary} <span aria-hidden>›</span></span>
      </Link>
      {people.length && rows ? (
        <ul className="space-y-2" aria-label={`${group.name}: who has read today`}>
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <Face person={p} read={Boolean(p.day)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{p.displayName}</span>
                {/* Kept to one line on a phone; the chapters are in the sheet and on the group's page. */}
                <span className={cx('block truncate text-sm', p.day ? 'text-ink' : 'text-muted')}>{statusOf(p).slice(0, 2).join(' · ')}</span>
              </span>
              <Button size="sm" variant="secondary" className="h-9 shrink-0" disabled={sent[p.id]} aria-label={label(p)} onClick={() => encourage(p)}>{sent[p.id] ? 'Sent' : 'Encourage'}</Button>
            </li>
          ))}
        </ul>
      ) : people.length ? (
        <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" aria-label={`${group.name}: who has read today`}>
          {people.map((p) => (
            <li key={p.id} className="shrink-0">
              <button
                type="button"
                aria-label={label(p)}
                onClick={() => encourage(p)}
                className="flex w-[4.75rem] flex-col items-center gap-1 rounded-xl px-1 py-1.5 hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Face person={p} read={Boolean(p.day)} />
                <span className="w-full truncate text-center text-xs text-ink">{firstName(p.displayName)}</span>
                <span className="text-[11px] leading-none text-muted">{p.day ? (p.day.minutes > 0 ? `${p.day.minutes} min` : 'Read') : 'Not yet'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">Send the link to whoever you want beside you.</p>
          {code && <Button size="sm" className="h-9" onClick={() => void shareInvite(code, group.name)}>Send the invite</Button>}
        </div>
      )}
      <NudgeSheet groupId={group.id} target={target} onClose={() => setTarget(null)} onSent={(id) => setSent((s) => ({ ...s, [id]: true }))} />
    </Card>
  );
}

/** A face with a tick once they have read; quieter until then. */
function Face({ person, read }: { person: Pick<GroupMember, 'displayName' | 'photoURL'>; read: boolean }) {
  return (
    <span aria-hidden className={cx('relative shrink-0 rounded-full p-0.5', read ? 'ring-2 ring-accent' : 'ring-1 ring-line')}>
      <span className={cx('block', !read && 'opacity-60')}><Avatar name={person.displayName} photo={person.photoURL} size={44} /></span>
      {read && <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-surface bg-accent text-[11px] font-bold text-accent-ink">✓</span>}
    </span>
  );
}

/** Groups without open accountability: how many, never who. */
function GroupCounts({ groups }: { groups: WithId<Group>[] }) {
  const path = (g: WithId<Group>) => `groups/${g.id}/days/${toLocalDate(new Date(), g.timeZone)}`;
  const days = useDocs<GroupDay>(groups.map(path));
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
      {groups.map((g) => {
        const day = days[path(g)];
        return (
          <li key={g.id}>
            <Link to={`/groups/${g.id}?tab=progress`} className="flex min-h-12 items-center gap-2 px-4 py-2 hover:bg-raised">
              <span aria-hidden>{g.emoji}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{g.name}</span>
              <span className="shrink-0 text-sm text-muted">{day?.activeCount ?? 0} of {day?.memberCount ?? g.memberCount} read today <span aria-hidden>›</span></span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
