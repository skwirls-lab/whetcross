import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BOOKS, book as bookInfo, formatRanges, parseReferences, rangeId, type BookId } from '@app/shared';
import { Chip, EmptyState, Input, Select, Spinner } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { readerLink } from '@/components/Passage';
import { useDebounced } from '@/lib/hooks';
import { translationMeta, useResolvedTranslation, useTranslations } from '@/lib/bible';
import { useSession } from '@/lib/session';
import type { SearchRequest, SearchResponse } from './search.worker';

function Highlighted({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return (
    <>
      {text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded bg-accent-soft px-0.5 text-ink">{part}</mark> : part))}
    </>
  );
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [testament, setTestament] = useState<'all' | 'OT' | 'NT'>('all');
  const [book, setBook] = useState<BookId | 'all'>('all');
  const mine = useResolvedTranslation(useSession((s) => s.settings.translation));
  // Word search reads every book, and a licensed translation is only ever loaded a chapter at a time, so it cannot be
  // searched. The person can search one of the bundled translations instead; references still open in their own.
  const licensed = translationMeta(mine).kind === 'remote';
  const bundled = useTranslations().filter((t) => t.kind === 'local');
  const [instead, setInstead] = useState<string | null>(null);
  const translation = licensed ? instead : mine;
  const debounced = useDebounced(q.trim(), 250);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    const w = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<SearchResponse>) => {
      if (e.data.id === reqId.current) {
        setResult(e.data);
        setBusy(false);
      }
    };
    return () => w.terminate();
  }, []);

  useEffect(() => {
    setParams(debounced ? { q: debounced } : {}, { replace: true });
    if (debounced.length < 2 || !translation) {
      setResult(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    const req: SearchRequest = { id: ++reqId.current, base: `/bible/${__BIBLE_VERSION__}`, translation, query: debounced, testament, book, limit: 200 };
    worker.current?.postMessage(req);
  }, [debounced, testament, book, translation]);

  const refs = useMemo(() => (debounced ? parseReferences(debounced) : null), [debounced]);
  const words = debounced.toLowerCase().replace(/"/g, '').split(/\s+/).filter((w) => w.length > 1);

  return (
    <>
      <PageHeader title="Search" back />
      <Page>
        <Input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={translation ? `Search ${translation}, or type a reference` : 'Type a reference'} aria-label="Search the Bible" />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(['all', 'OT', 'NT'] as const).map((t) => (
            <Chip key={t} active={testament === t && book === 'all'} onClick={() => { setTestament(t); setBook('all'); }}>
              {t === 'all' ? 'All' : t === 'OT' ? 'Old Testament' : 'New Testament'}
            </Chip>
          ))}
          <Select aria-label="Limit to a book" className="!w-auto" value={book} onChange={(e) => setBook(e.target.value as BookId | 'all')}>
            <option value="all">Any book</option>
            {BOOKS.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
        </div>

        {licensed && (
          <div role="note" className="mt-4 rounded-2xl border border-line bg-surface p-4 text-sm text-muted">
            <p>
              <span className="font-semibold text-ink">Word search is not available in the {mine}.</span> It is a licensed translation, read online one chapter at a time. You can still type a reference to open it in the {mine}, or search the words of another translation:
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {bundled.map((t) => (
                <Chip key={t.id} active={instead === t.id} onClick={() => setInstead(instead === t.id ? null : t.id)}>
                  Search the {t.id}
                </Chip>
              ))}
            </div>
          </div>
        )}

        {refs && (
          <Link to={readerLink(rangeId(refs[0]!))} className="mt-4 flex items-center justify-between rounded-2xl border border-accent bg-accent-soft p-4 font-semibold text-accent">
            Go to {formatRanges(refs)} <span aria-hidden>→</span>
          </Link>
        )}

        <div aria-live="polite" className="mt-4">
          {busy && <div className="flex justify-center py-8 text-muted"><Spinner /></div>}
          {!busy && result && (
            <>
              <p className="mb-2 text-sm text-muted">
                {result.total === 0 ? 'No verses found.' : `${result.total.toLocaleString()} verse${result.total === 1 ? '' : 's'}${result.total > result.hits.length ? `, showing the first ${result.hits.length}` : ''}`}
                {result.missing > 0 && ` · ${result.missing} book${result.missing === 1 ? ' is' : 's are'} not available offline`}
              </p>
              <ul className="divide-y divide-line">
                {result.hits.map((h) => (
                  <li key={`${h.book}.${h.chapter}.${h.verse}`}>
                    <Link to={`/read/${h.book}/${h.chapter}?v=${h.verse}`} className="block py-3 hover:bg-raised">
                      <span className="text-sm font-semibold text-accent">{bookInfo(h.book).name} {h.chapter}:{h.verse}</span>
                      <span className="scripture mt-0.5 block text-[16px] leading-relaxed text-ink"><Highlighted text={h.text} words={words} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!busy && !result && !refs && translation && <EmptyState emoji="🔎" title="Search the Scriptures">Type a word or phrase, or a reference such as “Romans 8:28”. Put a phrase in "quotes" to match it exactly.</EmptyState>}
        </div>
      </Page>
    </>
  );
}
