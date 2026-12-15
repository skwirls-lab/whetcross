import { Timestamp, collection, deleteDoc, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { chaptersForPassages, sessionInputSchema, toLocalDate, type PlanRef, type SessionInput } from '@app/shared';
import { db } from '@/lib/firebase';
import { useSession } from '@/lib/session';

export interface SaveSessionArgs {
  /** Reuse an id to edit, or to make an auto-logged sitting idempotent. */
  id?: string;
  input: SessionInput;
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
  const data = {
    ...input,
    uid: user.uid,
    chapters: chaptersForPassages(input.passages),
    startedAt: args.startedAt ? Timestamp.fromMillis(args.startedAt) : null,
    endedAt: args.endedAt ? Timestamp.fromMillis(args.endedAt) : null,
    planRef: args.planRef ?? null,
    updatedAt: serverTimestamp(),
  };
  if (args.isEdit) batch.update(ref, data);
  else batch.set(ref, { ...data, createdAt: serverTimestamp() });
  const noteRef = doc(db, 'sessions', id, 'private', 'note');
  const note = (args.note ?? '').trim();
  if (note) batch.set(noteRef, { uid: user.uid, text: note, updatedAt: serverTimestamp() });
  else if (args.isEdit) batch.delete(noteRef);
  // Do not await the server: offline writes resolve only on sync, and the local cache is already updated.
  void batch.commit().catch((e) => console.error('Session save failed', e));
  return id;
}

export async function deleteSession(id: string) {
  await deleteDoc(doc(db, 'sessions', id, 'private', 'note')).catch(() => {});
  await deleteDoc(doc(db, 'sessions', id));
}

export async function loadNote(id: string): Promise<string> {
  const snap = await getDoc(doc(db, 'sessions', id, 'private', 'note')).catch(() => null);
  return (snap?.data()?.text as string) ?? '';
}

export const todayLocal = () => toLocalDate(new Date(), useSession.getState().settings.timeZone);
