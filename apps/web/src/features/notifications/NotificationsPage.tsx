import { Link } from 'react-router-dom';
import { collection, doc, limit, orderBy, query, updateDoc, writeBatch } from 'firebase/firestore';
import type { AppNotification } from '@app/shared';
import { Button, EmptyState, PageSpinner, cx, timeAgo } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { db } from '@/lib/firebase';
import { tsMillis } from '@/lib/data';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';

const EMOJI: Record<string, string> = { reaction: '❤️', comment: '💬', friend_request: '👋', friend_accept: '🤝', group_join: '👥', join_request: '🚪', join_accepted: '✅', nudge: '🕊️', group_badge: '🏅', group_level: '🎉', prayer_request: '🙏', prayed: '🙏', prayer_answered: '🙌', prayer_archive: '🗂️', plan_review: '📝', group_plan: '🗓️', announcement: '📣', church_link: '⛪', report: '🚩', admin: '🛠️', group_owner: '👑', group_accountability: '🤝', partner_read: '📖', partner_evening: '🌙', group_discussion: '💬', meetup: '📅', meetup_changed: '📅', meetup_cancelled: '📅', meetup_reminder: '⏰' };

export default function NotificationsPage() {
  const user = useSession((s) => s.user)!;
  const col = collection(db, 'users', user.uid, 'notifications');
  const items = useQuery<AppNotification>(query(col, orderBy('createdAt', 'desc'), limit(100)), `notifications:${user.uid}`);
  const unread = (items ?? []).filter((n) => !n.read);
  const markAll = async () => {
    const batch = writeBatch(db);
    unread.forEach((n) => batch.update(doc(col, n.id), { read: true }));
    await batch.commit().catch(() => {});
  };
  return (
    <>
      <PageHeader title="Notifications" back actions={unread.length > 0 ? <Button size="sm" variant="ghost" onClick={markAll}>Mark all read</Button> : <Link to="/settings#notifications" className="rounded-full px-3 py-2 text-sm font-medium text-accent hover:bg-accent-soft">Settings</Link>} />
      <Page>
        {!items ? (
          <PageSpinner />
        ) : !items.length ? (
          <EmptyState emoji="🔔" title="Nothing new">When someone encourages you, prays for you, or your group reaches something together, you will see it here.</EmptyState>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {items.map((n) => (
              <li key={n.id}>
                <Link to={n.link || '/'} onClick={() => !n.read && void updateDoc(doc(col, n.id), { read: true }).catch(() => {})} className={cx('flex gap-3 px-4 py-3 hover:bg-raised', !n.read && 'bg-accent-soft/50')}>
                  <span aria-hidden className="text-xl">{EMOJI[n.type] ?? '🔔'}</span>
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[15px] text-ink', !n.read && 'font-semibold')}>{n.title}</span>
                    {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                    <span className="block text-xs text-muted">{timeAgo(tsMillis(n.createdAt))}{!n.read && <span className="sr-only"> (unread)</span>}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Page>
    </>
  );
}
