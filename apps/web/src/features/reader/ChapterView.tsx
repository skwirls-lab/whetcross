import { memo } from 'react';
import type { Annotation, ChapterContent, HighlightColor } from '@app/shared';
import { cx } from '@/components/ui';

export interface VerseMarks {
  color?: HighlightColor;
  bookmarked?: boolean;
  noted?: boolean;
}

interface Props {
  chapter: ChapterContent;
  marks: Record<number, VerseMarks>;
  selected: Set<number>;
  target: Set<number>;
  onToggle: (verse: number) => void;
  verseNumbers: boolean;
  versePerLine: boolean;
}

function Segment({ v, text, first, p }: { v: number; text: string; first: boolean; p: Props }) {
  const m = p.marks[v];
  const sel = p.selected.has(v);
  return (
    <span
      data-verse={v}
      role="button"
      tabIndex={first ? 0 : -1}
      aria-pressed={sel}
      onClick={() => p.onToggle(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          p.onToggle(v);
        }
      }}
      className={cx(
        'cursor-pointer rounded-sm decoration-accent decoration-dotted underline-offset-4',
        m?.color && `hl-${m.color}`,
        sel && 'underline decoration-2',
        p.target.has(v) && !sel && 'bg-accent-soft',
      )}
    >
      {/* The verse's words are its accessible name, so a screen reader reads Scripture, not just a number. */}
      {/* Nudged from the usual -1px margin so the hidden label's 1px box lies on the verse's first line rather than
          just outside it; pointer tools that aim at an element's first box then land on the verse itself. */}
      {first && <span className="sr-only !ml-[2px] !mt-[0.5em]">Verse {v}. </span>}
      {first && p.verseNumbers && <sup aria-hidden className="mr-1 select-none font-sans text-[0.6em] font-semibold text-muted">{v}</sup>}
      {first && m?.bookmarked && <span aria-label="Bookmarked" className="mr-0.5 text-[0.7em]">🔖</span>}
      {first && m?.noted && <span aria-label="Has a note" className="mr-0.5 text-[0.7em]">📝</span>}
      {text || <em className="text-muted">[omitted in this translation]</em>}{' '}
    </span>
  );
}

export const ChapterView = memo(function ChapterView(p: Props) {
  const { chapter } = p;
  if (chapter.blocks && !p.versePerLine) {
    const seen = new Set<number>();
    return (
      <>
        {chapter.blocks.map((b, i) => {
          if (b.k === 'h') return <p key={i} className="mb-2 mt-5 font-sans text-sm italic text-muted">{b.s[0]?.[1]}</p>;
          const segs = b.s.map(([v, text], j) => {
            const first = !seen.has(v);
            seen.add(v);
            return b.k === 'q' ? (
              <span key={j} className={cx('block pl-6 -indent-6', j > 0 && !first && 'pl-10')}>
                <Segment v={v} text={text} first={first} p={p} />
              </span>
            ) : (
              <Segment key={j} v={v} text={text} first={first} p={p} />
            );
          });
          return (
            <p key={i} className="mb-4">
              {segs}
            </p>
          );
        })}
      </>
    );
  }
  if (p.versePerLine) {
    return (
      <>
        {chapter.verses.map((text, i) => (
          <p key={i} className="mb-2">
            <Segment v={i + 1} text={text} first p={p} />
          </p>
        ))}
      </>
    );
  }
  return (
    <p>
      {chapter.verses.map((text, i) => (
        <Segment key={i} v={i + 1} text={text} first p={p} />
      ))}
    </p>
  );
});

export function marksFor(anns: (Annotation & { id: string })[], covers: (a: Annotation, verse: number) => boolean, verseCount: number): Record<number, VerseMarks> {
  const out: Record<number, VerseMarks> = {};
  for (let v = 1; v <= verseCount; v++) {
    for (const a of anns) {
      if (!covers(a, v)) continue;
      const m = (out[v] ??= {});
      if (a.type === 'highlight' && a.color) m.color = a.color;
      if (a.type === 'bookmark') m.bookmarked = true;
      if (a.type === 'note') m.noted = true;
    }
  }
  return out;
}
