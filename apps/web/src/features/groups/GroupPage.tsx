import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { collection, doc, orderBy, query } from 'firebase/firestore';
import {
  COLOR_CHOICES,
  EMOJI_CHOICES,
  GROUP_BADGES,
  LIMITS,
  XP,
  addDays,
  emptyGroupTotals,
  formatDuration,
  levelForXp,
  toLocalDate,
  weekStart,
  xpAtLevel,
  xpForNextLevel,
  type Church,
  type Group,
  type GroupBadge,
  type GroupDay,
  type GroupMember,
  type GroupRole,
} from '@app/shared';
import { Avatar, Button, Card, Chip, EmojiBadge, EmptyState, Field, Input, Menu, PageSpinner, ProgressBar, SectionTitle, Select, Sheet, Tabs, Textarea, Toggle, cx, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDocs } from '@/lib/data';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { deviceTimeZone, useSession } from '@/lib/session';
import { Feed } from '@/features/social/Feed';
import { openShare } from '@/features/social/shareStore';
import { openReport } from '@/features/social/reportStore';
import { PrayerRequestList, NewPrayerButton } from '@/features/prayer/PrayerList';
import { GroupPlans } from '@/features/plans/GroupPlans';
import { MeetupsTab, NextMeetup } from './Meetups';
import { NudgeSheet, type NudgeTarget } from './NudgeSheet';
import { AccountabilityBanner, AccountabilityJoinNotice, AccountabilitySection, OPEN_NOTICE, OPEN_PRIVATE, dayLabel, isOpen } from './Accountability';

// ---------------------------------------------------------------------------------------------------------------
// Pieces shared by the group and church screens.
// ---------------------------------------------------------------------------------------------------------------

/** Runs a backend action, shows any error, and reports whether it worked. */
export async function act(name: string, data: Record<string, unknown>, done?: string): Promise<boolean> {
  try {
    await call(name, data);
    if (done) toast(done);
    return true;
  } catch (e) {
    toastError(errorMessage(e));
    return false;
  }
}

/** A confirm step for anything that cannot be undone. */
export function ConfirmSheet({ open, onClose, title, children, confirmLabel, onConfirm, danger = true }: { open: boolean; onClose: () => void; title: string; children: ReactNode; confirmLabel: string; onConfirm: () => Promise<unknown>; danger?: boolean }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      onClose();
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
          <Button variant={danger ? 'danger' : 'primary'} block busy={busy} onClick={run}>{confirmLabel}</Button>
        </div>
      }
    >
      <div className="text-[15px] text-ink">{children}</div>
    </Sheet>
  );
}

export function EmojiPicker({ value, onChange, extra }: { value: string; onChange: (v: string) => void; extra?: string }) {
  const choices = [...new Set([...(extra ? [extra] : []), ...EMOJI_CHOICES, value])];
  return (
    <div role="group" aria-label="Emoji" className="flex flex-wrap gap-1.5">
      {choices.map((e) => (
        <button key={e} type="button" aria-pressed={value === e} aria-label={`Emoji ${e}`} onClick={() => onChange(e)} className={cx('flex h-10 w-10 items-center justify-center rounded-xl border text-xl', value === e ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-raised')}>
          <span aria-hidden>{e}</span>
        </button>
      ))}
    </div>
  );
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label="Color" className="flex flex-wrap gap-2">
      {COLOR_CHOICES.map((c) => (
        <button key={c} type="button" aria-pressed={value === c} aria-label={c} title={c} onClick={() => onChange(c)} className={cx(`tone-${c} tone-solid flex h-9 w-9 items-center justify-center rounded-full text-sm`, value === c && 'outline outline-2 outline-offset-2 outline-accent')}>
          {value === c && <span aria-hidden>✓</span>}
        </button>
      ))}
    </div>
  );
}

function timeZones(current: string): string[] {
  const all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return [...new Set([current, deviceTimeZone(), ...all, 'UTC'])].filter(Boolean);
}

export function TimeZoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const zones = useMemo(() => timeZones(value), [value]);
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {zones.map((z) => (
        <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
      ))}
    </Select>
  );
}

export const inviteUrl = (code: string) => `${location.origin}/join/${code}`;

/** Shares an invite link with the system share sheet when there is one, otherwise copies it. */
export async function shareInvite(code: string, name: string) {
  const url = inviteUrl(code);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: name, text: `Join ${name}`, url });
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return;
    }
  }
  await copyText(url);
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied.');
  } catch {
    toastError('Could not copy. Select the link and copy it by hand.');
  }
}

/**
 * The invite code of a group or church, for its leaders. The code is kept off the group/church document (which
 * every member can read) in `private/invite`, readable by leaders and admins only. `legacy` is the document
 * itself, for one created before the code moved.
 */
