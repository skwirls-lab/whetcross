import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatRange, parseRangeId } from '@app/shared';
import { RemoteLimitError, STAND_IN, getVerses, translationMeta, useResolvedTranslation, type VerseText } from '@/lib/bible';
import { useSession } from '@/lib/session';
import { cx } from './ui';

export function readerLink(refId: string): string {
  const r = parseRangeId(refId);
  return r ? `/read/${r.book}/${r.c1}?v=${r.v1}${r.c1 === r.c2 && r.v2 !== r.v1 ? `-${r.v2}` : ''}` : '/read';
}

/** Scripture rendered from the app's own Bible text. Never pass model-written text through this. */
export function Passage({ refId, translation, compact, className, showLink = true }: { refId: string; translation?: string; compact?: boolean; className?: string; showLink?: boolean }) {
  const mine = useSession((s) => s.settings.translation);
  const t = useResolvedTranslation(translation ?? mine);
  const meta = translationMeta(t);
  const remote = meta.kind === 'remote';
  const range = parseRangeId(refId);
  const [verses, setVerses] = useState<VerseText[] | null | 'long' | undefined>(undefined);
  /** The licensed translation could not be loaded, so the built-in stand-in is on show, and says so. */
  const [standIn, setStandIn] = useState(false);
  // A licensed translation costs a request for each chapter shown, so its text is fetched only once the passage is
  // on screen: a long list of notes or posts asks for the few that are actually looked at.
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!remote || seen) return;
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [remote, seen]);
  const ready = !remote || seen;
  useEffect(() => {
    let live = true;
    if (!range) return setVerses(null);
    setVerses(undefined);
    setStandIn(false);
    if (!ready) return;
    getVerses(t, range).then(
      (v) => live && setVerses(v),
      (e) => {
        if (!live) return;
        if (e instanceof RemoteLimitError) return setVerses('long');
        if (!remote) return setVerses(null);
        getVerses(STAND_IN, range).then(
          (v) => {
            if (!live) return;
            setStandIn(true);
            setVerses(v);
          },
          () => live && setVerses(null),
        );
      },
    );
    return () => {
      live = false;
    };
  }, [refId, t, ready]);
  if (!range) return null;
  const multiChapter = range.c1 !== range.c2;
  return (
    <figure ref={box} className={cx('rounded-2xl border border-line bg-surface p-4', className)}>
      <figcaption className="mb-2 flex items-baseline justify-between gap-3">
        <span className="font-semibold text-ink">{formatRange(range)}</span>
        <span className="text-xs text-muted">{standIn ? `${STAND_IN} · ${meta.id} is not available just now` : meta.id}</span>
      </figcaption>
      {verses === undefined && <p className="text-sm text-muted">Loading…</p>}
      {verses === null && <p className="text-sm text-muted">This passage could not be loaded. Open it in the reader when you are back online.</p>}
      {verses === 'long' && <p className="text-sm text-muted">This passage is too long to show here in the {meta.id}. Open it in the reader to read it a chapter at a time.</p>}
      {verses && verses !== 'long' && (
        <blockquote className={cx('scripture text-ink', compact ? 'text-[15px] leading-relaxed' : 'text-[17px] leading-[1.7]')}>
          {verses.map((v) => (
            <span key={`${v.chapter}.${v.verse}`}>
              {(verses.length > 1 || multiChapter) && (
                <sup className="mr-1 select-none font-sans text-[0.62em] text-muted">
                  {multiChapter && v.verse === 1 ? `${v.chapter}:` : ''}
                  {v.verse}
                </sup>
              )}
              {v.text || <em className="text-muted">[omitted in this translation]</em>}{' '}
            </span>
          ))}
        </blockquote>
      )}
      {(showLink || verses === 'long') && (
        <Link to={readerLink(refId)} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">
          Read in context →
        </Link>
      )}
      {/* A licensed translation's notice goes wherever its text does. */}
      {remote && !standIn && meta.copyright && verses && verses !== 'long' && <p className="mt-2 font-sans text-[11px] leading-snug text-muted">{meta.copyright}</p>}
    </figure>
  );
}

/** An inline tappable reference. */
export function RefChip({ refId }: { refId: string }) {
  const r = parseRangeId(refId);
  if (!r) return null;
  return (
    <Link to={readerLink(refId)} className="whitespace-nowrap rounded-md bg-accent-soft px-1.5 py-0.5 text-[0.92em] font-medium text-accent hover:underline">
      {formatRange(r, { short: true })}
    </Link>
  );
}
