import { Fragment, memo } from 'react';
import { Link } from 'react-router-dom';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { REACTIONS, REACTION_EMOJI, SESSION_TYPE_LABEL, findReferences, formatDuration, formatRange, parseRangeId, rangeId, type Post, type Reaction, type ReactionDoc } from '@app/shared';
import { Avatar, Card, Menu, cx, timeAgo, toastError } from '@/components/ui';
import { Passage, readerLink } from '@/components/Passage';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis } from '@/lib/data';
import { useDoc, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openReport } from './reportStore';

const REACTION_LABEL: Record<Reaction, string> = { pray: 'Praying', heart: 'Love', fire: 'Encouraged', amen: 'Amen' };

/** Text with any Bible references turned into links to the reader. */
export function LinkedText({ text, className }: { text: string; className?: string }) {
  const found = findReferences(text, { strict: true });
  if (!found.length) return <p className={cx('whitespace-pre-wrap break-words', className)}>{text}</p>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  found.forEach((f, i) => {
    if (f.start > at) parts.push(<Fragment key={`t${i}`}>{text.slice(at, f.start)}</Fragment>);
    parts.push(
      <Link key={`r${i}`} to={readerLink(rangeId(f.ranges[0]!))} className="font-medium text-accent hover:underline">
        {text.slice(f.start, f.end)}
      </Link>,
    );
    at = f.end;
  });
  if (at < text.length) parts.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <p className={cx('whitespace-pre-wrap break-words', className)}>{parts}</p>;
}

export function PassageLinks({ passages }: { passages: string[] }) {
  return (
    <span>
      {passages.map((p, i) => {
        const r = parseRangeId(p);
        return r ? (
          <Fragment key={p}>
            {i > 0 && '; '}
            <Link to={readerLink(p)} className="font-semibold text-accent hover:underline">{formatRange(r)}</Link>
          </Fragment>
        ) : null;
      })}
    </span>
  );
}

