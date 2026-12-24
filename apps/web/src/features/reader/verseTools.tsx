import { useEffect, useRef, useState } from 'react';
import { BRAND, formatRange, rangeId, type VerseRange } from '@app/shared';
import { Button, Chip, Field, Input, Sheet, Textarea, toast, toastError } from '@/components/ui';
import { getVerses, useTranslations } from '@/lib/bible';
import { useSession } from '@/lib/session';
import { BOOKMARK_LABEL_MAX, saveNote } from './annotations';

export async function rangesText(translation: string, ranges: VerseRange[]): Promise<string> {
  const parts: string[] = [];
  for (const r of ranges) {
    const vs = await getVerses(translation, r);
    parts.push(vs.map((v) => v.text).filter(Boolean).join(' '));
  }
  return parts.join(' … ');
}

export async function copyOrShare(translation: string, ranges: VerseRange[], share: boolean) {
  const text = `“${await rangesText(translation, ranges)}”\n— ${ranges.map((r) => formatRange(r)).join('; ')} (${translation})`;
  if (share && navigator.share) {
    await navigator.share({ text }).catch(() => {});
    return;
  }
  await navigator.clipboard.writeText(text);
  toast('Copied');
}

export function NoteSheet({ open, onClose, range, initial, noteId }: { open: boolean; onClose: () => void; range: VerseRange | null; initial?: string; noteId?: string }) {
  const user = useSession((s) => s.user);
  const [text, setText] = useState(initial ?? '');
  useEffect(() => {
    setText(initial ?? '');
  }, [open, initial]);
  if (!range) return null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Note on ${formatRange(range)}`}
      footer={
        <Button
          block
          disabled={!text.trim()}
          onClick={async () => {
            try {
              void saveNote(user!.uid, rangeId(range), text.trim(), noteId);
              toast('Note saved');
              onClose();
            } catch {
              toastError('Could not save the note.');
            }
          }}
        >
          Save note
        </Button>
      }
    >
      <Textarea autoFocus rows={6} maxLength={10000} value={text} onChange={(e) => setText(e.target.value)} placeholder="What stands out to you?" aria-label="Note" />
      <p className="mt-2 text-xs text-muted">Notes are private. You can share one to a group later from My Library.</p>
    </Sheet>
  );
}

/**
 * Adds or edits the optional label of a bookmark. `what` names the verses ("John 3:16"); the caller does the
 * saving, because the reader bookmarks a selection and the library edits one stored bookmark.
 */
export function BookmarkSheet({ open, onClose, what, initial, editing, onSave }: { open: boolean; onClose: () => void; what: string; initial?: string; editing?: boolean; onSave: (label: string) => Promise<unknown> | void }) {
  const [label, setLabel] = useState(initial ?? '');
  useEffect(() => {
    setLabel(initial ?? '');
  }, [open, initial]);
  const save = () => {
    // Not awaited: the write is applied locally at once and syncs when there is a connection.
    void Promise.resolve(onSave(label.trim())).catch(() => toastError('Could not save the bookmark.'));
    toast(editing ? 'Bookmark updated' : 'Bookmarked');
    onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={editing ? `Bookmark label for ${what}` : `Bookmark ${what}`} footer={<Button block onClick={save}>{editing ? 'Save label' : 'Save bookmark'}</Button>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Label" hint="Optional. A few words to remember why you marked this.">
          {(id) => <Input id={id} autoFocus value={label} maxLength={BOOKMARK_LABEL_MAX} placeholder="For example: Dad’s favorite" enterKeyHint="done" onChange={(e) => setLabel(e.target.value)} />}
        </Field>
      </form>
    </Sheet>
  );
}

/**
 * The same verses in each translation. The built-in ones appear at once; a licensed one is loaded when it is tapped,
 * because each costs a request out of an allowance everyone shares.
 */
export function CompareSheet({ open, onClose, range }: { open: boolean; onClose: () => void; range: VerseRange | null }) {
  const all = useTranslations();
  const [texts, setTexts] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const key = range && rangeId(range);
  const load = async (id: string, r: VerseRange) => {
    const text = await getVerses(id, r).then((v) => v.map((x) => x.text).join(' '), () => null);
    return [id, text] as const;
  };
  useEffect(() => {
    if (!open || !range) return;
    let live = true;
    setTexts({});
    setLoading({});
    void Promise.all(all.filter((t) => t.kind === 'local').map((t) => load(t.id, range))).then((r) => live && setTexts((cur) => ({ ...cur, ...Object.fromEntries(r) })));
    return () => {
      live = false;
    };
  }, [open, key, all]);
  if (!range) return null;
  const show = async (id: string) => {
    setLoading((l) => ({ ...l, [id]: true }));
    const [, text] = await load(id, range);
    setTexts((cur) => ({ ...cur, [id]: text }));
    setLoading((l) => ({ ...l, [id]: false }));
  };
  return (
    <Sheet open={open} onClose={onClose} title={formatRange(range)} wide>
      <dl className="space-y-4">
        {all.map((t) => {
          const text = texts[t.id];
          return (
            <div key={t.id}>
              <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{t.id}</dt>
              {text === undefined ? (
                <dd className="mt-1 text-sm text-muted">{t.kind === 'remote' ? <Button size="sm" variant="secondary" className="h-9" busy={loading[t.id]} onClick={() => void show(t.id)}>Show the {t.id}</Button> : 'Loading…'}</dd>
              ) : (
                <dd className="scripture mt-1 text-[17px] leading-relaxed">{text || <em className="text-muted">{text === null ? 'Could not be loaded just now.' : 'Omitted in this translation.'}</em>}</dd>
              )}
              {text && t.kind === 'remote' && t.copyright && <dd className="mt-1 text-[11px] leading-snug text-muted">{t.copyright}</dd>}
            </div>
          );
        })}
      </dl>
    </Sheet>
  );
}

const BACKDROPS: { name: string; stops: [string, string]; ink: string }[] = [
  { name: 'Dawn', stops: ['#f6d9a8', '#e58b6b'], ink: '#2b211a' },
  { name: 'Olive', stops: ['#dfe7c6', '#7d9a6a'], ink: '#1f2a1a' },
  { name: 'Night', stops: ['#232946', '#121629'], ink: '#fdf6e3' },
  { name: 'Stone', stops: ['#f3ece0', '#cbbfae'], ink: '#2b211a' },
  { name: 'Sea', stops: ['#bfe3ea', '#3f7f95'], ink: '#0e2630' },
];

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > max && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws a verse on a gradient, sized for sharing. Returns false when the text is too long to fit well. */
export function drawVerseImage(canvas: HTMLCanvasElement, text: string, reference: string, backdrop: (typeof BACKDROPS)[number]): boolean {
  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, backdrop.stops[0]);
  g.addColorStop(1, backdrop.stops[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = backdrop.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const serif = "'Iowan Old Style', Palatino, Georgia, serif";
  let size = 68;
  let lines: string[] = [];
  for (; size >= 30; size -= 4) {
    ctx.font = `${size}px ${serif}`;
    lines = wrap(ctx, `“${text}”`, W - 200);
    if (lines.length * size * 1.4 < H - 420) break;
  }
  const lh = size * 1.4;
  const top = (H - 160) / 2 - ((lines.length - 1) * lh) / 2;
  lines.forEach((l, i) => ctx.fillText(l, W / 2, top + i * lh));
  ctx.font = `600 40px ${serif}`;
  ctx.fillText(reference, W / 2, top + lines.length * lh + 50);
  ctx.globalAlpha = 0.6;
  ctx.font = '28px system-ui, sans-serif';
  ctx.fillText(BRAND.name, W / 2, H - 70);
  ctx.globalAlpha = 1;
  return size >= 30 && lines.length * lh < H - 420;
}

export function VerseImageSheet({ open, onClose, range }: { open: boolean; onClose: () => void; range: VerseRange | null }) {
  const translation = useSession((s) => s.settings.translation);
  const ref = useRef<HTMLCanvasElement>(null);
  const [backdrop, setBackdrop] = useState(0);
  const [fits, setFits] = useState(true);
  useEffect(() => {
    if (!open || !range) return;
    let live = true;
    rangesText(translation, [range]).then((text) => {
      if (live && ref.current) setFits(drawVerseImage(ref.current, text, `${formatRange(range)} (${translation})`, BACKDROPS[backdrop]!));
    });
    return () => {
      live = false;
    };
  }, [open, backdrop, range && rangeId(range), translation]);
  if (!range) return null;
  const blob = () => new Promise<Blob | null>((res) => ref.current!.toBlob(res, 'image/png'));
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Verse image"
      footer={
        <div className="flex gap-2">
          <Button
            block
            variant="secondary"
            onClick={async () => {
              const b = await blob();
              if (!b) return;
              const a = document.createElement('a');
              a.href = URL.createObjectURL(b);
              a.download = `${formatRange(range).replace(/[^\w]+/g, '-')}.png`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            Download
          </Button>
          <Button
            block
            onClick={async () => {
              const b = await blob();
              if (!b) return;
              const file = new File([b], 'verse.png', { type: 'image/png' });
              if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] }).catch(() => {});
              else toast('Sharing is not available here. Use Download instead.');
            }}
          >
            Share
          </Button>
        </div>
      }
    >
      <canvas ref={ref} aria-label={`Image of ${formatRange(range)}`} className="mx-auto w-full max-w-xs rounded-2xl shadow" />
      {!fits && <p className="mt-2 text-center text-xs text-muted">This passage is long, so the text is small. A shorter selection will look better.</p>}
      <div className="mt-3 flex justify-center gap-2">
        {BACKDROPS.map((b, i) => (
          <Chip key={b.name} active={i === backdrop} onClick={() => setBackdrop(i)}>
            {b.name}
          </Chip>
        ))}
      </div>
    </Sheet>
  );
}
