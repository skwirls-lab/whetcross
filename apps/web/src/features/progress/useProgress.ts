import { useMemo } from 'react';
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore';
import { computeStreak, emptyCoverage, emptyStats, type Milestone, type UserCoverage, type UserDay, type UserStats } from '@app/shared';
import { db } from '@/lib/firebase';
import { useDoc, useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { todayLocal } from '@/features/sessions/api';

/** My stats, with the streak recomputed for today's date so it is right even before the server next runs. */
export function useMyStats() {
  const user = useSession((s) => s.user);
  const raw = useDoc<UserStats>(user ? doc(db, 'users', user.uid, 'private', 'stats') : null);
  const today = todayLocal();
  return useMemo(() => {
    const stats = { ...emptyStats(), ...(raw ?? {}) } as UserStats;
    const streak = computeStreak(stats.activeDays ?? [], today, stats.lateDays ?? []);
    return { loading: raw === undefined, stats, streak, activeToday: (stats.activeDays ?? []).includes(today), today };
  }, [raw, today]);
}

export function useMyCoverage(): UserCoverage | undefined {
  const user = useSession((s) => s.user);
  const raw = useDoc<UserCoverage>(user ? doc(db, 'users', user.uid, 'private', 'coverage') : null);
  return raw === undefined ? undefined : { ...emptyCoverage(), ...(raw ?? {}) };
}

/** Day totals from a start date onward, for the heat map and charts. */
export function useMyDays(from: string) {
  const user = useSession((s) => s.user);
  return useQuery<UserDay>(user ? query(collection(db, 'users', user.uid, 'days'), where('date', '>=', from), orderBy('date', 'asc'), limit(800)) : null, `days:${user?.uid}:${from}`);
}

export function useMyMilestones() {
  const user = useSession((s) => s.user);
  return useQuery<Milestone>(user ? query(collection(db, 'users', user.uid, 'milestones'), orderBy('earnedAt', 'desc'), limit(200)) : null, `milestones:${user?.uid}`);
}
