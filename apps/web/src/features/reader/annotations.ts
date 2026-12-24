import { collection, deleteDoc, doc, query, serverTimestamp, setDoc, where, addDoc, updateDoc, orderBy } from 'firebase/firestore';
import { parseRangeId, verseId, verseOrdinal, versesIn, type Annotation, type BookId, type HighlightColor, type VerseRange } from '@app/shared';
import { db } from '@/lib/firebase';
import { useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';

const col = (uid: string) => collection(db, 'users', uid, 'annotations');

/** Live annotations for one chapter. */
export function useChapterAnnotations(book: BookId, chapter: number): WithId<Annotation>[] {
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const lo = verseOrdinal(book, chapter, 0);
  const hi = verseOrdinal(book, chapter, 999);
  const q = user && profile ? query(col(user.uid), where('ord', '>=', lo), where('ord', '<=', hi)) : null;
  return useQuery<Annotation>(q, `ann:${user?.uid}:${Boolean(profile)}:${book}.${chapter}`) ?? [];
}

export function useAllAnnotations(): WithId<Annotation>[] | undefined {
  const user = useSession((s) => s.user);
  const q = user ? query(col(user.uid), orderBy('ord')) : null;
  return useQuery<Annotation>(q, `ann-all:${user?.uid}`);
}

/**
 * One highlight document per verse keeps toggling and recolouring simple and offline-safe. `existing` names the verses
 * already highlighted: their document is updated, not replaced, because the time it was made may not change.
 */
export async function setHighlight(uid: string, book: BookId, chapter: number, verses: number[], color: HighlightColor | null, existing: (verse: number) => boolean) {
  await Promise.all(
    verses.map((v) => {
      const id = verseId(book, chapter, v);
      const ref = doc(col(uid), `h_${id}`);
      if (!color) return deleteDoc(ref);
      if (existing(v)) return updateDoc(ref, { color, updatedAt: serverTimestamp() });
      return setDoc(ref, { type: 'highlight', ref: id, ord: verseOrdinal(book, chapter, v), color, text: '', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }),
  );
}

export async function toggleBookmark(uid: string, book: BookId, chapter: number, verse: number, on: boolean, label = '') {
  const id = verseId(book, chapter, verse);
  const ref = doc(col(uid), `b_${id}`);
  if (!on) return deleteDoc(ref);
  return setDoc(ref, { type: 'bookmark', ref: id, ord: verseOrdinal(book, chapter, verse), color: null, text: label, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

export const BOOKMARK_LABEL_MAX = 120;
export const bookmarkId = (book: BookId, chapter: number, verse: number) => `b_${verseId(book, chapter, verse)}`;

/** Changes the label of a bookmark that already exists (its id is the annotation id, `b_<verse id>`). */
export async function setBookmarkLabel(uid: string, annotationId: string, label: string) {
  return updateDoc(doc(col(uid), annotationId), { text: label.trim().slice(0, BOOKMARK_LABEL_MAX), updatedAt: serverTimestamp() });
}

export async function saveNote(uid: string, range: string, text: string, existingId?: string) {
  const r = parseRangeId(range);
  if (!r) throw new Error('Invalid reference');
  if (existingId) return updateDoc(doc(col(uid), existingId), { text, updatedAt: serverTimestamp() });
  return addDoc(col(uid), { type: 'note', ref: range, ord: verseOrdinal(r.book, r.c1, r.v1), color: null, text, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

export const deleteAnnotation = (uid: string, id: string) => deleteDoc(doc(col(uid), id));

/** Turns a set of selected verse numbers in one chapter into contiguous ranges. */
export function selectionToRanges(book: BookId, chapter: number, verses: number[]): VerseRange[] {
  const sorted = [...new Set(verses)].sort((a, b) => a - b);
  const out: VerseRange[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && last.v2 === v - 1) last.v2 = v;
    else out.push({ book, c1: chapter, v1: v, c2: chapter, v2: v });
  }
  return out;
}

export function noteCoversVerse(a: Annotation, book: BookId, chapter: number, verse: number): boolean {
  const r = parseRangeId(a.ref);
  if (!r || r.book !== book) return false;
  const o = verseOrdinal(book, chapter, verse);
  return o >= verseOrdinal(r.book, r.c1, r.v1) && o <= verseOrdinal(r.book, r.c2, r.v2);
}

export const chapterVerseCount = (book: BookId, chapter: number, t?: string) => versesIn(book, chapter, t);
