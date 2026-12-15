import { collection, limit, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';

export function useUnreadCount(): number {
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const q = user && profile ? query(collection(db, 'users', user.uid, 'notifications'), where('read', '==', false), limit(20)) : null;
  return useQuery(q, `unread:${user?.uid ?? ''}:${Boolean(profile)}`)?.length ?? 0;
}
