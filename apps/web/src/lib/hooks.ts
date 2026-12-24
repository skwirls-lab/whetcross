import { useEffect, useState } from 'react';
import { onSnapshot, type DocumentData, type DocumentReference, type Query } from 'firebase/firestore';

export type WithId<T> = T & { id: string };

/** Live document. `undefined` while loading, `null` when missing or unreadable. */
export function useDoc<T = DocumentData>(ref: DocumentReference | null | undefined, deps: unknown[] = []): WithId<T> | null | undefined {
  const [value, setValue] = useState<WithId<T> | null | undefined>(undefined);
  const path = ref?.path ?? null;
  useEffect(() => {
    if (!ref) {
      setValue(null);
      return;
    }
    setValue(undefined);
    return onSnapshot(
      ref,
      (snap) => setValue(snap.exists() ? ({ id: snap.id, ...(snap.data() as T) } as WithId<T>) : null),
      () => setValue(null),
    );
  }, [path, ...deps]);
  return value;
}

/** Live query. `undefined` while loading. Pass `null` to skip. `key` must change when the query does. */
export function useQuery<T = DocumentData>(q: Query | null | undefined, key: string): WithId<T>[] | undefined {
  const [value, setValue] = useState<WithId<T>[] | undefined>(undefined);
  useEffect(() => {
    if (!q) {
      setValue([]);
      return;
    }
    setValue(undefined);
    return onSnapshot(
      q,
      (snap) => setValue(snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) }) as WithId<T>)),
      () => setValue([]),
    );
  }, [key]);
  return value;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
