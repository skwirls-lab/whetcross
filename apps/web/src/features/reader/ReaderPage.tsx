import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { HIGHLIGHT_COLORS, book as bookInfo, chapterId, formatRanges, isBookId, nextChapter, prevChapter, rangeId, versesIn, type BookContent, type BookId, type HighlightColor } from '@app/shared';
import { Button, PageSpinner, cx, toast, toastError } from '@/components/ui';
import { Icon } from '@/components/Layout';
import { STAND_IN, getBook, getChapter, translationMeta, useResolvedTranslation } from '@/lib/bible';
import { errorMessage } from '@/lib/firebase';
import { updateSettings, useSession } from '@/lib/session';
import { bookmarkId, noteCoversVerse, selectionToRanges, setBookmarkLabel, setHighlight, toggleBookmark, useChapterAnnotations } from './annotations';
import { BookPicker } from './BookPicker';
import { ChapterView, marksFor } from './ChapterView';
import { ReaderSettings, TranslationSheet } from './ReaderSettings';
import { tracker, useTracker } from './trackerStore';
import { openShare } from '@/features/social/shareStore';
import { BookmarkSheet, CompareSheet, NoteSheet, VerseImageSheet, copyOrShare } from './verseTools';

const POS_KEY = 'app.reader.pos';
const HIST_KEY = 'app.reader.history';

/** The chapter last opened in the reader on this device, or null if the reader has not been used here. */
export function storedPosition(): { book: BookId; chapter: number } | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (p && isBookId(p.book) && versesIn(p.book, p.chapter) > 0) return p;
  } catch {
    /* fall through */
  }
  return null;
}
export function lastPosition(): { book: BookId; chapter: number } {
  return storedPosition() ?? { book: 'JHN', chapter: 1 };
}
export function readingHistory(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
  } catch {
    return [];
  }
}
function remember(book: BookId, chapter: number) {
  localStorage.setItem(POS_KEY, JSON.stringify({ book, chapter }));
  const id = chapterId(book, chapter);
  localStorage.setItem(HIST_KEY, JSON.stringify([id, ...readingHistory().filter((x) => x !== id)].slice(0, 30)));
}

function parseTarget(v: string | null): Set<number> {
  const m = /^(\d+)(?:-(\d+))?$/.exec(v ?? '');
  if (!m) return new Set();
  const a = Number(m[1]);
  const b = Number(m[2] ?? m[1]);
  return new Set(Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i));
}

