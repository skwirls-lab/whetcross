import { useState } from 'react';
import { AREAS, FEEDBACK_KINDS, FEEDBACK_MAX, type Area, type FeedbackKind } from '@app/shared';
import { Button, Chip, Field, Select, Sheet, Textarea, Toggle, toast, toastError } from '@/components/ui';
import { call, errorMessage } from '@/lib/firebase';
import { VERSION, thisDevice } from '@/lib/device';
import { useSession } from '@/lib/session';
import { EMPTY, closeFeedback, useFeedback } from './feedbackStore';

/** The one place to write to the people who look after the app. Mounted once in App. */
export function FeedbackSheet() {
  const { open, last, draft } = useFeedback();
  const email = useSession((s) => s.user?.email);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof draft>) => useFeedback.setState({ draft: { ...draft, ...patch } });
  const area = draft.area ?? last.area;
  const send = async () => {
    setBusy(true);
    try {
      // Which screen exactly is only said if it is the part they chose.
      await call('sendFeedback', { kind: draft.kind, area, screen: area === last.area ? last.screen : null, text: draft.text.trim(), device: thisDevice(), version: VERSION, mayReply: draft.mayReply });
      toast('Thank you. We read every one.');
      useFeedback.setState({ open: false, draft: EMPTY });
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={closeFeedback} title="Send feedback" footer={<Button block busy={busy} disabled={draft.text.trim().length < 3} onClick={() => void send()}>Send</Button>}>
      <div className="space-y-4">
        <div role="group" aria-label="What kind of feedback" className="flex flex-wrap gap-2">
          {(Object.entries(FEEDBACK_KINDS) as [FeedbackKind, string][]).map(([k, label]) => (
            <Chip key={k} active={draft.kind === k} onClick={() => set({ kind: k })}>{label}</Chip>
          ))}
        </div>
        <Field label="Which part of the app?">
          {(id) => (
            <Select id={id} value={area} onChange={(e) => set({ area: e.target.value as Area })}>
              {(Object.entries(AREAS) as [Area, string][]).map(([a, label]) => <option key={a} value={a}>{label}</option>)}
            </Select>
          )}
        </Field>
        <Field label="In your own words">
          {(id) => <Textarea id={id} rows={5} maxLength={FEEDBACK_MAX} value={draft.text} placeholder={draft.kind === 'problem' ? 'What did you do, and what happened?' : draft.kind === 'idea' ? 'What would help you?' : 'What do you like?'} onChange={(e) => set({ text: e.target.value })} />}
        </Field>
        {email && <Toggle label="You may write back to me" description={`At ${email}. Otherwise your address is not included.`} checked={draft.mayReply} onChange={(mayReply) => set({ mayReply })} />}
        <p className="text-xs text-muted">This goes to the people who look after the app, with your name, the kind of device you are on ({thisDevice()}), and nothing about what you read or wrote.</p>
      </div>
    </Sheet>
  );
}
