import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, doc, limit, query, where } from 'firebase/firestore';
import { computeStreak, formatDuration, type GroupMember, type Post, type UserStats } from '@app/shared';
import { Avatar, Button, Card, EmojiBadge, EmptyState, Menu, PageSpinner, SectionTitle, Sheet, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis, useDocs, useMyGroups, useProfile } from '@/lib/data';
import { useDoc, useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { StatTile } from '@/features/progress/charts';
import { todayLocal } from '@/features/sessions/api';
import { openReport } from '@/features/social/reportStore';

const friendshipId = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

/**
 * Groups both of us belong to. A member document is readable only by that group's members, so asking each of
 * my groups whether this person is in it reveals nothing I could not already see on the group's own screen.
 */
function GroupsInCommon({ uid, firstName }: { uid: string; firstName: string }) {
  const mine = useMyGroups();
  const members = useDocs<GroupMember>(mine.map((g) => `groups/${g.id}/members/${uid}`));
  const common = mine.filter((g) => members[`groups/${g.id}/members/${uid}`]);
  if (!common.length) return null;
  return (
    <section>
      <SectionTitle>Groups in common</SectionTitle>
      <ul className="space-y-2" aria-label={`Groups you and ${firstName} are both in`}>
        {common.map((g) => (
          <li key={g.id}>
            <Link to={`/groups/${g.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 hover:bg-raised">
              <EmojiBadge emoji={g.emoji} color={g.color} size={36} />
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{g.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Milestones this person chose to share with me. They arrive in my own home feed like any other post, so that
 * is where they are read from; nothing they kept private can show up here.
 */
function SharedMilestones({ uid, me, firstName, isMe, friends }: { uid: string; me: string; firstName: string; isMe: boolean; friends: boolean }) {
  const entries = useQuery<{ authorUid: string }>(query(collection(db, 'users', me, 'feed'), where('authorUid', '==', uid), limit(100)), `profile-feed:${me}:${uid}`);
  const posts = useDocs<Post>((entries ?? []).map((e) => `posts/${e.id}`));
  const milestones = (entries ?? [])
    .map((e) => posts[`posts/${e.id}`])
    .filter((p): p is NonNullable<typeof p> => Boolean(p) && p!.kind === 'milestone' && p!.authorUid === uid)
    .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
  if (!milestones.length) {
    if (!entries || !friends || isMe) return null;
    return <p className="text-sm text-muted">{firstName} has not shared any milestones with you yet.</p>;
  }
  return (
    <section>
      <SectionTitle>{isMe ? 'Milestones you shared' : 'Shared milestones'}</SectionTitle>
      <ul className="space-y-2" aria-label={isMe ? 'Milestones you shared' : `Milestones ${firstName} shared`}>
        {milestones.map((m) => (
          <li key={m.id}>
            <Link to={`/post/${m.id}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 hover:bg-raised">
              <span aria-hidden className="text-2xl">{m.emoji || '🏅'}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium text-ink">{m.text}</span>
                <span className="block text-xs text-muted">{timeAgo(tsMillis(m.createdAt))}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ProfilePage() {
  const { uid = '' } = useParams();
  const me = useSession((s) => s.user)!;
  const p = useProfile(uid);
  const isMe = uid === me.uid;
  const friendship = useDoc(isMe ? null : doc(db, 'friendships', friendshipId(me.uid, uid)));
  const sent = useDoc(isMe ? null : doc(db, 'friendRequests', `${me.uid}_${uid}`));
  const received = useDoc(isMe ? null : doc(db, 'friendRequests', `${uid}_${me.uid}`));
  const blocked = useDoc(isMe ? null : doc(db, 'blocks', `${me.uid}_${uid}`));
  const friends = Boolean(friendship);
  // Readable only when they chose to show progress to friends; otherwise this stays null.
  const stats = useDoc<UserStats>(friends && p?.showStatsToFriends ? doc(db, 'users', uid, 'private', 'stats') : null, [friends, p?.showStatsToFriends]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'remove' | 'block' | null>(null);

  const run = async (name: string, data: Record<string, unknown>, ok?: string) => {
    setBusy(true);
    try {
      await call(name, data);
      if (ok) toast(ok);
      setConfirm(null);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (p === undefined) return <PageSpinner />;
  if (p === null)
    return (
      <>
        <PageHeader title="Profile" back />
        <Page>
          <EmptyState emoji="🍃" title="This person could not be found" />
        </Page>
      </>
    );
  const streak = stats ? computeStreak(stats.activeDays ?? [], todayLocal(), stats.lateDays ?? []) : null;

  return (
    <>
      <PageHeader
        title={p.displayName}
        back
        actions={
          !isMe && (
            <Menu
              label="More"
              items={[
                ...(friends ? [{ label: 'Remove friend', danger: true, onSelect: () => setConfirm('remove') }] : []),
                blocked ? { label: 'Unblock', onSelect: () => void run('blockUser', { uid, block: false }, 'Unblocked.') } : { label: 'Block', danger: true, onSelect: () => setConfirm('block') },
                { label: 'Report', onSelect: () => openReport({ targetType: 'profile', targetPath: `users/${uid}` }) },
              ]}
            />
          )
        }
      />
      <Page className="space-y-5">
        <div className="flex items-center gap-4">
          <Avatar name={p.displayName} photo={p.photoURL} size={64} />
          <div className="min-w-0">
            <p className="truncate text-xl font-semibold text-ink">{p.displayName}</p>
            <p className="text-sm text-muted">@{p.username}{friends ? ' · Friend' : ''}</p>
          </div>
        </div>
        {p.bio && <p className="whitespace-pre-wrap text-[15px] text-ink">{p.bio}</p>}

        {!isMe && !blocked && (
          <div className="flex flex-wrap gap-2">
            {friends ? null : received ? (
              <>
                <Button busy={busy} onClick={() => run('respondFriendRequest', { from: uid, accept: true }, 'You are now friends.')}>Accept friend request</Button>
                <Button variant="ghost" onClick={() => run('respondFriendRequest', { from: uid, accept: false })}>Decline</Button>
              </>
            ) : sent ? (
              <Button variant="secondary" busy={busy} onClick={() => run('cancelFriendRequest', { to: uid })}>Request sent · Cancel</Button>
            ) : (
              <Button busy={busy} onClick={() => run('sendFriendRequest', { uid }, 'Request sent.')}>Add friend</Button>
            )}
          </div>
        )}
        {blocked && <Card className="text-sm text-muted">You have blocked this person. They cannot see what you share, and you will not see theirs.</Card>}

        {!isMe && !blocked && <GroupsInCommon uid={uid} firstName={p.displayName.split(' ')[0] ?? p.displayName} />}
        {!blocked && <SharedMilestones uid={uid} me={me.uid} firstName={p.displayName.split(' ')[0] ?? p.displayName} isMe={isMe} friends={friends} />}

        {stats && streak && (
          <section>
            <p className="mb-2 text-sm text-muted">{p.displayName.split(' ')[0]} shares their progress with friends.</p>
            <div className="grid grid-cols-3 gap-2">
              <StatTile label="Streak" value={String(streak.current)} sub="days" />
              <StatTile label="Active days" value={String(streak.totalActiveDays)} />
              <StatTile label="Time" value={formatDuration(stats.totalSeconds)} />
            </div>
          </section>
        )}
        {friends && !p.showStatsToFriends && <p className="text-sm text-muted">What {p.displayName.split(' ')[0]} shares with friends appears in your home feed.</p>}
      </Page>

      <Sheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'block' ? `Block ${p.displayName}?` : `Remove ${p.displayName} as a friend?`}
        footer={
          <Button variant="danger" block busy={busy} onClick={() => (confirm === 'block' ? run('blockUser', { uid, block: true }, 'Blocked.') : run('removeFriend', { uid }, 'Removed.'))}>
            {confirm === 'block' ? 'Block' : 'Remove friend'}
          </Button>
        }
      >
        <p className="text-[15px] text-muted">
          {confirm === 'block' ? 'You will no longer see each other’s posts or be able to send friend requests. They are not told. If you share a group, its leaders can help.' : 'You will stop seeing what each of you shares with friends. They are not told.'}
        </p>
      </Sheet>
    </>
  );
}
