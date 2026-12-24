export interface Reported {
  /** What it said when it was reported; null when there is no record of it. */
  preview: string | null;
  /** What has become of it since. */
  state: 'same' | 'changed' | 'gone';
  /** What it says now, if that is different. */
  now: string | null;
}

/** The reported words, and what has become of them since. For group leaders and the site's administrators. */
export function ReportedText({ r }: { r: Reported }) {
  return (
    <div className="space-y-1.5">
      {r.preview !== null && <p className="whitespace-pre-wrap break-words rounded-xl bg-raised px-3 py-2 text-[15px] text-ink">{r.preview || '(no text)'}</p>}
      {r.state === 'gone' && <p className="text-sm text-muted">{r.preview === null ? 'This item has already been removed.' : 'It has since been removed. This is what it said when it was reported.'}</p>}
      {r.state === 'changed' && <p className="whitespace-pre-wrap break-words text-sm text-muted">It has been changed since it was reported. It now says: {r.now || '(nothing)'}</p>}
    </div>
  );
}
