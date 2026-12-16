import { useMemo, useState } from 'react';
import { collection, documentId, query, where } from 'firebase/firestore';
import { addDays, toLocalDate, weekdayIndex, type Group, type GroupMember, type GroupMemberDay, type LocalDate } from '@app/shared';
import { Avatar, Button, Card, PageSpinner, SectionTitle, Sheet, cx, toast, toastError } from '@/components/ui';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis, useMyGroups } from '@/lib/data';
import { useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';

/**
 * Open accountability: in a group whose owner switched it on, members see each other's daily reading (whether they
 * read, minutes, chapters) from that day on. Everything here renders only for such a group; a group that is off
 * looks exactly as it always has.
 */

/** Said before joining, when switching on, and in the notice members receive. Keep the wording the same. */
export const OPEN_NOTICE = 'Members of this group can see each other’s daily reading: whether you read, how long, and how many chapters.';
export const OPEN_PRIVATE = 'Notes, titles, and passages you have not shared stay private.';

export const isOpen = (group: Pick<Group, 'openAccountability' | 'openAccountabilitySince'>): boolean => group.openAccountability === true && typeof group.openAccountabilitySince === 'string';

/** The groups of mine in which members see each other's daily reading. */
export function useOpenGroups(): WithId<Group>[] {
  const groups = useMyGroups();
  return useMemo(() => groups.filter(isOpen), [groups]);
}

/** "A", "A and B", "A, B, and C". */
export const nameList = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`);

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Mon, Dec 14" for a calendar date, without going through a time zone. */
export const dayLabel = (d: LocalDate) => `${WEEKDAYS[weekdayIndex(d)]}, ${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

const minutesText = (n: number) => `${n} min`;
const chaptersText = (n: number) => `${n} ${n === 1 ? 'chapter' : 'chapters'}`;

/** The first day a member's reading is shown: the day it was switched on, or the day they joined if that is later. */
function shownFrom(group: Group, member: GroupMember): LocalDate {
  const since = group.openAccountabilitySince ?? '9999-12-31';
  const joined = tsMillis(member.joinedAt);
  const joinedOn = joined ? toLocalDate(new Date(joined), group.timeZone) : since;
  return joinedOn > since ? joinedOn : since;
}

/** A calm, always-present line on the group screen while it is on. */
export function AccountabilityBanner() {
  return (
    <p role="note" className="mb-3 flex items-start gap-2 rounded-2xl border border-line bg-accent-soft px-3 py-2 text-sm text-ink">
      <span aria-hidden>🤝</span>
      <span>Open accountability is on. Members can see each other’s daily reading.</span>
    </p>
  );
}

/** The notice shown to someone about to join or ask to join. */
export function AccountabilityJoinNotice() {
  return (
    <p role="note" className="max-w-md rounded-2xl border border-line bg-accent-soft px-3 py-2 text-left text-sm text-ink">
      <span className="font-medium">This group uses open accountability.</span> {OPEN_NOTICE} {OPEN_PRIVATE}
    </p>
  );
}

const WEEK = 7;
const HISTORY = 30;

export function AccountabilitySection({ group }: { group: WithId<Group> }) {
  const user = useSession((s) => s.user);
  const gid = group.id;
  const today = toLocalDate(new Date(), group.timeZone);
  const dates = Array.from({ length: WEEK }, (_, i) => addDays(today, i - (WEEK - 1)));
  const members = useQuery<GroupMember>(collection(db, 'groups', gid, 'members'), `accountabilityMembers:${gid}`);
  const days = useQuery<GroupMemberDay>(query(collection(db, 'groups', gid, 'memberDays'), where('date', '>=', dates[0])), `memberDays:${gid}:${dates[0]}`);
  const [open, setOpen] = useState<WithId<GroupMember> | null>(null);
  const [nudged, setNudged] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState<string | null>(null);

  const byKey = useMemo(() => new Map((days ?? []).map((d) => [`${d.uid}_${d.date}`, d])), [days]);
  const sorted = useMemo(() => [...(members ?? [])].sort((a, b) => Number(b.id === user?.uid) - Number(a.id === user?.uid) || a.displayName.localeCompare(b.displayName)), [members, user?.uid]);

  const cheer = async (m: WithId<GroupMember>) => {
    setSending(m.id);
    try {
      await call('sendNudge', { groupId: gid, uid: m.id, kind: 'cheering' });
      toast(`Encouragement sent to ${m.displayName}.`);
      setNudged((n) => ({ ...n, [m.id]: true }));
    } catch (e) {
      toastError(errorMessage(e));
      if ((e as { code?: string })?.code?.includes('resource-exhausted')) setNudged((n) => ({ ...n, [m.id]: true }));
    } finally {
      setSending(null);
    }
  };

  return (
    <section aria-label="Accountability">
      <SectionTitle>Accountability</SectionTitle>
      <p className="mb-2 text-sm text-muted">
        Everyone’s daily reading since {dayLabel(group.openAccountabilitySince ?? today)}: whether they read, how long, and how many chapters. {OPEN_PRIVATE}
      </p>
      {!members || !days ? (
        <PageSpinner />
      ) : (
        <ul className="space-y-2" aria-label="Members and their last 7 days">
          {sorted.map((m) => {
            const mine = m.id === user?.uid;
            const from = shownFrom(group, m);
            const now = byKey.get(`${m.id}_${today}`);
            const readToday = now?.read === true;
            return (
              <li key={m.id}>
                <Card className="space-y-2.5">
                  <button type="button" onClick={() => setOpen(m)} className="flex min-h-11 w-full items-center gap-3 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                    <Avatar name={m.displayName} photo={m.photoURL} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">
                        {m.displayName}
                        {mine && <span className="font-normal text-muted"> (you)</span>}
                      </span>
                      <span className="block text-sm text-muted">
                        {readToday ? (
                          <>
                            <span className="font-medium text-ink">Read today</span> · {minutesText(now.minutes)} · {chaptersText(now.chapters)}
                          </>
                        ) : (
                          'Nothing logged today yet'
                        )}
                      </span>
                    </span>
                    <span aria-hidden className="text-muted">›</span>
                  </button>
                  <ol className="grid grid-cols-7 gap-1" aria-label={`${m.displayName}, last 7 days`}>
                    {dates.map((d) => {
                      const day = byKey.get(`${m.id}_${d}`);
                      const state = d < from ? 'na' : day?.read ? 'read' : 'none';
                      const says = state === 'na' ? 'not shown' : state === 'read' ? 'read' : 'nothing logged';
                      return (
                        <li key={d} aria-label={`${dayLabel(d)}: ${says}`} className="flex flex-col items-center gap-0.5">
                          <span aria-hidden className={cx('text-[11px]', d === today ? 'font-semibold text-accent' : 'text-muted')}>{WEEKDAYS[weekdayIndex(d)]}</span>
                          <span
                            aria-hidden
                            className={cx(
                              'flex h-8 w-full items-center justify-center rounded-lg border text-sm font-semibold',
                              state === 'read' && 'border-accent bg-accent-soft text-accent',
                              state === 'none' && 'border-line bg-raised text-muted',
                              state === 'na' && 'border-dashed border-line text-muted opacity-50',
                            )}
                          >
                            {state === 'read' ? '✓' : state === 'none' ? '–' : ''}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                  {!mine && !readToday && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="secondary" className="h-9" disabled={nudged[m.id] || sending === m.id} onClick={() => void cheer(m)}>
                        <span aria-hidden>🎉</span> Cheering you on
                      </Button>
                      {nudged[m.id] && <span className="text-xs text-muted">Sent today</span>}
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted">✓ read · – nothing logged · a dashed box is a day before this began for that member.</p>
      {open && <MemberDays group={group} member={open} today={today} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** One member's days, newest first: date, minutes, chapters. */
function MemberDays({ group, member, today, onClose }: { group: WithId<Group>; member: WithId<GroupMember>; today: LocalDate; onClose: () => void }) {
  const from = shownFrom(group, member);
  const earliest = addDays(today, -(HISTORY - 1));
  const start = from > earliest ? from : earliest;
  // Document ids are {uid}_{date}, so one member's days are a range of ids: no index needed.
  const col = collection(db, 'groups', group.id, 'memberDays');
  const days = useQuery<GroupMemberDay>(query(col, where(documentId(), '>=', `${member.id}_${start}`), where(documentId(), '<=', `${member.id}_${today}`)), `memberDays:${group.id}:${member.id}:${start}:${today}`);
  const byDate = new Map((days ?? []).map((d) => [d.date, d]));
  const dates: LocalDate[] = [];
  for (let d = today; d >= start; d = addDays(d, -1)) dates.push(d);

  return (
    <Sheet open onClose={onClose} title={`${member.displayName}: daily reading`}>
      {!days ? (
        <PageSpinner />
      ) : dates.length === 0 ? (
        <p className="text-sm text-muted">Nothing is shown yet. Their reading appears here from {dayLabel(from)}.</p>
      ) : (
          <table className="w-full text-left text-[15px]">
            <caption className="mb-2 text-left text-sm text-muted">
              Since {dayLabel(start)}. Days before {dayLabel(from)} are not shown.
            </caption>
            <thead>
              <tr className="border-b border-line text-xs uppercase tracking-wider text-muted">
                <th scope="col" className="py-2 pr-2 font-semibold">Date</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Minutes</th>
                <th scope="col" className="py-2 pl-2 text-right font-semibold">Chapters</th>
              </tr>
            </thead>
            <tbody>
              {dates.map((d) => {
                const day = byDate.get(d);
                return (
                  <tr key={d} className="border-b border-line last:border-0">
                    <th scope="row" className="py-2 pr-2 font-normal text-ink">
                      {dayLabel(d)}
                      {d === today && <span className="text-muted"> (today)</span>}
                    </th>
                    {day ? (
                      <>
                        <td className="px-2 py-2 text-right text-ink">{day.minutes}</td>
                        <td className="py-2 pl-2 text-right text-ink">{day.chapters}</td>
                      </>
                    ) : (
                      <td colSpan={2} className="py-2 pl-2 text-right text-muted">Nothing logged</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
      )}
    </Sheet>
  );
}
