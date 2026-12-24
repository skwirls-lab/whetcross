import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore';
import { LIMITS, type Church, type ChurchMember, type Group } from '@app/shared';
import { Avatar, Button, Card, EmojiBadge, EmptyState, Field, Input, Menu, PageSpinner, SectionTitle, Tabs, Textarea, Toggle, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis, useDocs } from '@/lib/data';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Comments } from '@/features/social/Comments';
import { LinkedText, Reactions } from '@/features/social/PostCard';
import { openReport } from '@/features/social/reportStore';
import { PrayerRequestList, NewPrayerButton } from '@/features/prayer/PrayerList';
import { ChurchPlans } from '@/features/plans/GroupPlans';
import { ColorPicker, ConfirmSheet, EmojiPicker, InviteCard, ReportsPanel, StatTile, act, useTabParam } from '@/features/groups/GroupPage';
import { useInviteCode } from '@/features/groups/invites';

type Tab = 'home' | 'groups' | 'prayer' | 'plans' | 'members' | 'settings' | 'reports';
const TABS: readonly Tab[] = ['home', 'groups', 'prayer', 'plans', 'members', 'settings', 'reports'];

interface Announcement {
  reactionCounts?: Partial<Record<string, number>>;
  authorUid: string;
  authorName: string;
  authorPhoto: string | null;
  text: string;
  commentCount: number;
  createdAt: unknown;
}

export default function ChurchPage() {
  const { id = '' } = useParams();
  const user = useSession((s) => s.user);
  const siteAdmin = useSession((s) => s.admin);
  const church = useDoc<Church>(id ? doc(db, 'churches', id) : null);
  const me = useDoc<ChurchMember>(id && user ? doc(db, 'churches', id, 'members', user.uid) : null);
  const [tab, setTab] = useTabParam<Tab>(TABS, 'home');

  if (church === undefined || me === undefined) {
    return (
      <>
        <PageHeader title="Church" back="/churches" />
        <PageSpinner />
      </>
    );
  }
  if (!church) {
    return (
      <>
        <PageHeader title="Church" back="/churches" />
        <EmptyState emoji="⛪" title="Church not found" action={<Link to="/churches" className="font-medium text-accent">Back to my churches</Link>}>
          It may have been removed, or the link is not quite right.
        </EmptyState>
      </>
    );
  }

  const isMember = Boolean(me);
  const isAdmin = me?.role === 'admin' || siteAdmin;
  const title = `${church.emoji} ${church.name}`;
  const subtitle = [church.verified ? '✓ Verified' : null, church.city || null].filter(Boolean).join(' · ') || undefined;

  if (!isMember && !siteAdmin) {
    return (
      <>
        <PageHeader title={title} subtitle={subtitle} back="/churches" />
        <Page>
          <Card className="flex flex-col items-center gap-3 py-8 text-center">
            <EmojiBadge emoji={church.emoji} color={church.color} size={64} />
            <h2 className="text-xl font-semibold text-ink">{church.name}</h2>
            {church.description && <p className="max-w-md whitespace-pre-wrap text-[15px] text-muted">{church.description}</p>}
            <p className="max-w-sm text-sm text-muted">You are not a member of this church yet. Ask one of its admins for the invite link, or join one of its groups.</p>
          </Card>
          {church.statementOfFaith && (
            <>
              <SectionTitle>Statement of faith</SectionTitle>
              <Card><LinkedText text={church.statementOfFaith} className="text-[15px] leading-relaxed text-ink" /></Card>
            </>
          )}
        </Page>
      </>
    );
  }

  const memberTabs: Tab[] = ['home', 'groups', 'prayer', 'plans'];
  const shown: Tab = (tab === 'reports' && !isAdmin) || (!isMember && memberTabs.includes(tab) && tab !== 'groups') ? (isMember ? 'home' : 'groups') : tab;
  const tabs: { id: Tab; label: string }[] = [
    ...(isMember ? ([{ id: 'home', label: 'Home' }] as const) : []),
    { id: 'groups', label: 'Groups' },
    ...(isMember ? ([{ id: 'prayer', label: 'Prayer' }, { id: 'plans', label: 'Plans' }] as const) : []),
    { id: 'members', label: 'Members' },
    { id: 'settings', label: 'Settings' },
    ...(isAdmin ? ([{ id: 'reports', label: 'Reports' }] as const) : []),
  ];

  return (
    <>
      <PageHeader
        title={title}
        subtitle={subtitle}
        back="/churches"
        actions={!isAdmin ? <Menu label="Church options" items={[{ label: 'Report this church', onSelect: () => openReport({ targetType: 'church', targetPath: `churches/${id}` }) }]} /> : undefined}
      />
      <Tabs tabs={tabs} value={shown} onChange={setTab} />
      <Page>
        {shown === 'home' && <HomeTab church={church} isAdmin={isAdmin} />}
        {shown === 'groups' && <GroupsTab church={church} isAdmin={isAdmin} />}
        {shown === 'prayer' && (
          <div className="space-y-3">
            <NewPrayerButton churchId={id} />
            <PrayerRequestList source={{ kind: 'church', id }} canModerate={isAdmin} />
          </div>
        )}
        {shown === 'plans' && <ChurchPlans churchId={id} isAdmin={isAdmin} />}
        {shown === 'members' && <MembersTab church={church} isAdmin={isAdmin} />}
        {shown === 'settings' && <SettingsTab church={church} isAdmin={isAdmin} isMember={isMember} />}
        {shown === 'reports' && isAdmin && <ReportsPanel scope={{ churchId: id }} />}
      </Page>
    </>
  );
}