export default function ReaderPage() {
  const params = useParams();
  const [search] = useSearchParams();
  const { key: locationKey } = useLocation();
  const nav = useNavigate();
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const settings = useSession((s) => s.settings);
  const translation = useResolvedTranslation(settings.translation);
  const remote = translationMeta(translation).kind === 'remote';
  const fallback = useMemo(lastPosition, []);
  const book = isBookId(params.book) ? params.book : fallback.book;
  const chapter = Number(params.chapter) > 0 && versesIn(book, Number(params.chapter)) > 0 ? Number(params.chapter) : isBookId(params.book) ? 1 : fallback.chapter;

  const [content, setContent] = useState<BookContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [sheet, setSheet] = useState<'books' | 'settings' | 'translation' | 'note' | 'bookmark' | 'compare' | 'image' | null>(null);
  const articleRef = useRef<HTMLElement>(null);
  const target = useMemo(() => parseTarget(search.get('v')), [search]);
  const anns = useChapterAnnotations(book, chapter);
  const track = useTracker();

  useEffect(() => {
    if (!params.book) nav(`/read/${book}/${chapter}`, { replace: true });
  }, []);

  useEffect(() => {
    let live = true;
    setError(null);
    if (remote) {
      // A licensed translation is fetched one chapter at a time: only the chapter on screen is asked for.
      getChapter(translation, book, chapter).then(
        (c) => {
          if (!live) return;
          const chapters: BookContent['chapters'] = [];
          if (c) chapters[chapter - 1] = c;
          setContent({ translation, book, chapters });
        },
        (e) => live && setError(errorMessage(e)),
      );
    } else {
      getBook(translation, book).then(
        (c) => live && setContent(c),
        () => live && setError('offline'),
      );
    }
    remember(book, chapter);
    return () => {
      live = false;
    };
  }, [translation, book, chapter]);

  // Verses are numbered alike in every translation, so what was chosen stays chosen when only the translation changes:
  // by hand, or as the person's own replaces the default on a device that did not know it yet.
  useEffect(() => setSelected(new Set()), [book, chapter]);

  const ch = content && content.book === book && content.translation === translation ? content.chapters[chapter - 1] : undefined;

  // Scroll to the top, or to the verse a link pointed at. The key changes with every navigation, so following a link to
  // a verse of the chapter already open (or to the same verse again) scrolls there too.
  useEffect(() => {
    if (!content || content.book !== book) return;
    const first = [...target][0];
    const el = first ? articleRef.current?.querySelector(`[data-verse="${first}"]`) : null;
    if (el) el.scrollIntoView({ block: 'center' });
    else window.scrollTo({ top: 0 });
  }, [content, book, chapter, locationKey]);

  // Reading tracker: active while this screen is mounted and the user is signed in.
  useEffect(() => {
    tracker.enter(chapterId(book, chapter));
  }, [book, chapter, Boolean(profile)]);
  useEffect(() => () => tracker.leave(), []);
  useEffect(() => {
    // Until the chapter is on screen there is only a short placeholder, which would look like a chapter read to its end.
    if (!ch) return;
    const onScroll = () => {
      const el = articleRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      tracker.scroll((window.innerHeight - rect.top) / Math.max(1, rect.height));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
    // Measured again once the account is known, when tracking starts: a short chapter fits the screen and is never scrolled.
  }, [ch, book, chapter, Boolean(profile)]);

  const marks = useMemo(() => marksFor(anns, (a, v) => (a.type === 'note' ? noteCoversVerse(a, book, chapter, v) : a.ref === `${book}.${chapter}.${v}`), ch?.verses.length ?? 0), [anns, ch, book, chapter]);
  const toggle = useCallback((v: number) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    return n;
  }), []);

  const go = (b: BookId, c: number, v?: number) => nav(`/read/${b}/${c}${v ? `?v=${v}` : ''}`);
  const prev = prevChapter(book, chapter);
  const next = nextChapter(book, chapter);
  const ranges = selectionToRanges(book, chapter, [...selected]);
  const needAccount = () => {
    if (user && profile) return false;
    toast('Sign in to save highlights, bookmarks, and notes.', { action: { label: 'Sign in', run: () => nav('/signin') } });
    return true;
  };
  const allBookmarked = selected.size > 0 && [...selected].every((v) => marks[v]?.bookmarked);
  const anyBookmarked = [...selected].some((v) => marks[v]?.bookmarked);
  const bookmarkLabel = anns.find((a) => a.type === 'bookmark' && [...selected].some((v) => a.id === bookmarkId(book, chapter, v)))?.text ?? '';
  const highlight = (color: HighlightColor | null) => void setHighlight(user!.uid, book, chapter, [...selected], color, (v) => Boolean(marks[v]?.color)).catch((e) => toastError(errorMessage(e)));
  /** Bookmarks every selected verse with this label; verses already bookmarked only have their label changed. */
  const saveBookmarks = (label: string) =>
    Promise.all([...selected].map((v) => (marks[v]?.bookmarked ? setBookmarkLabel(user!.uid, bookmarkId(book, chapter, v), label) : toggleBookmark(user!.uid, book, chapter, v, true, label))));
  const meta = translationMeta(translation);

  // Swipe left/right between chapters.
  const touch = useRef<{ x: number; y: number } | null>(null);

  return (
    <div>
      <header className="safe-top sticky top-0 z-30 border-b border-line bg-paper/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-1 px-3">
          <button onClick={() => setSheet('books')} className="flex h-10 items-center gap-1 rounded-full bg-raised px-4 text-[15px] font-semibold text-ink hover:bg-accent-soft" aria-label={`${bookInfo(book).name} ${chapter} ▾. Choose a book and chapter`}>
            {bookInfo(book).name} {chapter} <span aria-hidden className="text-muted">▾</span>
          </button>
          <button onClick={() => setSheet('translation')} className="flex h-10 items-center rounded-full px-3 text-sm font-semibold text-accent hover:bg-accent-soft" aria-label={`${translation}, ${meta.name}. Change translation`}>
            {meta.id}
          </button>
          <div className="flex-1" />
          <Link to="/search" aria-label="Search the Bible" className="flex h-10 w-10 items-center justify-center rounded-full text-ink hover:bg-raised">
            <Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4-4" />
          </Link>
          <Link to="/library" aria-label="My library" className="flex h-10 w-10 items-center justify-center rounded-full text-ink hover:bg-raised">
            <Icon d="M6 4h12v16l-6-4-6 4z" />
          </Link>
          <button onClick={() => setSheet('settings')} aria-label="Reading settings" className="flex h-10 w-10 items-center justify-center rounded-full font-serif text-lg text-ink hover:bg-raised">
            Aa
          </button>
        </div>
      </header>

      {track.active && (
        <div className="pointer-events-none fixed right-3 top-[4.25rem] z-20 md:right-8">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-line bg-surface/95 py-1 pl-3 pr-1 text-xs text-muted shadow-sm backdrop-blur">
            <span aria-live="off" data-testid="tracker-chip">
              {track.paused ? 'Paused' : 'Tracking'} · {Math.floor(track.seconds / 60)}:{String(track.seconds % 60).padStart(2, '0')}
            </span>
            <button className="rounded-full px-2 py-1 font-medium text-accent hover:bg-accent-soft" onClick={() => tracker.setPaused(!track.paused)}>
              {track.paused ? 'Resume' : 'Pause'}
            </button>
            <button aria-label="Discard this reading timer" className="rounded-full px-2 py-1 hover:bg-raised" onClick={() => tracker.discard()}>
              ✕
            </button>
          </div>
        </div>
      )}

      <article
        ref={articleRef}
        lang="en"
        aria-label={`${bookInfo(book).name} chapter ${chapter}`}
        className={cx('mx-auto max-w-2xl px-5 pb-10 text-ink', user ? 'pt-16 lg:pt-6' : 'pt-6', settings.reader.font === 'serif' ? 'scripture' : 'font-sans')}
        style={{ fontSize: settings.reader.fontSize, lineHeight: settings.reader.lineHeight }}
        onTouchStart={(e) => (touch.current = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY })}
        onTouchEnd={(e) => {
          const t = touch.current;
          touch.current = null;
          if (!t) return;
          const dx = e.changedTouches[0]!.clientX - t.x;
          const dy = e.changedTouches[0]!.clientY - t.y;
          if (Math.abs(dx) > 90 && Math.abs(dy) < 40) {
            if (dx < 0 && next) go(next.book, next.chapter);
            if (dx > 0 && prev) go(prev.book, prev.chapter);
          }
        }}
      >
        <h1 className="mb-5 text-center font-sans text-sm font-semibold uppercase tracking-[0.2em] text-muted">
          {bookInfo(book).name} {bookInfo(book).chapters > 1 ? chapter : ''}
        </h1>
        {error && !remote && (
          <div className="py-10 text-center font-sans text-base text-muted">
            <p>This chapter is not saved on your device and you are offline.</p>
            <p className="mt-1 text-sm">Download a translation from the translation menu to read anywhere.</p>
          </div>
        )}
        {error && remote && (
          <div className="py-10 text-center font-sans text-base text-muted">
            <p>{meta.id} could not be loaded: {error}</p>
            <p className="mt-1 text-sm">{meta.id} is read online, one chapter at a time. The {translationMeta(STAND_IN).name} is built in and always here.</p>
            <Button className="mt-4" onClick={() => void updateSettings({ translation: STAND_IN }).catch((e) => toastError(errorMessage(e)))}>Read in the {STAND_IN}</Button>
          </div>
        )}
        {!error && !ch && <PageSpinner />}
        {ch && <ChapterView chapter={ch} marks={marks} selected={selected} target={target} onToggle={toggle} verseNumbers={settings.reader.verseNumbers} versePerLine={settings.reader.versePerLine} />}
        {ch && <p className="mt-8 border-t border-line pt-4 text-center font-sans text-xs text-muted">{meta.copyright}</p>}
        {ch && remote && (
          <p className="mt-2 text-center font-sans text-xs text-muted">
            Scripture text provided by{' '}
            <a className="underline" href="https://api.bible" target="_blank" rel="noopener noreferrer">
              API.Bible
            </a>
            .
          </p>
        )}
      </article>

      <nav aria-label="Chapters" className="mx-auto flex max-w-2xl items-center justify-between px-5 pb-6">
        <Button variant="secondary" disabled={!prev} onClick={() => prev && go(prev.book, prev.chapter)}>
          ← {prev ? `${bookInfo(prev.book).short} ${prev.chapter}` : 'Start'}
        </Button>
        <Button variant="secondary" disabled={!next} onClick={() => next && go(next.book, next.chapter)}>
          {next ? `${bookInfo(next.book).short} ${next.chapter}` : 'End'} →
        </Button>
      </nav>

      {selected.size > 0 && (
        <div role="toolbar" aria-label="Verse actions" className="animate-rise fixed inset-x-0 bottom-[4.5rem] z-40 mx-auto max-w-xl px-3 md:bottom-4">
          <div className="rounded-2xl border border-line bg-surface p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">{formatRanges(ranges)}</span>
              <button aria-label="Clear selection" className="rounded-full px-2 text-muted hover:bg-raised" onClick={() => setSelected(new Set())}>
                ✕
              </button>
            </div>
            <div className="mb-2 flex items-center gap-2">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c}
                  aria-label={`Highlight ${c}`}
                  className={cx('h-8 w-8 rounded-full border border-line', `hl-${c}`)}
                  onClick={() => {
                    if (needAccount()) return;
                    highlight(c as HighlightColor);
                    setSelected(new Set());
                  }}
                />
              ))}
              <button
                aria-label="Remove highlight"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-line text-muted"
                onClick={() => {
                  if (needAccount()) return;
                  highlight(null);
                  setSelected(new Set());
                }}
              >
                ⦸
              </button>
            </div>
            <div className="flex gap-1.5 overflow-x-auto">
              {[
                ['Note', () => !needAccount() && setSheet('note')],
                // Bookmarking asks for an optional label; a bookmarked verse can have its label changed or be unmarked.
                [allBookmarked ? 'Bookmark label' : 'Bookmark', () => !needAccount() && setSheet('bookmark')],
                ...(anyBookmarked
                  ? [['Remove bookmark', () => {
                      if (needAccount()) return;
                      for (const v of selected) if (marks[v]?.bookmarked) void toggleBookmark(user!.uid, book, chapter, v, false);
                      setSelected(new Set());
                    }]]
                  : []),
                ['Copy', () => void copyOrShare(translation, ranges, false)],
                ['Share', () => void copyOrShare(translation, ranges, true)],
                ['Ask my group', () => !needAccount() && openShare({ kind: 'discussion', text: '', ref: rangeId(ranges[0]!) })],
                ['Image', () => setSheet('image')],
                ['Compare', () => setSheet('compare')],
                ['Explain', () => nav(`/assistant?mode=explain&ref=${rangeId(ranges[0]!)}`)],
                ['Questions', () => nav(`/assistant?mode=questions&ref=${rangeId(ranges[0]!)}`)],
              ].map(([label, run]) => (
                <button key={label as string} onClick={run as () => void} className="h-9 shrink-0 rounded-full border border-line bg-paper px-3 text-sm text-ink hover:bg-accent-soft">
                  {label as string}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <BookPicker open={sheet === 'books'} onClose={() => setSheet(null)} current={{ book, chapter }} onPick={go} />
      <ReaderSettings open={sheet === 'settings'} onClose={() => setSheet(null)} />
      <TranslationSheet open={sheet === 'translation'} onClose={() => setSheet(null)} />
      <NoteSheet open={sheet === 'note'} onClose={() => { setSheet(null); setSelected(new Set()); }} range={ranges[0] ?? null} />
      <BookmarkSheet open={sheet === 'bookmark'} onClose={() => { setSheet(null); setSelected(new Set()); }} what={formatRanges(ranges)} initial={bookmarkLabel} editing={allBookmarked} onSave={saveBookmarks} />
      <CompareSheet open={sheet === 'compare'} onClose={() => setSheet(null)} range={ranges[0] ?? null} />
      <VerseImageSheet open={sheet === 'image'} onClose={() => setSheet(null)} range={ranges[0] ?? null} />
    </div>
  );
}
