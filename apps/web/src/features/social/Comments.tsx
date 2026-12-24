import { useState } from 'react';
import { Link } from 'react-router-dom';
import { addDoc, collection, deleteDoc, doc, orderBy, query, serverTimestamp, updateDoc, limit } from 'firebase/firestore';
import { LIMITS, findProfanity, type Comment } from '@app/shared';
import { Avatar, Button, Menu, Textarea, timeAgo, toast, toastError } from '@/components/ui';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis } from '@/lib/data';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openReport } from './reportStore';

/**
 * Comments under any parent document (a post, a prayer request, an announcement, a plan day).
 * `canModerate` lets the person it is under, a leader, or an admin remove other people's comments.
 */
export function Comments({ parentPath, canModerate, placeholder = 'Add a comment', emptyText = 'No comments yet.' }: { parentPath: string; canModerate?: boolean; placeholder?: string; emptyText?: string }) {
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const admin = useSession((s) => s.admin);
  const col = collection(db, `${parentPath}/comments`);
  const comments = useQuery<Comment>(query(col, orderBy('createdAt', 'asc'), limit(200)), `comments:${parentPath}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [warned, setWarned] = useState(false);

  const send = async () => {
    const body = text.trim();
    if (!body || !user || !profile) return;
    if (findProfanity(body).length && !warned) {
      setWarned(true);
      return toast('That includes a word some may find hurtful. Send again if you are sure.');
    }
    setBusy(true);
    try {
      await addDoc(col, { authorUid: user.uid, authorName: profile.displayName, authorPhoto: profile.photoURL, text: body, createdAt: serverTimestamp(), editedAt: null });
      setText('');
      setWarned(false);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing?.text.trim()) return;
    try {
      await updateDoc(doc(col, editing.id), { text: editing.text.trim(), editedAt: serverTimestamp() });
      setEditing(null);
    } catch (e) {
      toastError(errorMessage(e));
    }
  };

  const remove = async (id: string, mine: boolean) => {
    try {
      if (mine) await deleteDoc(doc(col, id));
      else {
        await call('removeComment', { path: `${parentPath}/comments/${id}` });
        toast('Comment removed.');
      }
    } catch (e) {
      toastError(errorMessage(e));
    }
  };

  return (
    <section aria-label="Comments" className="space-y-4">
      {comments && comments.length === 0 && <p className="text-sm text-muted">{emptyText}</p>}
      <ul className="space-y-4">
        {(comments ?? []).map((c) => {
          const mine = c.authorUid === user?.uid;
          return (
            <li key={c.id} className="flex gap-3">
              <Link to={`/u/${c.authorUid}`} aria-label={c.authorName}>
                <Avatar name={c.authorName} photo={c.authorPhoto} size={32} />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm">
                  <Link to={`/u/${c.authorUid}`} className="font-semibold text-ink hover:underline">{c.authorName}</Link>
                  <span className="text-xs text-muted">{timeAgo(tsMillis(c.createdAt))}{c.editedAt ? ' · edited' : ''}</span>
                  <span className="ml-auto">
                    <Menu
                      label="Comment options"
                      items={[
                        ...(mine ? [{ label: 'Edit', onSelect: () => setEditing({ id: c.id, text: c.text }) }] : []),
                        ...(mine || canModerate || admin ? [{ label: mine ? 'Delete' : 'Remove', danger: true, onSelect: () => void remove(c.id, mine) }] : []),
                        ...(!mine ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'comment', targetPath: `${parentPath}/comments/${c.id}` }) }] : []),
                      ]}
                    />
                  </span>
                </div>
                {editing?.id === c.id ? (
                  <div className="mt-1 space-y-2">
                    <Textarea aria-label="Edit comment" value={editing.text} maxLength={LIMITS.commentMax} onChange={(e) => setEditing({ id: c.id, text: e.target.value })} />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={saveEdit}>Save</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap break-words text-[15px] text-ink">{c.text}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {user && profile && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Textarea aria-label={placeholder} placeholder={placeholder} rows={1} value={text} maxLength={LIMITS.commentMax} onChange={(e) => setText(e.target.value)} className="min-h-10" />
          <Button type="submit" busy={busy} disabled={!text.trim()}>Send</Button>
        </form>
      )}
    </section>
  );
}
