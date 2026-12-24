import { Timestamp, collection, deleteDoc, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { chaptersForPassages, sessionInputSchema, toLocalDate, type PlanRef, type SessionInput } from '@app/shared';
import { db } from '@/lib/firebase';
import { useSession } from '@/lib/session';

export interface SaveSessionArgs {
  /** Reuse an id to edit, or to make an auto-logged sitting idempotent. */
  id?: string;
  input: SessionInput;
  /** The private note. When editing, an empty string removes it and leaving it out keeps whatever is stored. */
  note?: string;
  startedAt?: number | null;
  endedAt?: number | null;
  planRef?: PlanRef | null;
  isEdit?: boolean;
}

export const newSessionId = () => doc(collection(db, 'sessions')).id;

/** Writes a session and its private note in one batch. Works offline; Functions update stats when it syncs. */
export async function saveSession(args: SaveSessionArgs): Promise<string> {
  const { user } = useSession.getState();
  if (!user) throw new Error('Sign in to log your time.');
  const input = sessionInputSchema.parse(args.input);
  const id = args.id ?? newSessionId();
  const ref = doc(db, 'sessions', id);
  const batch = writeBatch(db);
  const data = { ...input, uid: user.uid, chapters: chaptersForPassages(input.passages), updatedAt: serverTimestamp() };
  if (args.isEdit) {
    // What the form does not show (when it was read, how it was logged, its plan day) stays as it is.
    const { auto: _auto, ...shown } = data;
    batch.update(ref, shown);
  } else {
    batch.set(ref, {
      ...data,
      startedAt: args.startedAt ? Timestamp.fromMillis(args.startedAt) : null,
      endedAt: args.endedAt ? Timestamp.fromMillis(args.endedAt) : null,
      planRef: args.planRef ?? null,
      createdAt: serverTimestamp(),
    });
  }
  const noteRef = doc(db, 'sessions', id, 'private', 'note');
  const note = (args.note ?? '').trim();
  if (note) batch.set(noteRef, { uid: user.uid, text: note, updatedAt: serverTimestamp() });
  else if (args.isEdit && args.note !== undefined) batch.delete(noteRef);
  // Do not await the server: offline writes resolve only on sync, and the local cache is already updated.
  void batch.commit().catch((e) => console.error('Session save failed', e));
  return id;
}

export async function deleteSession(id: string) {
  await deleteDoc(doc(db, 'sessions', id, 'private', 'note')).catch(() => {});
  await deleteDoc(doc(db, 'sessions', id));
}

/** The private note of an entry, '' when it has none, or null when it could not be looked up (offline, say). */
export async function loadNote(id: string): Promise<string | null> {
  const snap = await getDoc(doc(db, 'sessions', id, 'private', 'note')).catch(() => null);
  return snap ? ((snap.data()?.text as string | undefined) ?? '') : null;
}

export const todayLocal = () => toLocalDate(new Date(), useSession.getState().settings.timeZone);
