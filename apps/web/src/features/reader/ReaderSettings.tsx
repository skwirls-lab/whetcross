import { useState } from 'react';
import { Button, Chip, ProgressBar, Sheet, Toggle, toast, toastError } from '@/components/ui';
import { downloadTranslation, downloadedTranslations, formatBytes, removeDownload, useTranslations } from '@/lib/bible';
import { errorMessage } from '@/lib/firebase';
import { updateSettings, useSession } from '@/lib/session';

export function ReaderSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const r = useSession((s) => s.settings.reader);
  const set = (patch: Partial<typeof r>) => void updateSettings({ reader: patch });
  return (
    <Sheet open={open} onClose={onClose} title="Reading settings">
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-sm font-medium">Text size</p>
          <div className="flex items-center gap-3">
            <Button variant="secondary" aria-label="Smaller text" onClick={() => set({ fontSize: Math.max(14, r.fontSize - 1) })}>A−</Button>
            <span className="w-10 text-center text-sm tabular-nums text-muted">{r.fontSize}</span>
            <Button variant="secondary" aria-label="Larger text" onClick={() => set({ fontSize: Math.min(32, r.fontSize + 1) })}>A+</Button>
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Typeface</p>
          <div className="flex gap-2">
            <Chip active={r.font === 'serif'} onClick={() => set({ font: 'serif' })}>Serif</Chip>
            <Chip active={r.font === 'sans'} onClick={() => set({ font: 'sans' })}>Sans</Chip>
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Line spacing</p>
          <div className="flex gap-2">
            {([['Tight', 1.45], ['Normal', 1.7], ['Loose', 2]] as const).map(([label, v]) => (
              <Chip key={label} active={r.lineHeight === v} onClick={() => set({ lineHeight: v })}>{label}</Chip>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Theme</p>
          <div className="flex flex-wrap gap-2">
            {(['system', 'light', 'sepia', 'dark'] as const).map((t) => (
              <Chip key={t} active={r.theme === t} onClick={() => set({ theme: t })}>{t[0]!.toUpperCase() + t.slice(1)}</Chip>
            ))}
          </div>
        </div>
        <div className="divide-y divide-line">
          <Toggle label="Verse numbers" checked={r.verseNumbers} onChange={(v) => set({ verseNumbers: v })} />
          <Toggle label="One verse per line" checked={r.versePerLine} onChange={(v) => set({ versePerLine: v })} />
        </div>
      </div>
    </Sheet>
  );
}

export function TranslationSheet({ open, onClose, onCompare }: { open: boolean; onClose: () => void; onCompare?: () => void }) {
  const current = useSession((s) => s.settings.translation);
  const all = useTranslations();
  const [downloaded, setDownloaded] = useState(downloadedTranslations);
  const [progress, setProgress] = useState<{ id: string; done: number; total: number } | null>(null);
  const download = async (id: string) => {
    try {
      setProgress({ id, done: 0, total: 66 });
      await downloadTranslation(id, (done, total) => setProgress({ id, done, total }));
      setDownloaded(downloadedTranslations());
      toast(`${id} is ready to read offline`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setProgress(null);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Translation">
      <ul className="space-y-2">
        {all.map((t) => {
          const isDl = downloaded.includes(t.id);
          return (
            <li key={t.id} className="rounded-2xl border border-line bg-surface p-3">
              <div className="flex items-center gap-3">
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    void updateSettings({ translation: t.id });
                    onClose();
                  }}
                >
                  <span className="block font-semibold text-ink">
                    {t.id} {current === t.id && <span className="ml-1 text-xs font-normal text-accent">current</span>}
                  </span>
                  <span className="block truncate text-sm text-muted">{t.name}</span>
                </button>
                {t.offlineAllowed && t.kind === 'local' ? (
                  isDl ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await removeDownload(t.id);
                        setDownloaded(downloadedTranslations());
                      }}
                    >
                      Remove download
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" busy={progress?.id === t.id} onClick={() => download(t.id)}>
                      Download {formatBytes(t.bytes)}
                    </Button>
                  )
                ) : (
                  <span className="text-xs text-muted">Online only</span>
                )}
              </div>
              {progress?.id === t.id && (
                <div className="mt-2">
                  <ProgressBar value={progress.done} max={progress.total} label={`Downloading ${t.id}`} />
                </div>
              )}
              {isDl && <p className="mt-1 text-xs text-good">Available offline</p>}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted">Chapters you have already opened are kept for offline reading automatically. Downloading saves the whole translation.</p>
      {onCompare && (
        <Button variant="ghost" className="mt-2" onClick={onCompare}>
          Compare translations for this chapter's selection
        </Button>
      )}
    </Sheet>
  );
}
