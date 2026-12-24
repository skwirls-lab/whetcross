/** Small data hooks shared by many screens. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigationType } from 'react-router-dom';
import { collection, doc, limit as qLimit, onSnapshot, orderBy, query, where, type DocumentData, type Query } from 'firebase/firestore';
import type { Group, GroupMember, UserProfile } from '@app/shared';
import { db } from './firebase';
import { useOnline, type WithId } from './hooks';
import { useSession } from './session';

/**
 * Live documents for a list of paths. A document that is missing or that the reader may not see is `null`;
 * `undefined` means it has not loaded yet.
 */
export function useDocs<T = DocumentData>(paths: string[]): Record<string, WithId<T> | null | undefined> {
  const key = paths.join('|');
  const [state, setState] = useState<Record<string, WithId<T> | null | undefined>>({});
  useEffect(() => {
    const wanted = new Set(paths);
    setState((s) => Object.fromEntries(Object.entries(s).filter(([p]) => wanted.has(p))));
    const subs = paths.map((p) =>
      onSnapshot(
        doc(db, p),
        (snap) => setState((s) => ({ ...s, [p]: snap.exists() ? ({ id: snap.id, ...(snap.data() as T) } as WithId<T>) : null })),
        () => setState((s) => ({ ...s, [p]: null })),
      ),
    );
    return () => subs.forEach((u) => u());
  }, [key]);
  return state;
}

/** Which of these groups the signed-in person helps lead. An administrator helps lead all of them. */
export function useLedGroups(groupIds: string[]): string[] {
  const uid = useSession((s) => s.user?.uid);
  const admin = useSession((s) => s.admin);
  const mine = useSession((s) => s.memberIndex.groupIds);
  const shared = groupIds.filter((g) => mine.includes(g));
  const rows = useDocs<GroupMember>(uid ? shared.map((g) => `groups/${g}/members/${uid}`) : []);
  return admin ? groupIds : shared.filter((g) => ['owner', 'leader'].includes(rows[`groups/${g}/members/${uid}`]?.role ?? ''));
}

/** The groups the signed-in user belongs to, in a stable order. */
export function useMyGroups(): WithId<Group>[] {
  const ids = useSession((s) => s.memberIndex.groupIds);
  const docs = useDocs<Group>(ids.map((g) => `groups/${g}`));
  return useMemo(() => ids.map((g) => docs[`groups/${g}`]).filter((g): g is WithId<Group> => Boolean(g)), [ids, docs]);
}

const profileCache = new Map<string, UserProfile | null>();

/** Another person's public profile. */
export function useProfile(uid: string | null | undefined): UserProfile | null | undefined {
  const [p, setP] = useState<UserProfile | null | undefined>(uid ? profileCache.get(uid) : null);
  useEffect(() => {
    if (!uid) return setP(null);
    return onSnapshot(
      doc(db, 'users', uid),
      (s) => {
        const v = s.exists() ? (s.data() as UserProfile) : null;
        profileCache.set(uid, v);
        setP(v);
      },
      () => setP(null),
    );
  }, [uid]);
  return p;
}

/** How far down each list was read, so that going back to it finds the same length again. */
const pagesRead = new Map<string, number>();

/** The number of pages to show of a list. Kept when coming back to it; a fresh visit starts with one. */
function usePages(list: string): [number, () => void] {
  const back = useNavigationType() === 'POP';
  const [pages, setPages] = useState(() => (back ? (pagesRead.get(list) ?? 1) : 1));
  useEffect(() => {
    pagesRead.set(list, pages);
  }, [list, pages]);
  return [pages, () => setPages((n) => n + 1)];
}

/**
 * A live list that grows a page at a time. Asking for more keeps what is on screen, and the list is only said to have
 * ended once the server has answered: this device's own copy answers first, with just the part already read, and taking
 * that for the end would remove "Show more" and make the page jump. `list` names the list and must change with the query.
 */
export function usePagedList<T = DocumentData>(make: (max: number) => Query | null, list: string, pageSize: number) {
  const online = useOnline();
  const [pages, more] = usePages(list);
  const key = `${list}:${pages}`;
  const [got, setGot] = useState<{ list: string; key: string; items: WithId<T>[]; confirmed: boolean } | null>(null);
  useEffect(() => {
    const q = make(pages * pageSize);
    if (!q) {
      setGot({ list, key, items: [], confirmed: true });
      return;
    }
    return onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => setGot({ list, key, items: snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }) as WithId<T>), confirmed: !snap.metadata.fromCache }),
      () => setGot({ list, key, items: [], confirmed: true }),
    );
  }, [key]);
  const items = got?.list === list ? got.items : undefined;
  // Offline, the device's own copy is all there is to wait for.
  const growing = pages > 1 && !(got?.key === key && (got.confirmed || !online));
  return { items, more, pages, growing, hasMore: growing || (items?.length ?? 0) >= pages * pageSize };
}

/** A feed is a list of small entries pointing at posts; this pages through the entries, newest first. */
export function useFeedEntries(path: string | null, pageSize = 20, kind?: string) {
  const { items: entries, ...rest } = usePagedList<{ postId: string; authorUid: string; pinned?: boolean }>(
    (max) => (path ? query(collection(db, path), ...(kind ? [where('kind', '==', kind)] : []), orderBy('createdAt', 'desc'), qLimit(max)) : null),
    `${path}:${kind ?? ''}`,
    pageSize,
  );
  return { entries, ...rest };
}

export const tsMillis = (t: unknown): number => (t && typeof (t as { toMillis?: unknown }).toMillis === 'function' ? (t as { toMillis(): number }).toMillis() : Date.now());
