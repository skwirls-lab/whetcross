import { useEffect, useState } from 'react';
import { LIMITS, findProfanity } from '@app/shared';
import { Button, Chip, Sheet, Textarea, toast, toastError } from '@/components/ui';
import { call, errorMessage } from '@/lib/firebase';

export type NudgeKind = 'praying' | 'cheering';
export interface NudgeTarget {
  uid: string;
  name: string;
  kind: NudgeKind;
  /** How their day stands, where the caller knows it: "Read today, 12 min". */
  status?: string;
  /** Already encouraged today from this screen. */
  sent?: boolean;
}

/**
 * Sends an encouragement to one member of a group, with a few words of the sender's own if they like. `onSent`
 * runs when it went, and also when today's was already sent, so the caller can show "Sent today" either way.
 */
export function NudgeSheet({ groupId, target, onClose, onSent }: { groupId: string; target: NudgeTarget | null; onClose: () => void; onSent: (uid: string) => void }) {
  const [kind, setKind] = useState<NudgeKind>('cheering');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState(false);
  useEffect(() => {
    if (!target) return;
    setKind(target.kind);
    setNote('');
    setWarned(false);
  }, [target]);
  if (!target) return null;

  const send = async () => {
    const text = note.trim();
    if (text && findProfanity(text).length && !warned) {
      setWarned(true);
      return toast('That includes a word some may find hurtful. Send again if you are sure.');
    }
    setBusy(true);
    try {
      await call('sendNudge', { groupId, uid: target.uid, kind, ...(text ? { note: text } : {}) });
      // Whether they have these switched on is theirs to know, so the message is the same either way.
      toast(`Encouragement sent to ${target.name}.`);
      onSent(target.uid);
      onClose();
    } catch (e) {
      toastError(errorMessage(e));
      if ((e as { code?: string })?.code?.includes('resource-exhausted')) {
        onSent(target.uid);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={`Encourage ${target.name}`} footer={<Button block busy={busy} disabled={target.sent} onClick={send}>{target.sent ? 'Sent today' : 'Send'}</Button>}>
      <div className="space-y-4">
        {target.status && <p className="text-[15px] text-ink">{target.status}.</p>}
        <div className="flex flex-wrap gap-2" role="group" aria-label="What to send">
          <Chip active={kind === 'praying'} onClick={() => setKind('praying')}>🙏 Praying for you</Chip>
          <Chip active={kind === 'cheering'} onClick={() => setKind('cheering')}>🎉 Cheering you on</Chip>
        </div>
        <Textarea aria-label="Add a few words (optional)" placeholder="Add a few words of your own (optional)" rows={3} maxLength={LIMITS.nudgeNoteMax} value={note} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-muted">Only {target.name} sees this. One encouragement a day to each person.</p>
      </div>
    </Sheet>
  );
}
