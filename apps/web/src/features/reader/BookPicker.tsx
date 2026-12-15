import { useState } from 'react';
import { BOOKS, book as bookInfo, parseReferences, type BookId } from '@app/shared';
import { Input, Sheet, cx } from '@/components/ui';

interface GridProps {
  /** Highlighted as "where I am". */
  current?: { book: BookId; chapter: number };
  onPick: (book: BookId, chapter: number, verse?: number) => void;
  /** Show the "book or reference" box above the books. */
  search?: boolean;
  /** Told which book's chapters are showing (null = the list of books), so a dialog can title itself. */
  onBook?: (book: BookId | null) => void;
}

/** The book grid, then the chapter grid of the chosen book. Used by the reader's picker and the quick log. */
export function BookGrid({ current, onPick, search, onBook }: GridProps) {
  const [sel, setSelState] = useState<BookId | null>(null);
  const [q, setQ] = useState('');
  const setSel = (b: BookId | null) => {
    setSelState(b);
    onBook?.(b);
  };
  const parsed = q.trim() ? parseReferences(q) : null;
  const filtered = q.trim() ? BOOKS.filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase())) : BOOKS;
  const picked = sel ? bookInfo(sel) : null;

  if (picked)
    return (
      <>
        <button type="button" className="mb-3 flex min-h-9 items-center text-sm font-medium text-accent" onClick={() => setSel(null)}>
          ← All books
        </button>
        <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8" role="group" aria-label={`${picked.name} chapters`}>
          {Array.from({ length: picked.chapters }, (_, i) => i + 1).map((c) => (
            <button
              type="button"
              key={c}
              aria-label={`${picked.name} ${c}`}
              onClick={() => onPick(picked.id, c)}
              className={cx('h-11 rounded-xl border text-sm', picked.id === current?.book && c === current.chapter ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink hover:bg-raised')}
            >
              {c}
            </button>
          ))}
        </div>
      </>
    );
  return (
    <>
      {search && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (parsed?.[0]) onPick(parsed[0].book, parsed[0].c1, parsed[0].v1 > 1 || parsed[0].v2 === parsed[0].v1 ? parsed[0].v1 : undefined);
            else if (filtered.length === 1) setSel(filtered[0]!.id);
          }}
        >
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Book or reference, e.g. John 3:16" aria-label="Book or reference" enterKeyHint="go" />
        </form>
      )}
      {(['OT', 'NT'] as const).map((t, i) => {
        const list = filtered.filter((b) => b.testament === t);
        if (!list.length) return null;
        return (
          <section key={t} className={cx((search || i > 0) && 'mt-4')}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{t === 'OT' ? 'Old Testament' : 'New Testament'}</h3>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {list.map((b) => (
                <button
                  type="button"
                  key={b.id}
                  onClick={() => (b.chapters === 1 ? onPick(b.id, 1) : setSel(b.id))}
                  className={cx('min-h-9 rounded-xl border px-3 py-2 text-left text-sm', b.id === current?.book ? 'border-accent bg-accent-soft font-semibold text-accent' : 'border-line bg-surface text-ink hover:bg-raised')}
                >
                  {b.name}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

export function BookPicker({ open, onClose, current, onPick }: { open: boolean; onClose: () => void; current: { book: BookId; chapter: number }; onPick: (book: BookId, chapter: number, verse?: number) => void }) {
  const [sel, setSel] = useState<BookId | null>(null);
  const close = () => {
    setSel(null);
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title={sel ? bookInfo(sel).name : 'Go to'} wide>
      <BookGrid
        current={current}
        search
        onBook={setSel}
        onPick={(b, c, v) => {
          onPick(b, c, v);
          close();
        }}
      />
    </Sheet>
  );
}
