/** The Bible assistant (§12B): verse finder, explain a passage, reflection questions, an idea for today, and saved chats. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, deleteDoc, doc, getDocs, limit as qLimit, orderBy, query, writeBatch } from 'firebase/firestore';
import { AI, formatRange, parseRangeId, toLocalDate, type AiAnswer, type AiBlock, type AiMode } from '@app/shared';
import { Button, Card, Chip, EmptyState, PageSpinner, Sheet, Spinner, Textarea, cx, timeAgo, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { Passage } from '@/components/Passage';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { tsMillis } from '@/lib/data';
import { useSession } from '@/lib/session';
import { AiAnswerView } from './AiAnswerView';

interface ThreadDoc {
  title: string;
  mode: AiMode;
  updatedAt?: unknown;
}
interface MessageDoc {
  role: 'user' | 'assistant';
  text?: string;
  refs?: string[];
  mode?: AiMode;
  blocks?: AiBlock[];
  followups?: string[];
}
interface AssistantRequest {
  mode: AiMode;
  text: string;
  refs: string[];
  threadId?: string;
  save: boolean;
}
interface AssistantResponse extends AiAnswer {
  threadId: string | null;
  remaining: number;
  limit: number;
}
/** The exchange in flight (or just answered and not yet back from the saved thread). */
interface Pending {
  thread: string | null;
  text: string;
  refs: string[];
  mode: AiMode;
  /** How many saved messages the thread had when this was sent. */
  base: number;
  answer?: AiAnswer;
}

const COMPOSER_MODES: { id: AiMode; label: string; placeholder: string; inputLabel: string }[] = [
  { id: 'chat', label: 'Ask', placeholder: 'Ask about a passage, a topic, or the Christian life', inputLabel: 'Your question' },
  { id: 'verses', label: 'Find verses', placeholder: 'A topic or need, for example: anxiety, forgiveness, wisdom at work', inputLabel: 'What are you looking for?' },
  { id: 'devotional', label: 'Idea for today', placeholder: 'How are you doing? (optional)', inputLabel: 'How are you doing? (optional)' },
];
const MODE_CAPTION: Record<AiMode, string> = {
  chat: '',
  verses: 'Find verses',
  explain: 'Explain this passage',
  questions: 'Reflection questions',
  devotional: 'Idea for today',
  outline: 'Outline',
};
const STARTERS: { label: string; mode: AiMode; text: string }[] = [
  { label: 'Verses about anxiety', mode: 'verses', text: 'Verses about anxiety' },
  { label: 'Where does the Bible talk about forgiveness?', mode: 'verses', text: 'Where does the Bible talk about forgiveness?' },
  { label: 'An idea for today', mode: 'devotional', text: '' },
];

const refsLabel = (refs: string[]) =>
  refs
    .map((r) => {
      const p = parseRangeId(r);
      return p ? formatRange(p) : '';
    })
    .filter(Boolean)
    .join('; ');

// A second guard beside the per-screen ref, so a remount in development never sends the reader's request twice.
let lastAuto = { key: '', at: 0 };

