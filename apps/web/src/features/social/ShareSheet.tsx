import { useEffect, useState } from 'react';
import { LIMITS, findProfanity } from '@app/shared';
import { Button, Sheet, Textarea, toast, toastError } from '@/components/ui';
import { Passage } from '@/components/Passage';
import { call, errorMessage } from '@/lib/firebase';
import { useSession } from '@/lib/session';
import { AudiencePicker, type AudienceValue } from './AudiencePicker';
import { closeShare, useShare } from './shareStore';

/** Composer for a post: plain encouragement, a verse with a note, or a milestone. Mounted once in App. */
export function ShareSheet() {
  const draft = useShare((s) => s.draft);
  const settings = useSession((s) => s.settings);
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<AudienceValue>({ groupIds: [], friends: false });
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState(false);

  useEffect(() => {
    if (!draft) return;
    setText(draft.kind === 'milestone' ? '' : draft.text);
    setAudience(draft.groupId ? { groupIds: [draft.groupId], friends: false } : { groupIds: settings.defaultGroupIds, friends: draft.kind === 'discussion' ? false : settings.defaultShareFriends });
    setWarned(false);
  }, [draft]);

  if (!draft) return null;
  const asking = draft.kind === 'discussion';
  const canSend = (audience.groupIds.length > 0 || (audience.friends && !asking)) && ((draft.kind !== 'text' && !asking) || text.trim().length > 0);

  const send = async () => {
    if (findProfanity(text).length && !warned) {
      setWarned(true);
      return toast('That includes a word some may find hurtful. Share again if you are sure.');
    }
    setBusy(true);
    try {
      await call('createPost', { kind: draft.kind, text: text.trim(), ref: draft.ref ?? null, milestoneId: draft.milestoneId ?? null, audience: { ...audience, churchIds: [] } });
      toast(asking ? 'Asked. Your group has been told.' : 'Shared.');
      closeShare();
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={closeShare} title={asking ? 'Ask your group' : draft.kind === 'milestone' ? 'Share this milestone' : draft.kind === 'note' ? 'Share a verse' : 'Share with your group'} footer={<Button block busy={busy} disabled={!canSend} onClick={send}>{asking ? 'Ask' : 'Share'}</Button>}>
      <div className="space-y-4">
        {draft.kind === 'milestone' && (
          <p className="flex items-center gap-3 rounded-2xl bg-accent-soft p-3 text-[15px] font-medium text-ink">
            <span aria-hidden className="text-2xl">{draft.emoji ?? '🎉'}</span>
            {draft.text}
          </p>
        )}
        {draft.ref && <Passage refId={draft.ref} compact showLink={false} />}
        <Textarea
          aria-label={asking ? 'Your question' : 'What would you like to say?'}
          placeholder={asking ? (draft.ref ? 'What would you like to ask about this passage?' : 'What would you like to ask or talk about?') : draft.kind === 'text' ? 'An encouragement or a thought…' : 'Add a few words (optional)'}
          rows={4}
          maxLength={LIMITS.postTextMax}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div>
          <p className="mb-2 text-sm font-medium text-ink">{asking ? 'Ask' : 'Share with'}</p>
          <AudiencePicker value={audience} onChange={setAudience} lockGroupId={draft.groupId} allowFriends={!asking} privateLabel="No one yet" />
        </div>
      </div>
    </Sheet>
  );
}