export function useInviteCode(kind: 'groups' | 'churches', id: string, legacy: unknown, canRead: boolean): string | null {
  const invite = useDoc<{ code?: string }>(canRead ? doc(db, kind, id, 'private', 'invite') : null);
  const old = (legacy as { inviteCode?: unknown } | null)?.inviteCode;
  return invite?.code ?? (typeof old === 'string' && old ? old : null);
}

/** Shows an invite link with copy, share, regenerate, and disable. `onSet` calls the right backend action. */
export function InviteCard({ code, name, onSet }: { code: string | null; name: string; onSet: (mode: 'regenerate' | 'disable') => Promise<boolean> }) {
  const [confirm, setConfirm] = useState<'regenerate' | 'disable' | null>(null);
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    await onSet('regenerate');
    setBusy(false);
  };
  return (
    <Card className="space-y-3">
      {code ? (
        <>
          <Field label="Invite link" hint="Anyone with this link can join or ask to join.">
            {(id) => <Input id={id} readOnly value={inviteUrl(code)} onFocus={(e) => e.currentTarget.select()} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void shareInvite(code, name)}>Share</Button>
            <Button size="sm" variant="secondary" onClick={() => void copyText(inviteUrl(code))}>Copy</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm('regenerate')}>New link</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm('disable')}>Turn off</Button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">The invite link is turned off. No one new can join by link.</p>
          <Button size="sm" busy={busy} onClick={turnOn}>Create a link</Button>
        </div>
      )}
      <ConfirmSheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'disable' ? 'Turn off the invite link?' : 'Make a new invite link?'}
        confirmLabel={confirm === 'disable' ? 'Turn off' : 'Make a new link'}
        onConfirm={() => onSet(confirm ?? 'regenerate')}
      >
        The current link will stop working at once. {confirm === 'disable' ? 'You can create a new one later.' : 'Anyone you already sent it to will need the new one.'}
      </ConfirmSheet>
    </Card>
  );
}

interface ReportItem {
  id: string;
  targetType: string;
  targetPath: string;
  reason: string;
  createdAt: number;
  preview: string | null;
  authorName: string;
}

const REPORT_LABEL: Record<string, string> = { post: 'Post', comment: 'Comment', prayer: 'Prayer request', plan: 'Plan', profile: 'Profile', group: 'Group', church: 'Church', announcement: 'Announcement' };
const REMOVABLE = new Set(['post', 'comment', 'announcement', 'prayer']);

