import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatRange, parseRangeId, parseChapterId, book as bookInfo } from '@app/shared';
import { EmptyState, Input, Menu, PageSpinner, Tabs, cx, timeAgo, toast } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { Passage, readerLink } from '@/components/Passage';
import { useSession } from '@/lib/session';
import { deleteAnnotation, setBookmarkLabel, useAllAnnotations } from './annotations';
import { readingHistory } from './ReaderPage';
import { BookmarkSheet, NoteSheet } from './verseTools';
import { openShare } from '@/features/social/shareStore';

type Tab = 'highlight' | 'note' | 'bookmark' | 'history';

export default function LibraryPage() {
  const user = useSession((s) => s.user);
  const [tab, setTab] = useState<Tab>('highlight');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{ id: string; ref: string; text: string } | null>(null);
  const [labeling, setLabeling] = useState<{ id: string; ref: string; text: string } | null>(null);
  const all = useAllAnnotations();
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (all ?? []).filter((a) => a.type === tab).filter((a) => {
      if (!needle) return true;
      const r = parseRangeId(a.ref);
      return a.text.toLowerCase().includes(needle) || (r ? formatRange(r).toLowerCase().includes(needle) : false);
    });
  }, [all, tab, q]);
  const history = readingHistory();

  return (
    <>
      <PageHeader title="My library" back />
      <Tabs
        tabs={[
          { id: 'highlight', label: 'Highlights' },
          { id: 'note', label: 'Notes' },
          { id: 'bookmark', label: 'Bookmarks' },
          { id: 'history', label: 'History' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <Page>
        {tab === 'history' ? (
          history.length ? (
            <ul className="divide-y divide-line">
              {history.map((id) => {
                const c = parseChapterId(id);
                return c ? (
                  <li key={id}>
                    <Link to={`/read/${c.book}/${c.chapter}`} className="block py-3 font-medium text-ink hover:text-accent">{bookInfo(c.book).name} {c.chapter}</Link>
                  </li>
                ) : null;
              })}
            </ul>
          ) : (
            <EmptyState emoji="📖" title="Nothing read yet">Chapters you open will be listed here.</EmptyState>
          )
        ) : !user ? (
          <EmptyState emoji="🔖" title="Sign in to keep highlights and notes" action={<Link className="font-semibold text-accent" to="/signin">Sign in</Link>} />
        ) : all === undefined ? (
          <PageSpinner />
        ) : (
          <>
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by reference or text" aria-label="Filter" />
            {!items.length && <EmptyState emoji={tab === 'note' ? '📝' : tab === 'bookmark' ? '🔖' : '🖍️'} title={q ? 'Nothing matches' : `No ${tab}s yet`}>Tap a verse in the reader to add one.</EmptyState>}
            <ul className="mt-3 space-y-3">
              {items.map((a) => {
                const r = parseRangeId(a.ref);
                if (!r) return null;
                return (
                  <li key={a.id} className="rounded-2xl border border-line bg-surface p-3">
                    <div className="flex items-start justify-between gap-2">
                      <Link to={readerLink(a.ref)} className="font-semibold text-accent hover:underline">{formatRange(r)}</Link>
                      <div className="flex items-center gap-1">
                        {a.updatedAt && <span className="text-xs text-muted">{timeAgo(a.updatedAt.toMillis())}</span>}
                        <Menu
                          label="Actions"
                          items={[
                            ...(a.type === 'note' ? [{ label: 'Edit', onSelect: () => setEditing({ id: a.id, ref: a.ref, text: a.text }) }, { label: 'Share to a group or friends', onSelect: () => openShare({ kind: 'note', text: a.text, ref: a.ref }) }] : []),
                            ...(a.type === 'bookmark' ? [{ label: a.text ? 'Edit label' : 'Add a label', onSelect: () => setLabeling({ id: a.id, ref: a.ref, text: a.text }) }] : []),
                            ...(a.type === 'highlight' ? [{ label: 'Share to a group or friends', onSelect: () => openShare({ kind: 'note', text: '', ref: a.ref }) }] : []),
                            { label: 'Delete', danger: true, onSelect: () => { void deleteAnnotation(user.uid, a.id); toast('Deleted'); } },
                          ]}
                        />
                      </div>
                    </div>
                    {a.type === 'note' && <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{a.text}</p>}
                    {a.type === 'bookmark' && a.text && <p data-testid="bookmark-label" className="mt-1 break-words text-[15px] font-medium text-ink"><span aria-hidden>🔖 </span>{a.text}</p>}
                    <div className={cx('mt-2 rounded-xl', a.color && `hl-${a.color}`)}>
                      <Passage refId={a.ref} compact showLink={false} className="!border-0 !bg-transparent !p-2" />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Page>
      <BookmarkSheet
        open={Boolean(labeling)}
        onClose={() => setLabeling(null)}
        what={labeling ? formatRange(parseRangeId(labeling.ref)!) : ''}
        initial={labeling?.text}
        editing
        onSave={(label) => (user && labeling ? setBookmarkLabel(user.uid, labeling.id, label) : undefined)}
      />
      <NoteSheet open={Boolean(editing)} onClose={() => setEditing(null)} range={editing ? parseRangeId(editing.ref) : null} initial={editing?.text} noteId={editing?.id} />
    </>
  );
}