export default function AssistantPage() {
  const user = useSession((s) => s.user);
  const tier = useSession((s) => s.entitlement?.tier ?? 'free');
  const timeZone = useSession((s) => s.settings.timeZone);
  const [params, setParams] = useSearchParams();
  const uid = user?.uid ?? null;

  const threadId = params.get('t');
  const linkMode = params.get('mode');
  const linkRef = params.get('ref');
  const autoMode: AiMode | null = linkMode === 'explain' || linkMode === 'questions' ? linkMode : null;
  const autoRef = linkRef && parseRangeId(linkRef) ? linkRef : null;

  const [mode, setMode] = useState<AiMode>('chat');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<{ remaining: number; limit: number } | null>(null);
  const [pastOpen, setPastOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<WithId<ThreadDoc> | null>(null);
  const [deleting, setDeleting] = useState(false);

  const messages = useQuery<MessageDoc>(uid && threadId ? query(collection(db, 'users', uid, 'aiThreads', threadId, 'messages'), orderBy('createdAt', 'asc')) : null, `aimsg:${uid}:${threadId}`);
  const threads = useQuery<ThreadDoc>(uid && pastOpen ? query(collection(db, 'users', uid, 'aiThreads'), orderBy('updatedAt', 'desc'), qLimit(50)) : null, `aithreads:${uid}:${pastOpen}`);
  const usage = useDoc<{ count?: number }>(uid ? doc(db, 'users', uid, 'aiUsage', toLocalDate(new Date(), timeZone)) : null);

  // What the screen is showing right now, for code that finishes after a long wait.
  const view = useRef<{ thread: string | null; count: number }>({ thread: threadId, count: 0 });
  useEffect(() => {
    view.current = { thread: threadId, count: threadId ? (messages?.length ?? 0) : 0 };
  }, [threadId, messages]);
  const sending = useRef(false);

  const send = useCallback(
    async (req: { mode: AiMode; text: string; refs?: string[]; fresh?: boolean; restore?: boolean }) => {
      if (sending.current) return;
      const body = req.text.trim().slice(0, AI.maxInputChars);
      const refs = req.refs ?? [];
      if (!body && !refs.length && req.mode !== 'devotional') return;
      const thread = req.fresh ? null : view.current.thread;
      sending.current = true;
      setBusy(true);
      setError(null);
      setPending({ thread, text: body, refs, mode: req.mode, base: thread ? view.current.count : 0 });
      if (req.fresh) {
        view.current = { thread: null, count: 0 };
        setParams({}, { replace: true });
      }
      try {
        const res = await call<AssistantRequest, AssistantResponse>('aiAssistant', { mode: req.mode, text: body, refs, ...(thread ? { threadId: thread } : {}), save: true });
        setQuota({ remaining: res.remaining, limit: res.limit });
        if (view.current.thread === thread) {
          setPending((p) => (p ? { ...p, thread: res.threadId ?? thread, answer: { blocks: res.blocks ?? [], followups: res.followups ?? [] } } : p));
          if (res.threadId && res.threadId !== thread) setParams({ t: res.threadId }, { replace: true });
        } else {
          // The reader moved to another conversation while waiting; the answer is in the saved thread.
          setPending(null);
          toast('Your answer is saved under Past conversations.');
        }
      } catch (e) {
        setPending(null);
        setError(errorMessage(e) || 'The assistant could not answer just now. Please try again.');
        if (req.restore) setText((cur) => cur || body);
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
    [setParams],
  );

  // A link from the reader (/assistant?mode=explain&ref=…) asks its question once, straight away.
  const autoSent = useRef('');
  useEffect(() => {
    if (!autoMode || !autoRef) {
      autoSent.current = '';
      return;
    }
    if (!uid) return;
    const key = `${autoMode}:${autoRef}`;
    if (autoSent.current === key) return;
    autoSent.current = key;
    if (lastAuto.key === key && Date.now() - lastAuto.at < 3000) return;
    lastAuto = { key, at: Date.now() };
    void send({ mode: autoMode, text: '', refs: [autoRef], fresh: true });
  }, [uid, autoMode, autoRef, send]);

  const pendingHere = pending && pending.thread === threadId ? pending : null;
  const showPending = pendingHere && (!pendingHere.answer || messages === undefined || messages.length <= pendingHere.base);
  const shown = threadId ? (messages ?? []) : [];
  const loadingThread = Boolean(threadId) && messages === undefined && !showPending;
  const lastAssistant = shown.reduce((at, m, i) => (m.role === 'assistant' ? i : at), -1);

  const bottom = useRef<HTMLDivElement>(null);
  const shownCount = shown.length;
  const pendingAnswered = Boolean(pendingHere?.answer);
  useEffect(() => {
    if (shownCount || pendingHere || error) bottom.current?.scrollIntoView({ block: 'end' });
  }, [shownCount, pendingHere, pendingAnswered, error]);

  const limit = quota?.limit ?? AI.dailyLimit[tier] ?? AI.dailyLimit.free ?? 0;
  const remaining = usage ? Math.max(0, limit - (usage.count ?? 0)) : (quota?.remaining ?? (usage === null ? limit : null));

  const composer = COMPOSER_MODES.find((m) => m.id === mode) ?? COMPOSER_MODES[0]!;
  const canSend = !busy && (mode === 'devotional' || text.trim().length > 0);
  const submit = () => {
    if (!canSend) return;
    const body = text;
    setText('');
    void send({ mode, text: body, restore: true });
    if (mode !== 'chat') setMode('chat');
  };
  const newConversation = () => {
    if (!busy) setPending(null);
    setError(null);
    setMode('chat');
    setParams({}, { replace: false });
  };
  const openThread = (id: string) => {
    setPastOpen(false);
    setError(null);
    setParams({ t: id });
  };
  const removeThread = async (t: WithId<ThreadDoc>) => {
    if (!uid) return;
    setDeleting(true);
    try {
      const ref = doc(db, 'users', uid, 'aiThreads', t.id);
      const msgs = await getDocs(collection(ref, 'messages'));
      for (let i = 0; i < msgs.docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const m of msgs.docs.slice(i, i + 400)) batch.delete(m.ref);
        await batch.commit();
      }
      await deleteDoc(ref);
      if (view.current.thread === t.id) {
        setPending(null);
        setParams({}, { replace: true });
      }
      setConfirmDelete(null);
      toast('Conversation deleted');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  if (!user) {
    return (
      <>
        <PageHeader title="Bible assistant" back />
        <EmptyState emoji="💬" title="Sign in to use the assistant" action={<Link className="font-semibold text-accent" to="/signin">Sign in</Link>}>
          It helps you find passages, understand them in context, and reflect on them.
        </EmptyState>
      </>
    );
  }

  const userBubble = (m: { text?: string; refs?: string[]; mode?: AiMode }, key: string) => {
    const refs = (m.refs ?? []).filter((r) => parseRangeId(r));
    const caption = m.mode ? MODE_CAPTION[m.mode] : '';
    const body = m.text || refsLabel(refs) || (m.mode === 'devotional' ? 'A reading idea for today' : '');
    return (
      <li key={key} className="space-y-2">
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-[15px] text-ink">
            {caption && <p className="text-xs font-medium text-accent">{caption}</p>}
            <p className="whitespace-pre-wrap break-words">
              <span className="sr-only">You: </span>
              {body}
            </p>
          </div>
        </div>
        {refs.map((r) => (
          <Passage key={r} refId={r} compact />
        ))}
      </li>
    );
  };

  const empty = !threadId && !pendingHere;

  return (
    <>
      <PageHeader
        title="Bible assistant"
        back
        actions={
          <>
            <Button variant="ghost" size="sm" className="h-9" aria-label="Past conversations" onClick={() => setPastOpen(true)}>
              <span className="sm:hidden">Past</span>
              <span className="hidden sm:inline">Past conversations</span>
            </Button>
            <Button variant="secondary" size="sm" className="h-9" aria-label="New conversation" onClick={newConversation} disabled={empty && !error}>
              <span className="sm:hidden">New</span>
              <span className="hidden sm:inline">New conversation</span>
            </Button>
          </>
        }
      />
      <Page className="flex min-h-[calc(100dvh-9rem)] flex-col">
        <p className="text-xs text-muted">
          Answers are AI-generated. The assistant gives references and the app shows the Bible text. For serious matters, talk with your pastor.{' '}
          <Link to="/settings" className="font-medium text-accent hover:underline">
            Personalize with my reading history
          </Link>{' '}
          is in Settings.
        </p>

        <div className="flex-1 py-4">
          {loadingThread ? (
            <PageSpinner />
          ) : empty ? (
            <div className="mx-auto max-w-md py-6 text-center">
              <div aria-hidden className="text-4xl">
                💬
              </div>
              <h2 className="mt-3 text-lg font-semibold text-ink">What would you like to look into?</h2>
              <p className="mt-1 text-sm text-muted">
                Find verses on a topic, ask a question about the Bible, or get a passage and a short focus for today. To have a passage explained or to get reflection questions, select verses in the{' '}
                <Link to="/read" className="font-medium text-accent hover:underline">
                  reader
                </Link>{' '}
                and choose Explain or Questions.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {STARTERS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    disabled={busy}
                    onClick={() => void send({ mode: s.mode, text: s.text })}
                    className="min-h-9 rounded-2xl border border-line bg-surface px-3 py-1.5 text-sm text-ink transition hover:bg-accent-soft disabled:opacity-50"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ul className="space-y-4" aria-label="Conversation">
              {threadId && messages !== undefined && !shown.length && !showPending && (
                <li>
                  <EmptyState emoji="🗂️" title="This conversation is no longer here" action={<Button onClick={newConversation}>Start a new one</Button>} />
                </li>
              )}
              {shown.map((m, i) =>
                m.role === 'user' ? (
                  userBubble(m, m.id)
                ) : (
                  <li key={m.id}>
                    <Card>
                      <span className="sr-only">Assistant: </span>
                      <AiAnswerView
                        answer={{ blocks: m.blocks ?? [], followups: m.followups ?? [] }}
                        onFollowup={i === lastAssistant && !busy && !showPending ? (q) => void send({ mode: 'chat', text: q }) : undefined}
                      />
                    </Card>
                  </li>
                ),
              )}
              {showPending && userBubble(pendingHere, 'pending-q')}
              {showPending && pendingHere.answer && (
                <li>
                  <Card>
                    <span className="sr-only">Assistant: </span>
                    <AiAnswerView answer={pendingHere.answer} onFollowup={busy ? undefined : (q) => void send({ mode: 'chat', text: q })} />
                  </Card>
                </li>
              )}
              {showPending && !pendingHere.answer && (
                <li>
                  <Card role="status" className="flex items-center gap-3 text-sm text-muted">
                    <Spinner small />
                    <span>Thinking it through. This can take up to a minute.</span>
                  </Card>
                </li>
              )}
            </ul>
          )}
          {error && (
            <Card role="alert" className="mt-4 border-danger text-sm text-ink">
              {error}
            </Card>
          )}
          <div ref={bottom} />
        </div>

        <form
          className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-line bg-paper px-4 pb-2 pt-3 md:bottom-0"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="mb-2 flex items-center gap-2 overflow-x-auto" role="group" aria-label="What kind of help">
            {COMPOSER_MODES.map((m) => (
              <Chip key={m.id} active={mode === m.id} onClick={() => setMode(m.id)}>
                {m.label}
              </Chip>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={text}
              maxLength={AI.maxInputChars}
              aria-label={composer.inputLabel}
              placeholder={composer.placeholder}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="max-h-40 resize-none"
            />
            <Button type="submit" busy={busy} disabled={!canSend}>
              {mode === 'devotional' && !text.trim() ? 'Suggest' : 'Send'}
            </Button>
          </div>
          <p className={cx('mt-1.5 text-xs', remaining === 0 ? 'text-danger' : 'text-muted')} aria-live="polite">
            {remaining === null ? `Up to ${limit} requests a day` : `${remaining} of ${limit} left today`}
          </p>
        </form>
      </Page>

      <Sheet
        open={pastOpen}
        onClose={() => {
          setPastOpen(false);
          setConfirmDelete(null);
        }}
        title={confirmDelete ? 'Delete this conversation?' : 'Past conversations'}
        footer={
          confirmDelete ? (
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmDelete(null)} disabled={deleting}>
                Keep it
              </Button>
              <Button variant="danger" busy={deleting} onClick={() => void removeThread(confirmDelete)}>
                Delete
              </Button>
            </div>
          ) : undefined
        }
      >
        {confirmDelete ? (
          <p className="text-sm text-ink">
            “{confirmDelete.title}” and its answers will be removed for good. This cannot be undone.
          </p>
        ) : threads === undefined ? (
          <PageSpinner />
        ) : !threads.length ? (
          <EmptyState emoji="🗂️" title="No saved conversations yet">
            Your conversations with the assistant are kept here, visible only to you. You can delete any of them.
          </EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">Only you can see these.</p>
            <ul className="divide-y divide-line">
              {threads.map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-1.5">
                  <button type="button" onClick={() => openThread(t.id)} className="min-h-11 min-w-0 flex-1 rounded-lg px-1 text-left hover:bg-raised" aria-current={t.id === threadId ? 'true' : undefined}>
                    <span className={cx('block truncate text-[15px]', t.id === threadId ? 'font-semibold text-accent' : 'text-ink')}>{t.title || 'Conversation'}</span>
                    <span className="block text-xs text-muted">
                      {[MODE_CAPTION[t.mode] || 'Chat', t.updatedAt ? timeAgo(tsMillis(t.updatedAt)) : ''].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  <Button variant="ghost" size="sm" className="h-9 text-danger" aria-label={`Delete “${t.title || 'conversation'}”`} onClick={() => setConfirmDelete(t)}>
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Sheet>
    </>
  );
}