export function Reactions({ parentPath, counts }: { parentPath: string; counts?: Partial<Record<string, number>> }) {
  const user = useSession((s) => s.user);
  const mine = useDoc<ReactionDoc>(user ? doc(db, `${parentPath}/reactions/${user.uid}`) : null);
  const toggle = async (type: Reaction) => {
    if (!user) return;
    const ref = doc(db, `${parentPath}/reactions/${user.uid}`);
    try {
      if (mine?.type === type) await deleteDoc(ref);
      else await setDoc(ref, { type, createdAt: serverTimestamp() });
    } catch (e) {
      toastError(errorMessage(e));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Reactions">
      {REACTIONS.map((r) => {
        // Show my own choice at once, before the server recount arrives.
        const stored = counts?.[r] ?? 0;
        const active = mine?.type === r;
        const count = Math.max(stored, active ? 1 : 0);
        return (
          <button
            key={r}
            type="button"
            aria-pressed={active}
            aria-label={`${REACTION_LABEL[r]}${count ? `, ${count}` : ''}`}
            onClick={() => void toggle(r)}
            className={cx('flex h-8 items-center gap-1 rounded-full border px-2.5 text-sm transition', active ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:bg-raised')}
          >
            <span aria-hidden>{REACTION_EMOJI[r]}</span>
            {count > 0 && <span>{count}</span>}
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  post: WithId<Post>;
  /** Set when shown inside a group, to enable leader tools for that group. */
  groupId?: string;
  canModerate?: boolean;
  pinned?: boolean;
  /** Full view (the post page): no "comments" link. */
  full?: boolean;
}

export const PostCard = memo(function PostCard({ post, groupId, canModerate, pinned, full }: Props) {
  const user = useSession((s) => s.user);
  const admin = useSession((s) => s.admin);
  const mine = post.authorUid === user?.uid;
  const system = post.authorUid === 'system';
  const s = post.session;

  const act = async (name: string, data: Record<string, unknown>) => {
    try {
      await call(name, data);
    } catch (e) {
      toastError(errorMessage(e));
    }
  };

  const items = [
    ...(canModerate && groupId ? [{ label: pinned ? 'Unpin' : 'Pin to top', onSelect: () => void act('pinPost', { postId: post.id, groupId, pinned: !pinned }) }] : []),
    ...(mine || admin ? [{ label: post.kind === 'session' ? 'Stop sharing' : 'Delete', danger: true, onSelect: () => void act('deletePost', { postId: post.id }) }] : []),
    ...(!mine && canModerate && groupId ? [{ label: 'Remove from group', danger: true, onSelect: () => void act('deletePost', { postId: post.id, groupId }) }] : []),
    ...(!mine && !system ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'post', targetPath: `posts/${post.id}`, groupId }) }] : []),
  ];

  if (post.kind === 'group_event') {
    // The app's own notices need no tools, except one that carries a member's words: the title of a meetup.
    const gid = groupId ?? post.groupIds[0];
    const eventItems = [
      ...(canModerate && groupId ? [{ label: 'Remove from the feed', danger: true, onSelect: () => void act('deletePost', { postId: post.id, groupId }) }] : []),
      ...(post.meetupId && gid ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'meetup', targetPath: `groups/${gid}/meetups/${post.meetupId}`, groupId: gid }) }] : []),
    ];
    return (
      <Card className="flex items-center gap-3 border-dashed bg-accent-soft/40">
        <span aria-hidden className="text-2xl">{post.emoji ?? '🎉'}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] text-ink">{post.text}</p>
          <p className="text-xs text-muted">{post.authorName} · {timeAgo(tsMillis(post.createdAt))}</p>
        </div>
        {eventItems.length > 0 && <Menu label="Notice options" items={eventItems} />}
      </Card>
    );
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-center gap-3">
        <Link to={`/u/${post.authorUid}`} aria-label={post.authorName}>
          <Avatar name={post.authorName} photo={post.authorPhoto} />
        </Link>
        <div className="min-w-0 flex-1">
          <Link to={`/u/${post.authorUid}`} className="block truncate font-semibold text-ink hover:underline">{post.authorName}</Link>
          <p className="text-xs text-muted">
            {timeAgo(tsMillis(post.createdAt))}
            {pinned && ' · Pinned'}
          </p>
        </div>
        {items.length > 0 && <Menu label="Post options" items={items} />}
      </div>

      {post.kind === 'session' && s && (
        <div className="space-y-1">
          <p className="text-[15px] text-ink">
            <span className="font-medium">{s.title || SESSION_TYPE_LABEL[s.type]}</span>
            {s.durationSec ? <span className="text-muted"> · {formatDuration(s.durationSec)}</span> : null}
          </p>
          {s.passages.length > 0 && <p className="text-[15px]"><PassageLinks passages={s.passages} /></p>}
        </div>
      )}
      {post.kind === 'discussion' && (
        <p className="flex items-center gap-2 text-sm font-medium text-accent">
          <span aria-hidden className="text-lg">💬</span>
          Question for the group
        </p>
      )}
      {(post.kind === 'note' || post.kind === 'discussion') && post.ref && <Passage refId={post.ref} compact />}
      {(post.kind === 'milestone' || post.kind === 'prayer_answered' || post.kind === 'plan_complete') && (
        <p className="flex items-center gap-2 text-sm font-medium text-gold">
          <span aria-hidden className="text-xl">{post.emoji ?? '🎉'}</span>
          {post.kind === 'prayer_answered' ? 'Answered prayer' : post.kind === 'milestone' ? 'Milestone' : 'Plan finished'}
        </p>
      )}
      {post.text && <LinkedText text={post.text} className="text-[15px] leading-relaxed text-ink" />}

      <div className="flex items-center justify-between gap-2 pt-1">
        <Reactions parentPath={`posts/${post.id}`} counts={post.reactionCounts} />
        {!full && (
          <Link to={`/post/${post.id}`} className="shrink-0 text-sm text-muted hover:text-accent">
            {post.kind === 'discussion' ? (post.commentCount ? `${post.commentCount} ${post.commentCount === 1 ? 'reply' : 'replies'}` : 'Reply') : post.commentCount ? `${post.commentCount} ${post.commentCount === 1 ? 'comment' : 'comments'}` : 'Comment'}
          </Link>
        )}
      </div>
    </Card>
  );
});
