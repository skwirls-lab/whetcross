import { useState } from 'react';
import { create } from 'zustand';
import type { ReportTargetType } from '@app/shared';
import { Button, Sheet, Textarea, toast, toastError } from '@/components/ui';
import { call, errorMessage } from '@/lib/firebase';

interface ReportTarget {
  targetType: ReportTargetType;
  targetPath: string;
  groupId?: string;
}

const useReport = create<{ target: ReportTarget | null }>(() => ({ target: null }));
export const openReport = (target: ReportTarget) => useReport.setState({ target });

const REASONS = ['It is unkind or abusive', 'It is spam or promotion', 'It teaches something contrary to the gospel', 'It is inappropriate', 'Something else'];

/** One report dialog for the whole app. Mounted once in App. */
export function ReportSheet() {
  const target = useReport((s) => s.target);
  const [reason, setReason] = useState(REASONS[0]!);
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => {
    useReport.setState({ target: null });
    setDetail('');
  };
  const send = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const r = await call<unknown, { already: boolean }>('report', { ...target, reason: detail.trim() ? `${reason}: ${detail.trim()}` : reason });
      toast(r.already ? 'You have already reported this. Thank you.' : 'Thank you. Someone will take a look.');
      close();
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={Boolean(target)} onClose={close} title="Report" footer={<Button block busy={busy} onClick={send}>Send report</Button>}>
      <p className="mb-3 text-sm text-muted">Reports are private. The person is not told who reported them.</p>
      <fieldset className="space-y-2">
        <legend className="sr-only">Reason</legend>
        {REASONS.map((r) => (
          <label key={r} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-[15px] text-ink">
            <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} className="accent-[var(--accent)]" />
            {r}
          </label>
        ))}
      </fieldset>
      <Textarea aria-label="More detail (optional)" placeholder="More detail (optional)" className="mt-3" maxLength={800} value={detail} onChange={(e) => setDetail(e.target.value)} />
    </Sheet>
  );
}