/** Open reports about content in one group or church, for its leaders. */
export function ReportsPanel({ scope }: { scope: { groupId: string } | { churchId: string } }) {
  const [reports, setReports] = useState<ReportItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReportItem | null>(null);
  const key = JSON.stringify(scope);

  const load = async () => {
    try {
      const r = await call<typeof scope, { reports: ReportItem[] }>('listReports', scope);
      setReports(r.reports);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => {
    setReports(null);
    void load();
  }, [key]);

  const resolve = async (r: ReportItem, remove: boolean) => {
    if (await act('resolveReport', { id: r.id, remove }, remove ? 'Removed.' : 'Report closed.')) setReports((list) => (list ?? []).filter((x) => x.targetPath !== r.targetPath));
  };

  if (error) return <EmptyState emoji="⚠️" title="Could not load reports" action={<Button onClick={() => void load()}>Try again</Button>}>{error}</EmptyState>;
  if (!reports) return <PageSpinner />;
  if (!reports.length) return <EmptyState emoji="🕊️" title="Nothing to review">When someone reports a post, comment, or prayer request here, it shows up for you to look at.</EmptyState>;
  return (
    <>
      <p className="mb-3 text-sm text-muted">Reports are private. The person who reported is never shown, and the author is not told.</p>
      <ul className="space-y-3">
        {reports.map((r) => (
          <li key={r.id}>
            <Card className="space-y-2">
              <p className="text-xs text-muted">
                {REPORT_LABEL[r.targetType] ?? 'Item'}
                {r.authorName ? ` by ${r.authorName}` : ''} · reported {timeAgo(r.createdAt)}
              </p>
              {r.preview === null ? <p className="text-sm text-muted">This item has already been removed.</p> : <p className="whitespace-pre-wrap break-words rounded-xl bg-raised px-3 py-2 text-[15px] text-ink">{r.preview || '(no text)'}</p>}
              <p className="text-sm text-ink"><span className="text-muted">Reason: </span>{r.reason}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => void resolve(r, false)}>It is fine, close</Button>
                {r.preview !== null && REMOVABLE.has(r.targetType) && <Button size="sm" variant="danger" onClick={() => setRemoving(r)}>Remove it</Button>}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <ConfirmSheet open={Boolean(removing)} onClose={() => setRemoving(null)} title="Remove this?" confirmLabel="Remove" onConfirm={() => (removing ? resolve(removing, true) : Promise.resolve())}>
        The {(REPORT_LABEL[removing?.targetType ?? ''] ?? 'item').toLowerCase()} will be taken down and the report closed.
      </ConfirmSheet>
    </>
  );
}

/** Tab state kept in `?tab=` so links and notifications can open a specific tab. */
export function useTabParam<T extends string>(allowed: readonly T[], fallback: T): [T, (t: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as T | null;
  const tab = raw && allowed.includes(raw) ? raw : fallback;
  const setTab = (t: T) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };
  return [tab, setTab];
}

export function StatTile({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-3 py-3 text-center">
      <p className="text-xl font-semibold text-ink">{typeof value === 'number' ? value.toLocaleString() : value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The group screen.
// ---------------------------------------------------------------------------------------------------------------

type Tab = 'feed' | 'progress' | 'meetups' | 'prayer' | 'plans' | 'members' | 'settings' | 'reports';
const TABS: readonly Tab[] = ['feed', 'progress', 'meetups', 'prayer', 'plans', 'members', 'settings', 'reports'];
const ROLE_LABEL: Record<GroupRole, string> = { owner: 'Owner', leader: 'Leader', member: 'Member' };
const ROLE_ORDER: Record<GroupRole, number> = { owner: 0, leader: 1, member: 2 };

export default function GroupPage() {
  const { id = '' } = useParams();
  const user = useSession((s) => s.user);
  const siteAdmin = useSession((s) => s.admin);
  const group = useDoc<Group>(id ? doc(db, 'groups', id) : null);
  const me = useDoc<GroupMember>(id && user ? doc(db, 'groups', id, 'members', user.uid) : null);
  const [tab, setTab] = useTabParam<Tab>(TABS, 'feed');
  const [onlyDiscussions, setOnlyDiscussions] = useState(false);

  if (group === undefined || me === undefined) {
    return (
      <>
        <PageHeader title="Group" back="/groups" />
        <PageSpinner />
      </>
    );
  }
  if (!group) {
    return (
      <>
        <PageHeader title="Group" back="/groups" />
        <EmptyState emoji="🔒" title="This group is not open to you" action={<Link to="/groups" className="font-medium text-accent">Back to my groups</Link>}>
          Groups are private. If someone invited you, open their invite link to join. The group may also have been removed.
        </EmptyState>
      </>
    );
  }
  if (!me && !siteAdmin) return <Outsider group={group} />;

  const role = me?.role ?? null;
  const canLead = role === 'owner' || role === 'leader' || siteAdmin;
  const isOwner = role === 'owner' || siteAdmin;
  const shown: Tab = (tab === 'reports' && !canLead) || (!me && (tab === 'feed' || tab === 'progress' || tab === 'meetups' || tab === 'prayer' || tab === 'plans')) ? (me ? 'feed' : 'members') : tab;
  const tabs: { id: Tab; label: string }[] = [
    ...(me ? ([{ id: 'feed', label: 'Feed' }, { id: 'progress', label: 'Progress' }, { id: 'meetups', label: 'Meetups' }, { id: 'prayer', label: 'Prayer' }, { id: 'plans', label: 'Plans' }] as const) : []),
    { id: 'members', label: 'Members' },
    { id: 'settings', label: 'Settings' },
    ...(canLead ? ([{ id: 'reports', label: 'Reports' }] as const) : []),
  ];

  return (
    <>
      <PageHeader
        title={`${group.emoji} ${group.name}`}
        subtitle={`Level ${group.level} · ${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'}`}
        back="/groups"
        actions={!canLead ? <Menu label="Group options" items={[{ label: 'Report this group', onSelect: () => openReport({ targetType: 'group', targetPath: `groups/${id}` }) }]} /> : undefined}
      />
      <Tabs tabs={tabs} value={shown} onChange={setTab} />
      <Page>
        {isOpen(group) && <AccountabilityBanner />}
        {shown === 'feed' && (
          <div className="space-y-3">
            <NextMeetup gid={id} onOpen={() => setTab('meetups')} />
            <div className="grid grid-cols-2 gap-2">
              <Button block variant="secondary" onClick={() => openShare({ kind: 'text', text: '', groupId: id })}>
                <span aria-hidden>✍️</span> Encourage
              </Button>
              <Button block variant="secondary" onClick={() => openShare({ kind: 'discussion', text: '', groupId: id })}>
                <span aria-hidden>💬</span> Ask a question
              </Button>
            </div>
            <div className="flex gap-2" role="group" aria-label="Show">
              <Chip active={!onlyDiscussions} onClick={() => setOnlyDiscussions(false)}>Everything</Chip>
              <Chip active={onlyDiscussions} onClick={() => setOnlyDiscussions(true)}>Discussions</Chip>
            </div>
            <Feed
              key={onlyDiscussions ? 'discussions' : 'all'}
              path={`groups/${id}/feed`}
              only={onlyDiscussions ? 'discussion' : undefined}
              groupId={id}
              canModerate={canLead}
              empty={
                onlyDiscussions ? (
                  <EmptyState emoji="💬" title="No discussions yet">Ask the group a question, or select a verse in the reader and choose “Ask my group”. Everyone can reply.</EmptyState>
                ) : (
                  <EmptyState emoji="🌱" title="Nothing shared yet">When members share their reading, a note, a question, or a word of encouragement with this group, it shows up here.</EmptyState>
                )
              }
            />
          </div>
        )}
        {shown === 'progress' && <ProgressTab group={group} />}
        {shown === 'meetups' && <MeetupsTab gid={id} canLead={canLead} />}
        {shown === 'prayer' && (
          <div className="space-y-3">
            <NewPrayerButton groupId={id} />
            <PrayerRequestList source={{ kind: 'group', id }} canModerate={canLead} />
          </div>
        )}
        {shown === 'plans' && <GroupPlans groupId={id} canLead={canLead} />}
        {shown === 'members' && <MembersTab group={group} canLead={canLead} isOwner={isOwner} myRole={role} />}
        {shown === 'settings' && <SettingsTab group={group} canLead={canLead} isOwner={isOwner} isMember={Boolean(me)} />}
        {shown === 'reports' && canLead && <ReportsPanel scope={{ groupId: id }} />}
      </Page>
    </>
  );
}

/** A church member looking at a listed group they have not joined: a short introduction and a way to ask in. */
function Outsider({ group }: { group: WithId<Group> }) {
  const user = useSession((s) => s.user);
  const request = useDoc(user ? doc(db, 'groups', group.id, 'joinRequests', user.uid) : null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const ask = async () => {
    setBusy(true);
    if (await act('requestJoinGroup', { groupId: group.id }, 'Request sent. The leaders will let you know.')) setSent(true);
    setBusy(false);
  };
  const asked = sent || Boolean(request);
  return (
    <>
      <PageHeader title={group.name} back />
      <Page>
        <Card className="flex flex-col items-center gap-3 py-8 text-center">
          <EmojiBadge emoji={group.emoji} color={group.color} size={64} />
          <h2 className="text-xl font-semibold text-ink">{group.name}</h2>
          {group.description && <p className="max-w-md whitespace-pre-wrap text-[15px] text-muted">{group.description}</p>}
          <p className="text-sm text-muted">{group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}</p>
          {isOpen(group) && <AccountabilityJoinNotice />}
          {asked ? <p className="text-sm text-ink">You have asked to join. The leaders will approve you.</p> : <Button busy={busy} onClick={ask}>Ask to join</Button>}
        </Card>
      </Page>
    </>
  );
}

// ----- progress -----

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function ProgressTab({ group }: { group: WithId<Group> }) {
  const today = toLocalDate(new Date(), group.timeZone);
  const start = weekStart(today);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const days = useDocs<GroupDay>(dates.map((d) => `groups/${group.id}/days/${d}`));
  const earned = useQuery<GroupBadge>(collection(db, 'groups', group.id, 'badges'), `badges:${group.id}`);

  // Levels never drop, so the stored level wins if XP was corrected downward.
  const level = Math.max(group.level, levelForXp(group.xp).level);
  const into = Math.max(0, Math.floor(group.xp - xpAtLevel(level)));
  const needed = xpForNextLevel(level);
  const totals = { ...emptyGroupTotals(), ...group.totals };
  const day = (d: string) => days[`groups/${group.id}/days/${d}`];
  const todayDay = day(today);
  const todayActive = todayDay?.activeCount ?? 0;
  const todayOf = todayDay?.memberCount ?? group.memberCount;
  const earnedKeys = new Map((earned ?? []).map((b) => [b.id, b]));

  return (
    <div className="space-y-2">
      {isOpen(group) && <AccountabilitySection group={group} />}
      {isOpen(group) && <SectionTitle>Together</SectionTitle>}
      <Card className="space-y-3">
        <div className="flex items-center gap-3">
          <EmojiBadge emoji={group.emoji} color={group.color} size={52} />
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-semibold text-ink">Level {level}</p>
            <p className="text-sm text-muted">{into.toLocaleString()} of {needed.toLocaleString()} XP to level {level + 1}</p>
          </div>
        </div>
        <ProgressBar value={into} max={needed} label={`Progress to level ${level + 1}`} />
        <p className="text-xs text-muted">
          The group grows when more of you show up, not when anyone does more. {group.memberCount < XP.minMembers ? `XP starts once the group has ${XP.minMembers} members.` : 'Everyone counts the same.'}
        </p>
      </Card>

      <Card className="text-center">
        <p className="text-3xl font-semibold text-ink">{todayActive} of {todayOf}</p>
        <p className="text-sm text-muted">read today</p>
      </Card>

      <SectionTitle>This week</SectionTitle>
      <Card>
        <ol className="grid grid-cols-7 gap-1.5" aria-label="How many members read each day this week">
          {dates.map((d, i) => {
            const x = day(d);
            const future = d > today;
            const active = x?.activeCount ?? 0;
            const of = x?.memberCount ?? group.memberCount;
            const pct = of > 0 ? Math.min(100, Math.round((active / of) * 100)) : 0;
            return (
              <li key={d} className={cx('flex flex-col items-center gap-1', future && 'opacity-40')} aria-label={future ? `${WEEKDAYS[i]}: not yet` : `${WEEKDAYS[i]}: ${active} of ${of} read`}>
                <div aria-hidden className="flex h-20 w-full items-end overflow-hidden rounded-lg bg-raised">
                  <div className="w-full rounded-lg bg-gold" style={{ height: `${pct}%` }} />
                </div>
                <span aria-hidden className="text-xs font-medium text-ink">{future ? '–' : `${active}/${of}`}</span>
                <span aria-hidden className={cx('text-[11px]', d === today ? 'font-semibold text-accent' : 'text-muted')}>{WEEKDAYS[i]}</span>
              </li>
            );
          })}
        </ol>
      </Card>

      <SectionTitle>Together so far</SectionTitle>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile value={totals.chapters} label="chapters read" />
        <StatTile value={formatDuration(totals.seconds)} label="in the Word and prayer" />
        <StatTile value={totals.sessions} label="times logged" />
        <StatTile value={totals.prayers} label="prayers for one another" />
        <StatTile value={totals.plansCompleted} label="plans finished" />
        <StatTile value={totals.fullHouseDays} label="days with everyone" />
        <StatTile value={totals.streak} label="days in a row, as a group" />
        <StatTile value={totals.bestStreak} label="longest run of days" />
      </div>

      <SectionTitle>Badges</SectionTitle>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {GROUP_BADGES.map((b) => {
          const got = earnedKeys.has(b.key);
          return (
            <li key={b.key} className={cx('flex items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2.5', !got && 'opacity-45')}>
              <span aria-hidden className={cx('text-2xl', !got && 'grayscale')}>{b.emoji}</span>
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-ink">
                  {b.title}
                  <span className="sr-only">{got ? ' (earned)' : ' (not yet earned)'}</span>
                </p>
                <p className="text-xs text-muted">{b.detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ----- members -----

interface JoinRequest {
  displayName: string;
  username: string;
  photoURL: string | null;
}

function MembersTab({ group, canLead, isOwner, myRole }: { group: WithId<Group>; canLead: boolean; isOwner: boolean; myRole: GroupRole | null }) {
  const user = useSession((s) => s.user);
  const gid = group.id;
  const members = useQuery<GroupMember>(collection(db, 'groups', gid, 'members'), `members:${gid}`);
  const requests = useQuery<JoinRequest>(canLead ? query(collection(db, 'groups', gid, 'joinRequests'), orderBy('createdAt', 'asc')) : null, `joinRequests:${gid}:${canLead}`);
  const [nudged, setNudged] = useState<Record<string, boolean>>({});
  const [nudging, setNudging] = useState<NudgeTarget | null>(null);
  const [responding, setResponding] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'remove' | 'transfer'; member: WithId<GroupMember> } | null>(null);

  const sorted = useMemo(() => [...(members ?? [])].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName)), [members]);

  const respond = async (uid: string, accept: boolean) => {
    setResponding(uid);
    await act('respondJoinRequest', { groupId: gid, uid, accept }, accept ? 'Added to the group.' : 'Request declined.');
    setResponding(null);
  };

  if (!members) return <PageSpinner />;
  return (
    <div>
      {canLead && (requests?.length ?? 0) > 0 && (
        <>
          <SectionTitle>Asking to join</SectionTitle>
          <ul className="space-y-2">
            {requests!.map((r) => (
              <li key={r.id}>
                <Card className="flex flex-wrap items-center gap-3">
                  <Avatar name={r.displayName} photo={r.photoURL} />
                  <div className="min-w-0 flex-1">
                    <Link to={`/u/${r.id}`} className="block truncate font-medium text-ink hover:underline">{r.displayName}</Link>
                    <p className="truncate text-xs text-muted">@{r.username}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" busy={responding === r.id} onClick={() => void respond(r.id, true)}>Approve</Button>
                    <Button size="sm" variant="secondary" disabled={responding === r.id} onClick={() => void respond(r.id, false)}>Decline</Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}

      <SectionTitle>{`${sorted.length} ${sorted.length === 1 ? 'member' : 'members'}`}</SectionTitle>
      {sorted.length <= 1 && <p className="mb-3 text-sm text-muted">It is just you so far. {canLead ? 'Share the invite link from Settings to bring others in.' : ''}</p>}
      <ul className="space-y-2">
        {sorted.map((m) => {
          const mine = m.id === user?.uid;
          const items = mine
            ? []
            : [
                ...(isOwner && m.role === 'member' ? [{ label: 'Make a leader', onSelect: () => void act('setMemberRole', { groupId: gid, uid: m.id, role: 'leader' }, `${m.displayName} is now a leader.`) }] : []),
                ...(isOwner && m.role === 'leader' ? [{ label: 'Make a member', onSelect: () => void act('setMemberRole', { groupId: gid, uid: m.id, role: 'member' }, `${m.displayName} is now a member.`) }] : []),
                ...(isOwner && m.role !== 'owner' ? [{ label: 'Transfer ownership', onSelect: () => setConfirm({ kind: 'transfer', member: m }) }] : []),
                ...(canLead && m.role !== 'owner' && (m.role === 'member' || isOwner) ? [{ label: 'Remove from group', danger: true, onSelect: () => setConfirm({ kind: 'remove', member: m }) }] : []),
                { label: 'Report profile', onSelect: () => openReport({ targetType: 'profile', targetPath: `users/${m.id}`, groupId: gid }) },
              ];
          return (
            <li key={m.id}>
              <Card className="space-y-2.5">
                <div className="flex items-center gap-3">
                  <Link to={`/u/${m.id}`} aria-label={m.displayName}>
                    <Avatar name={m.displayName} photo={m.photoURL} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link to={`/u/${m.id}`} className="block truncate font-medium text-ink hover:underline">
                      {m.displayName}
                      {mine && <span className="font-normal text-muted"> (you)</span>}
                    </Link>
                    <p className="truncate text-xs text-muted">@{m.username}</p>
                  </div>
                  {m.role !== 'member' && <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent">{ROLE_LABEL[m.role]}</span>}
                  <Menu label={`Options for ${m.displayName}`} items={items} />
                </div>
                {!mine && myRole && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" className="h-9" disabled={nudged[m.id]} onClick={() => setNudging({ uid: m.id, name: m.displayName, kind: 'praying' })}>
                      <span aria-hidden>🙏</span> Praying for you
                    </Button>
                    <Button size="sm" variant="secondary" className="h-9" disabled={nudged[m.id]} onClick={() => setNudging({ uid: m.id, name: m.displayName, kind: 'cheering' })}>
                      <span aria-hidden>🎉</span> Cheering you on
                    </Button>
                    {nudged[m.id] && <span className="self-center text-xs text-muted">Sent today</span>}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      <NudgeSheet groupId={gid} target={nudging} onClose={() => setNudging(null)} onSent={(uid) => setNudged((n) => ({ ...n, [uid]: true }))} />

      <ConfirmSheet
        open={confirm?.kind === 'remove'}
        onClose={() => setConfirm(null)}
        title={`Remove ${confirm?.member.displayName ?? ''}?`}
        confirmLabel="Remove"
        onConfirm={() => act('removeMember', { groupId: gid, uid: confirm!.member.id }, 'Removed from the group.')}
      >
        They will leave the group and their posts will leave the group feed. They can join again only with a new invite.
      </ConfirmSheet>
      <ConfirmSheet
        open={confirm?.kind === 'transfer'}
        onClose={() => setConfirm(null)}
        title="Transfer ownership?"
        confirmLabel="Transfer"
        danger={false}
        onConfirm={() => act('setMemberRole', { groupId: gid, uid: confirm!.member.id, role: 'owner' }, `${confirm!.member.displayName} now owns the group.`)}
      >
        {confirm?.member.displayName} will become the owner of {group.name}. You will stay on as a leader. Only the new owner can undo this.
      </ConfirmSheet>
    </div>
  );
}

// ----- settings -----

function SettingsTab({ group, canLead, isOwner, isMember }: { group: WithId<Group>; canLead: boolean; isOwner: boolean; isMember: boolean }) {
  const nav = useNavigate();
  const gid = group.id;
  const [confirm, setConfirm] = useState<'leave' | 'delete' | 'unlink' | null>(null);
  const user = useSession((s) => s.user);
  const soleOwnerWithOthers = group.ownerUid === user?.uid && group.memberCount > 1;
  const inviteCode = useInviteCode('groups', gid, group, canLead);

  const leave = async () => {
    try {
      await call('leaveGroup', { groupId: gid });
      toast(`You left ${group.name}.`);
      nav('/groups', { replace: true });
    } catch (e) {
      toastError(errorMessage(e));
    }
  };
  const remove = async () => {
    try {
      await call('deleteGroup', { groupId: gid });
      toast('Group deleted.');
      nav('/groups', { replace: true });
    } catch (e) {
      toastError(errorMessage(e));
    }
  };

  return (
    <div>
      {!canLead && (
        <Card className="flex items-center gap-3">
          <EmojiBadge emoji={group.emoji} color={group.color} />
          <div className="min-w-0">
            <p className="font-medium text-ink">{group.name}</p>
            {group.description && <p className="whitespace-pre-wrap text-sm text-muted">{group.description}</p>}
            <p className="text-xs text-muted">Group days follow {group.timeZone.replace(/_/g, ' ')} time.</p>
          </div>
        </Card>
      )}

      {canLead && (
        <>
          <SectionTitle>Invite people</SectionTitle>
          <InviteCard
            code={inviteCode}
            name={group.name}
            onSet={(mode) => act('setInvite', { groupId: gid, mode }, mode === 'disable' ? 'Invite link turned off.' : 'New invite link ready.')}
          />
          <Card className="mt-2">
            <Toggle
              checked={group.approveJoins}
              onChange={(v) => void act('updateGroup', { groupId: gid, approveJoins: v })}
              label="Leaders approve new members"
              description="People who open the invite link ask to join, and a leader lets them in from the Members tab."
            />
          </Card>

          <SectionTitle>About the group</SectionTitle>
          <GroupForm group={group} />

          <SectionTitle>Church</SectionTitle>
          <ChurchLink group={group} onUnlink={() => setConfirm('unlink')} />
        </>
      )}

      <SectionTitle>Accountability</SectionTitle>
      <AccountabilitySetting group={group} />

      {(isMember || isOwner) && <SectionTitle>Membership</SectionTitle>}
      <div className="space-y-2">
        {isMember && (
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] text-ink">Leave this group</p>
              <p className="text-xs text-muted">{soleOwnerWithOthers ? 'You own this group. Transfer ownership from the Members tab before you leave.' : 'You can leave at any time. What you shared here leaves the group feed.'}</p>
            </div>
            <Button variant="secondary" disabled={soleOwnerWithOthers} onClick={() => setConfirm('leave')}>Leave</Button>
          </Card>
        )}
        {isOwner && (
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] text-ink">Delete this group</p>
              <p className="text-xs text-muted">Removes the group, its feed, progress, and badges for everyone.</p>
            </div>
            <Button variant="danger" onClick={() => setConfirm('delete')}>Delete</Button>
          </Card>
        )}
      </div>

      <ConfirmSheet open={confirm === 'leave'} onClose={() => setConfirm(null)} title={`Leave ${group.name}?`} confirmLabel="Leave group" onConfirm={leave}>
        Your posts and shared reading will leave this group's feed, and prayer requests you shared only here will no longer be visible to the group.
        {group.memberCount <= 1 && ' You are the only member, so the group will be removed.'}
      </ConfirmSheet>
      <ConfirmSheet open={confirm === 'delete'} onClose={() => setConfirm(null)} title={`Delete ${group.name}?`} confirmLabel="Delete group" onConfirm={remove}>
        This removes the group for all {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}, along with its level, badges, and feed. It cannot be undone. Each person keeps their own reading history.
      </ConfirmSheet>
      <ConfirmSheet open={confirm === 'unlink'} onClose={() => setConfirm(null)} title="Unlink from the church?" confirmLabel="Unlink" onConfirm={() => act('requestChurchLink', { groupId: gid, churchId: null }, 'Group unlinked.')}>
        The group will leave the church and its directory. To link again, a church admin has to approve a new request.
      </ConfirmSheet>
    </div>
  );
}

/**
 * The owner's switch for open accountability. Everyone else sees whether it is on. Turning it on asks first,
 * because it changes what every member can see of the others.
 */
function AccountabilitySetting({ group }: { group: WithId<Group> }) {
  const user = useSession((s) => s.user);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const on = isOpen(group);
  const owner = group.ownerUid === user?.uid;
  const set = async (value: boolean) => {
    setBusy(true);
    const ok = await act('updateGroup', { groupId: group.id, openAccountability: value }, value ? 'Open accountability is on. Every member has been told.' : 'Open accountability is off. Every member has been told.');
    setBusy(false);
    return ok;
  };
  if (!owner) {
    return (
      <Card>
        <p className="text-[15px] text-ink">Open accountability is {on ? 'on' : 'off'}</p>
        <p className="text-xs text-muted">
          {on ? `${OPEN_NOTICE} ${OPEN_PRIVATE} On since ${dayLabel(group.openAccountabilitySince!)}.` : 'Members see how many read each day, never who. The owner can turn on open accountability so members see each other’s daily reading; everyone is told if that happens.'} Only the group owner can change this.
        </p>
      </Card>
    );
  }
  return (
    <Card>
      <Toggle
        checked={on}
        disabled={busy}
        onChange={(v) => (v ? setConfirm(true) : void set(false))}
        label="Open accountability"
        description={
          on
            ? `On since ${dayLabel(group.openAccountabilitySince!)}. Every member sees every member’s daily reading: whether they read, how long, and how many chapters. Turning it off removes what was shown.`
            : 'For accountability partners and groups that have agreed to it. Every member sees every member’s daily reading: whether they read, how long, and how many chapters, shared or not. Off, the group sees only how many read.'
        }
      />
      <ConfirmSheet open={confirm} onClose={() => setConfirm(false)} title="Turn on open accountability?" confirmLabel="Turn on" danger={false} onConfirm={() => set(true)}>
        <p>From today, every member of {group.name} will see every member’s daily reading, yours included: whether they read, how long, and how many chapters. This is so whether or not a reading was shared.</p>
        <p className="mt-2">{OPEN_PRIVATE} Nothing from before today is shown.</p>
        <p className="mt-2">Every member is told now, and anyone who joins later is told before they join. Please make sure the group has agreed to this.</p>
      </ConfirmSheet>
    </Card>
  );
}

function GroupForm({ group }: { group: WithId<Group> }) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [emoji, setEmoji] = useState(group.emoji);
  const [color, setColor] = useState(group.color);
  const [timeZone, setTimeZone] = useState(group.timeZone);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== group.name || description.trim() !== group.description || emoji !== group.emoji || color !== group.color || timeZone !== group.timeZone;
  const save = async () => {
    setBusy(true);
    await act('updateGroup', { groupId: group.id, name: name.trim(), description: description.trim(), emoji, color, timeZone }, 'Saved.');
    setBusy(false);
  };
  return (
    <Card className="space-y-4">
      <Field label="Name" error={name.trim().length > 0 && name.trim().length < 2 ? 'Use at least 2 characters.' : null}>
        {(id) => <Input id={id} value={name} maxLength={LIMITS.groupNameMax} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="Description" hint="Shown to people who open the invite link.">
        {(id) => <Textarea id={id} value={description} maxLength={LIMITS.descriptionMax} onChange={(e) => setDescription(e.target.value)} />}
      </Field>
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink">Emoji</p>
        <EmojiPicker value={emoji} onChange={setEmoji} />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink">Color</p>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <Field label="Time zone" hint="Decides when the group's day starts and ends for “read today”.">
        {(id) => <TimeZoneSelect id={id} value={timeZone} onChange={setTimeZone} />}
      </Field>
      <Button busy={busy} disabled={!dirty || name.trim().length < 2} onClick={save}>Save changes</Button>
    </Card>
  );
}

function ChurchLink({ group, onUnlink }: { group: WithId<Group>; onUnlink: () => void }) {
  const churchIds = useSession((s) => s.memberIndex.churchIds);
  const current = group.churchId ?? group.churchPending;
  const docs = useDocs<Church>([...new Set([...churchIds, ...(current ? [current] : [])])].map((c) => `churches/${c}`));
  const mine = churchIds.map((c) => docs[`churches/${c}`]).filter((c): c is WithId<Church> => Boolean(c));
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = pick || mine[0]?.id || '';
  const church = current ? docs[`churches/${current}`] : null;

  const ask = async () => {
    if (!chosen) return;
    setBusy(true);
    await act('requestChurchLink', { groupId: group.id, churchId: chosen }, 'Sent. If you are a church admin the group is linked right away; otherwise an admin will approve it.');
    setBusy(false);
  };

  if (group.churchId) {
    return (
      <Card className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <EmojiBadge emoji={church?.emoji ?? '⛪'} color={church?.color} size={40} />
          <div className="min-w-0 flex-1">
            <Link to={`/churches/${group.churchId}`} className="block truncate font-medium text-ink hover:underline">{church?.name ?? 'Church'}</Link>
            <p className="text-xs text-muted">This group is part of this church.</p>
          </div>
          <Button size="sm" variant="secondary" onClick={onUnlink}>Unlink</Button>
        </div>
        <Toggle
          checked={group.listedInChurch}
          onChange={(v) => void act('updateGroup', { groupId: group.id, listedInChurch: v })}
          label="List in the church directory"
          description="Church members can see the group's name, description, and size, and ask to join. Its feed and members stay private."
        />
      </Card>
    );
  }
  if (group.churchPending) {
    return (
      <Card className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] text-ink">Waiting for {church?.name ?? 'the church'} to approve</p>
          <p className="text-xs text-muted">A church admin has been asked to link this group.</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void act('requestChurchLink', { groupId: group.id, churchId: null }, 'Request withdrawn.')}>Withdraw</Button>
      </Card>
    );
  }
  if (!mine.length) {
    return (
      <Card>
        <p className="text-sm text-muted">
          A group can belong to a church you are a member of. <Link to="/churches" className="font-medium text-accent">Find or start a church</Link> first, then link the group here.
        </p>
      </Card>
    );
  }
  return (
    <Card className="space-y-3">
      <Field label="Link this group to a church" hint="A church admin approves the link. Nothing about the group is shown to the church unless you list it.">
        {(id) => (
          <Select id={id} value={chosen} onChange={(e) => setPick(e.target.value)}>
            {mine.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        )}
      </Field>
      <Button busy={busy} onClick={ask}>Ask to link</Button>
    </Card>
  );
}