// ----- home -----

function HomeTab({ church, isAdmin }: { church: WithId<Church>; isAdmin: boolean }) {
  const user = useSession((s) => s.user);
  const cid = church.id;
  const announcements = useQuery<Announcement>(query(collection(db, 'churches', cid, 'announcements'), orderBy('createdAt', 'desc'), limit(30)), `announcements:${cid}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<string | null>(null);

  const post = async () => {
    setBusy(true);
    if (await act('postAnnouncement', { churchId: cid, text: text.trim() }, 'Announcement posted.')) setText('');
    setBusy(false);
  };

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile value={church.memberCount} label={church.memberCount === 1 ? 'member' : 'members'} />
        <StatTile value={church.groupCount} label={church.groupCount === 1 ? 'group' : 'groups'} />
        <StatTile value={church.totalXp} label="XP earned together" />
        <StatTile value={church.activeThisWeek} label="in the Word this week" />
      </div>

      <SectionTitle>Announcements</SectionTitle>
      {isAdmin && (
        <Card className="mb-3 space-y-2">
          <Textarea aria-label="New announcement" placeholder="Share news with the whole church" value={text} maxLength={LIMITS.postTextMax} onChange={(e) => setText(e.target.value)} />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted">Every member is notified.</p>
            <Button busy={busy} disabled={!text.trim()} onClick={post}>Post</Button>
          </div>
        </Card>
      )}
      {!announcements ? (
        <PageSpinner />
      ) : announcements.length === 0 ? (
        <EmptyState emoji="📣" title="No announcements yet">{isAdmin ? 'Post news, service times, or an encouragement for everyone in the church.' : 'News from the church admins will show up here.'}</EmptyState>
      ) : (
        <ul className="space-y-3">
          {announcements.map((a) => {
            const path = `churches/${cid}/announcements/${a.id}`;
            const mine = a.authorUid === user?.uid;
            return (
              <li key={a.id}>
                <Card className="space-y-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={a.authorName} photo={a.authorPhoto} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">{a.authorName}</p>
                      <p className="text-xs text-muted">{timeAgo(tsMillis(a.createdAt))}</p>
                    </div>
                    <Menu
                      label="Announcement options"
                      items={[
                        ...(isAdmin ? [{ label: 'Delete', danger: true, onSelect: () => setDeleting(a.id) }] : []),
                        ...(!mine ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'announcement', targetPath: path }) }] : []),
                      ]}
                    />
                  </div>
                  <LinkedText text={a.text} className="text-[15px] leading-relaxed text-ink" />
                  <Reactions parentPath={path} counts={a.reactionCounts} />
                  <button type="button" aria-expanded={Boolean(open[a.id])} onClick={() => setOpen((o) => ({ ...o, [a.id]: !o[a.id] }))} className="h-9 text-sm text-muted hover:text-accent">
                    {open[a.id] ? 'Hide comments' : a.commentCount ? `${a.commentCount} ${a.commentCount === 1 ? 'comment' : 'comments'}` : 'Comment'}
                  </button>
                  {open[a.id] && <Comments parentPath={path} canModerate={isAdmin} />}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {church.statementOfFaith && (
        <>
          <SectionTitle>Statement of faith</SectionTitle>
          <Card><LinkedText text={church.statementOfFaith} className="text-[15px] leading-relaxed text-ink" /></Card>
        </>
      )}

      <ConfirmSheet open={Boolean(deleting)} onClose={() => setDeleting(null)} title="Delete this announcement?" confirmLabel="Delete" onConfirm={() => act('deleteAnnouncement', { churchId: cid, id: deleting! }, 'Announcement deleted.')}>
        The announcement and its comments will be removed for everyone.
      </ConfirmSheet>
    </div>
  );
}

// ----- groups -----

function GroupsTab({ church, isAdmin }: { church: WithId<Church>; isAdmin: boolean }) {
  const user = useSession((s) => s.user);
  const myGroupIds = useSession((s) => s.memberIndex.groupIds);
  const cid = church.id;
  // Members see the groups that chose to be listed; admins see every linked group.
  const groupsQuery = isAdmin ? query(collection(db, 'groups'), where('churchId', '==', cid)) : query(collection(db, 'groups'), where('churchId', '==', cid), where('listedInChurch', '==', true));
  const groups = useQuery<Group>(groupsQuery, `churchGroups:${cid}:${isAdmin}`);
  const sorted = useMemo(() => [...(groups ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [groups]);

  // Which listed groups I have already asked to join (I may read my own request).
  const others = sorted.filter((g) => !myGroupIds.includes(g.id));
  const myRequests = useDocs(user ? others.map((g) => `groups/${g.id}/joinRequests/${user.uid}`) : []);
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const ask = async (g: WithId<Group>) => {
    setAsking(g.id);
    if (await act('requestJoinGroup', { groupId: g.id }, `Request sent to the leaders of ${g.name}.`)) setAsked((a) => ({ ...a, [g.id]: true }));
    setAsking(null);
  };

  return (
    <div>
      {isAdmin && <PendingLinks churchId={cid} />}
      {!groups ? (
        <PageSpinner />
      ) : sorted.length === 0 ? (
        <EmptyState emoji="👥" title="No groups listed yet">
          A group leader can link their group to this church from the group's Settings, and choose to list it here so members can ask to join.
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">Groups that are part of this church, in alphabetical order.</p>
          <ul className="space-y-2">
            {sorted.map((g) => {
              const mine = myGroupIds.includes(g.id);
              const requested = asked[g.id] || Boolean(user && myRequests[`groups/${g.id}/joinRequests/${user.uid}`]);
              return (
                <li key={g.id}>
                  <Card className="flex flex-wrap items-center gap-3">
                    <EmojiBadge emoji={g.emoji} color={g.color} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">{g.name}</p>
                      {g.description && <p className="line-clamp-2 text-sm text-muted">{g.description}</p>}
                      <p className="text-xs text-muted">
                        {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                        {!g.listedInChurch && ' · Not listed for members'}
                      </p>
                    </div>
                    {mine ? (
                      <Link to={`/groups/${g.id}`} className="inline-flex h-8 items-center rounded-full border border-line bg-raised px-3 text-sm font-medium text-ink hover:bg-accent-soft">Open</Link>
                    ) : !g.listedInChurch ? null : requested ? (
                      <span className="text-sm text-muted">Asked to join</span>
                    ) : g.memberCount >= LIMITS.groupMembersMax ? (
                      <span className="text-sm text-muted">Full</span>
                    ) : (
                      <Button size="sm" busy={asking === g.id} onClick={() => void ask(g)}>Ask to join</Button>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** Groups waiting for an admin to approve their link. */
function PendingLinks({ churchId }: { churchId: string }) {
  const pending = useQuery<Group>(query(collection(db, 'groups'), where('churchPending', '==', churchId)), `churchPending:${churchId}`) ?? [];
  const [busy, setBusy] = useState<string | null>(null);

  const respond = async (g: WithId<Group>, accept: boolean) => {
    setBusy(g.id);
    await act('respondChurchLink', { churchId, groupId: g.id, accept }, accept ? `${g.name} is now part of the church.` : 'Request declined.');
    setBusy(null);
  };

  return (
    <div className="mb-4">
      <SectionTitle>Groups asking to be linked</SectionTitle>
      {pending.length === 0 ? (
        <p className="text-sm text-muted">No requests waiting. When a group leader asks to link a group, you get a notification and it appears here.</p>
      ) : (
        <ul className="space-y-2">
          {pending.map((g) => (
            <li key={g.id}>
              <Card className="flex flex-wrap items-center gap-3">
                <EmojiBadge emoji={g.emoji} color={g.color} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{g.name}</p>
                  {g.description && <p className="line-clamp-2 text-sm text-muted">{g.description}</p>}
                  <p className="text-xs text-muted">{g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" busy={busy === g.id} onClick={() => void respond(g, true)}>Approve</Button>
                  <Button size="sm" variant="secondary" disabled={busy === g.id} onClick={() => void respond(g, false)}>Decline</Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ----- members -----

function MembersTab({ church, isAdmin }: { church: WithId<Church>; isAdmin: boolean }) {
  const user = useSession((s) => s.user);
  const cid = church.id;
  const members = useQuery<ChurchMember>(collection(db, 'churches', cid, 'members'), `churchMembers:${cid}`);
  const [filter, setFilter] = useState('');
  const [removing, setRemoving] = useState<WithId<ChurchMember> | null>(null);
  const sorted = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return [...(members ?? [])]
      .filter((m) => !needle || m.displayName.toLowerCase().includes(needle) || m.username.toLowerCase().includes(needle))
      .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin') || a.displayName.localeCompare(b.displayName));
  }, [members, filter]);

  if (!members) return <PageSpinner />;
  return (
    <div>
      {members.length > 12 && <Input aria-label="Find a member" placeholder="Find a member" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <SectionTitle>{`${members.length} ${members.length === 1 ? 'member' : 'members'}`}</SectionTitle>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {sorted.map((m) => {
          const mine = m.id === user?.uid;
          return (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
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
              {m.role === 'admin' && <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent">Admin</span>}
              <Menu
                label={`Options for ${m.displayName}`}
                items={[
                  ...(isAdmin && m.role === 'member' ? [{ label: 'Make an admin', onSelect: () => void act('setChurchRole', { churchId: cid, uid: m.id, role: 'admin' }, `${m.displayName} is now an admin.`) }] : []),
                  ...(isAdmin && m.role === 'admin' ? [{ label: 'Make a member', onSelect: () => void act('setChurchRole', { churchId: cid, uid: m.id, role: 'member' }, `${m.displayName} is now a member.`) }] : []),
                  ...(isAdmin && !mine && m.role === 'member' ? [{ label: 'Remove from church', danger: true, onSelect: () => setRemoving(m) }] : []),
                  ...(!mine ? [{ label: 'Report profile', onSelect: () => openReport({ targetType: 'profile', targetPath: `users/${m.id}` }) }] : []),
                ]}
              />
            </li>
          );
        })}
      </ul>
      {sorted.length === 0 && <p className="mt-3 text-sm text-muted">No one matches that.</p>}
      {isAdmin && <p className="mt-3 text-xs text-muted">To remove an admin, make them a member first. A church always keeps at least one admin.</p>}
      <ConfirmSheet open={Boolean(removing)} onClose={() => setRemoving(null)} title={`Remove ${removing?.displayName ?? ''}?`} confirmLabel="Remove" onConfirm={() => act('removeChurchMember', { churchId: cid, uid: removing!.id }, 'Removed from the church.')}>
        They will no longer see announcements or the church prayer list, and prayer requests they shared only with the church will leave it. They stay in any groups they belong to.
      </ConfirmSheet>
    </div>
  );
}

// ----- settings -----

function SettingsTab({ church, isAdmin, isMember }: { church: WithId<Church>; isAdmin: boolean; isMember: boolean }) {
  const nav = useNavigate();
  const cid = church.id;
  const inviteCode = useInviteCode('churches', cid, church, isAdmin);
  const [leaving, setLeaving] = useState(false);
  const leave = async () => {
    try {
      await call('leaveChurch', { churchId: cid });
      toast(`You left ${church.name}.`);
      nav('/churches', { replace: true });
    } catch (e) {
      toastError(errorMessage(e));
    }
  };

  return (
    <div>
      {!isAdmin && (
        <Card className="flex items-center gap-3">
          <EmojiBadge emoji={church.emoji} color={church.color} />
          <div className="min-w-0">
            <p className="font-medium text-ink">{church.name}</p>
            {church.city && <p className="text-xs text-muted">{church.city}</p>}
            {church.description && <p className="whitespace-pre-wrap text-sm text-muted">{church.description}</p>}
          </div>
        </Card>
      )}

      {isAdmin && (
        <>
          <SectionTitle>Invite people</SectionTitle>
          <InviteCard code={inviteCode} name={church.name} onSet={(mode) => act('setChurchInvite', { churchId: cid, mode }, mode === 'disable' ? 'Invite link turned off.' : 'New invite link ready.')} />
          <Card className="mt-2">
            <Toggle
              checked={church.autoJoinFromGroups}
              onChange={(v) => void act('updateChurch', { churchId: cid, autoJoinFromGroups: v })}
              label="Add people who join a linked group"
              description="Someone who joins one of this church's groups becomes a church member too. The invitation tells them so before they join."
            />
          </Card>

          <SectionTitle>About the church</SectionTitle>
          <ChurchForm church={church} />
        </>
      )}

      {isMember && (
        <>
          <SectionTitle>Membership</SectionTitle>
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] text-ink">Leave this church</p>
              <p className="text-xs text-muted">You stay in your groups. If you are the only admin, make someone else an admin first.</p>
            </div>
            <Button variant="secondary" onClick={() => setLeaving(true)}>Leave</Button>
          </Card>
        </>
      )}
      <ConfirmSheet open={leaving} onClose={() => setLeaving(false)} title={`Leave ${church.name}?`} confirmLabel="Leave church" onConfirm={leave}>
        You will no longer see its announcements or prayer list, and prayer requests you shared only with the church will leave it. You stay in your groups.
      </ConfirmSheet>
    </div>
  );
}

function ChurchForm({ church }: { church: WithId<Church> }) {
  const [name, setName] = useState(church.name);
  const [city, setCity] = useState(church.city);
  const [description, setDescription] = useState(church.description);
  const [statementOfFaith, setStatement] = useState(church.statementOfFaith);
  const [emoji, setEmoji] = useState(church.emoji);
  const [color, setColor] = useState(church.color);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== church.name || city.trim() !== church.city || description.trim() !== church.description || statementOfFaith.trim() !== church.statementOfFaith || emoji !== church.emoji || color !== church.color;
  const save = async () => {
    setBusy(true);
    await act('updateChurch', { churchId: church.id, name: name.trim(), city: city.trim(), description: description.trim(), statementOfFaith: statementOfFaith.trim(), emoji, color }, 'Saved.');
    setBusy(false);
  };
  return (
    <Card className="space-y-4">
      <Field label="Name" error={name.trim().length > 0 && name.trim().length < 2 ? 'Use at least 2 characters.' : null}>
        {(id) => <Input id={id} value={name} maxLength={LIMITS.groupNameMax} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="City or region">
        {(id) => <Input id={id} value={city} maxLength={80} onChange={(e) => setCity(e.target.value)} />}
      </Field>
      <Field label="Description">
        {(id) => <Textarea id={id} value={description} maxLength={LIMITS.descriptionMax} onChange={(e) => setDescription(e.target.value)} />}
      </Field>
      <Field label="Statement of faith" hint="Shown on the church's home tab. Scripture references become links to the reader.">
        {(id) => <Textarea id={id} rows={8} value={statementOfFaith} maxLength={8000} onChange={(e) => setStatement(e.target.value)} />}
      </Field>
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink">Emoji</p>
        <EmojiPicker value={emoji} onChange={setEmoji} extra="⛪" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink">Color</p>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <Button busy={busy} disabled={!dirty || name.trim().length < 2} onClick={save}>Save changes</Button>
    </Card>
  );
}
