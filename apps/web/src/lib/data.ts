/** Small data hooks shared by many screens. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigationType } from 'react-router-dom';
import { collection, doc, limit as qLimit, onSnapshot, orderBy, query, where, type DocumentData } from 'firebase/firestore';
import type { Group, UserProfile } from '@app/shared';
import { db } from './firebase';
import { useKept, useQuery, type WithId } from './hooks';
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
export function usePages(list: string): [number, () => void] {
  const back = useNavigationType() === 'POP';
  const [pages, setPages] = useState(() => (back ? (pagesRead.get(list) ?? 1) : 1));
  useEffect(() => {
    pagesRead.set(list, pages);
  }, [list, pages]);
  return [pages, () => setPages((n) => n + 1)];
}

/** A feed is a list of small entries pointing at posts; this pages through the entries, newest first. */
export function useFeedEntries(path: string | null, pageSize = 20, kind?: string) {
  const list = `${path}:${kind ?? ''}`;
  const [pages, more] = usePages(list);
  const q = path ? query(collection(db, path), ...(kind ? [where('kind', '==', kind)] : []), orderBy('createdAt', 'desc'), qLimit(pages * pageSize)) : null;
  const loaded = useQuery<{ postId: string; authorUid: string; pinned?: boolean }>(q, `${list}:${pages}`);
  const entries = useKept(loaded, list);
  return { entries, more, loading: loaded === undefined, hasMore: loaded === undefined || loaded.length >= pages * pageSize };
}

export const tsMillis = (t: unknown): number => (t && typeof (t as { toMillis?: unknown }).toMillis === 'function' ? (t as { toMillis(): number }).toMillis() : Date.now());
