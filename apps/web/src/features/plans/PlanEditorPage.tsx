import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { doc } from 'firebase/firestore';
import { COLOR_CHOICES, EMOJI_CHOICES, LIMITS, formatRange, parseRangeId, parseReferences, planDaySchema, planMetaSchema, rangeId, type AiAnswer, type Plan, type PlanBlock, type PlanDay, type ReviewFinding } from '@app/shared';
import { Button, Card, Chip, EmptyState, Field, Input, PageSpinner, SectionTitle, Select, Sheet, Textarea, cx, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { Passage } from '@/components/Passage';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDocs, useMyGroups } from '@/lib/data';
import { useDoc } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { AiAnswerView } from '@/features/assistant/AiAnswerView';
import { StatusChip } from './GroupPlans';
import { fetchRevisionDays, fetchRevisionMeta, formatPassages, plural } from './plansData';

// ---------- the working copy ----------

type BlockType = PlanBlock['type'];
interface EBlock {
  key: number;
  type: BlockType;
  text: string;
  ref: string;
  source: string;
}
interface EDay {
  key: number;
  title: string;
  passages: string[];
  blocks: EBlock[];
}
interface Meta {
  title: string;
  description: string;
  emoji: string;
  color: string;
  topics: string[];
}

let keySeq = 1;
const newDay = (): EDay => ({ key: keySeq++, title: '', passages: [], blocks: [] });
const newBlock = (type: BlockType, ref = ''): EBlock => ({ key: keySeq++, type, text: '', ref, source: '' });

const fromPlanDay = (d: PlanDay): EDay => ({
  key: keySeq++,
  title: d.title ?? '',
  passages: d.passages ?? [],
  blocks: (d.blocks ?? []).map((b) => ({ key: keySeq++, type: b.type, text: 'text' in b ? b.text : '', ref: b.type === 'scripture' ? b.ref : '', source: b.type === 'quote' ? b.source : '' })),
});

function toBlock(b: EBlock): PlanBlock | null {
  if (b.type === 'scripture') return b.ref ? { type: 'scripture', ref: b.ref } : null;
  const text = b.text.trim();
  if (!text) return null;
  return b.type === 'quote' ? { type: 'quote', text, source: b.source.trim() } : { type: b.type, text };
}

/** Empty blocks are dropped; days are numbered in order. */
const toPlanDays = (days: EDay[]): PlanDay[] => days.map((d, i) => ({ n: i + 1, title: d.title.trim(), passages: d.passages, blocks: d.blocks.map(toBlock).filter((b): b is PlanBlock => b !== null) }));

function problemWith(meta: Meta, days: PlanDay[]): string | null {
  if (meta.title.trim().length < 3) return 'Give it a title of at least three letters.';
  if (!planMetaSchema.safeParse(meta).success) return 'Check the title, description, and topics: one of them is too long.';
  if (!days.length) return 'Add at least one day.';
  if (days.length > LIMITS.planDaysMax) return `A plan can have at most ${LIMITS.planDaysMax} days.`;
  for (const d of days) {
    if (d.passages.length > LIMITS.passagesPerSessionMax) return `Day ${d.n} has more than ${LIMITS.passagesPerSessionMax} passages.`;
    if (d.blocks.length > LIMITS.planBlocksPerDayMax) return `Day ${d.n} has more than ${LIMITS.planBlocksPerDayMax} blocks.`;
    if (!planDaySchema.safeParse(d).success) return `Something in day ${d.n} is too long or not a valid reference.`;
  }
  return null;
}

const BLOCK_LABEL: Record<BlockType, string> = { heading: 'Heading', paragraph: 'Paragraph', scripture: 'Scripture', question: 'Reflection question', prayer: 'Prayer', quote: 'Quote' };
const BLOCK_ORDER: BlockType[] = ['heading', 'paragraph', 'scripture', 'question', 'prayer', 'quote'];
const BLOCK_HINT: Partial<Record<BlockType, string>> = {
  paragraph: 'References you type, like John 3:16, become links. To show the words of Scripture, add a Scripture block.',
  question: 'A question for the reader to think or pray about.',
  prayer: 'A short prayer the reader can pray.',
  quote: 'Words from a book, a hymn, or a teacher. For Scripture, use a Scripture block instead.',
};

// ---------- page ----------

export default function PlanEditorPage() {
  const { id: routeId } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const user = useSession((s) => s.user);
  const planDoc = useDoc<Plan>(routeId ? doc(db, 'plans', routeId) : null);

  const [meta, setMeta] = useState<Meta>({ title: '', description: '', emoji: EMOJI_CHOICES[0], color: COLOR_CHOICES[0], topics: [] });
  const [days, setDays] = useState<EDay[]>(() => [newDay()]);
  const [openDay, setOpenDay] = useState<number | null>(() => null);
  const [ready, setReady] = useState(!routeId);
  const [loadError, setLoadError] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [topicText, setTopicText] = useState('');
  const [sheet, setSheet] = useState<'share' | 'ideas' | 'check' | null>(params.get('share') === '1' ? 'share' : null);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  // Open the first day of a brand-new plan.
  useEffect(() => {
    if (!routeId) setOpenDay(days[0]?.key ?? null);
  }, []);

  // Load the author's newest revision once.
  const mine = Boolean(planDoc && user && planDoc.authorUid === user.uid);
  useEffect(() => {
    if (!routeId || !planDoc || !mine || loadedFor.current === routeId) return;
    loadedFor.current = routeId;
    let live = true;
    setReady(false);
    // The newest revision carries its own title and description; while an older one is live, the plan document shows that one's.
    Promise.all([fetchRevisionDays(routeId, planDoc.latestRevision), fetchRevisionMeta(routeId, planDoc.latestRevision)]).then(
      ([loaded, pending]) => {
        if (!live) return;
        setMeta({ title: planDoc.title, description: planDoc.description, emoji: planDoc.emoji, color: planDoc.color, topics: planDoc.topics ?? [], ...pending });
        setDays(loaded.length ? loaded.map(fromPlanDay) : [newDay()]);
        setDirty(false);
        setReady(true);
      },
      () => live && setLoadError(true),
    );
    return () => {
      live = false;
    };
  }, [routeId, planDoc?.id, mine]);

  // Warn before the tab closes or an in-app link is followed with unsaved changes.
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.origin !== location.origin) return;
      if (a.pathname === location.pathname) return;
      e.preventDefault();
      setLeaveTo(a.pathname + a.search + a.hash);
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  const change = () => setDirty(true);
  const patchMeta = (p: Partial<Meta>) => {
    setMeta((m) => ({ ...m, ...p }));
    change();
  };
  const patchDay = (key: number, fn: (d: EDay) => EDay) => {
    setDays((ds) => ds.map((d) => (d.key === key ? fn(d) : d)));
    change();
  };
  const moveDay = (i: number, by: number) => {
    setDays((ds) => {
      const j = i + by;
      if (j < 0 || j >= ds.length) return ds;
      const next = [...ds];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    change();
  };
  const removeDay = (i: number) => {
    const removed = days[i];
    if (!removed) return;
    setDays((ds) => ds.filter((d) => d.key !== removed.key));
    change();
    toast(`Day ${i + 1} removed`, { action: { label: 'Undo', run: () => setDays((ds) => [...ds.slice(0, i), removed, ...ds.slice(i)]) } });
  };
  const addDay = () => {
    if (days.length >= LIMITS.planDaysMax) return toastError(`A plan can have at most ${LIMITS.planDaysMax} days.`);
    const d = newDay();
    setDays((ds) => [...ds, d]);
    setOpenDay(d.key);
    change();
  };
  const addTopic = () => {
    const t = topicText.trim().slice(0, 30);
    if (!t) return;
    if (meta.topics.length >= 8) return toastError('Eight topics is the most a plan can have.');
    if (!meta.topics.some((x) => x.toLowerCase() === t.toLowerCase())) patchMeta({ topics: [...meta.topics, t] });
    setTopicText('');
  };

  const planDays = toPlanDays(days);
  const cleanMeta: Meta = { ...meta, title: meta.title.trim(), description: meta.description.trim() };
  const inReview = planDoc?.status === 'in_review';

  /** Saves the working copy. Returns the plan id, or null when it could not be saved. */
  const save = async (thenShare = false): Promise<string | null> => {
    const problem = problemWith(cleanMeta, planDays);
    if (problem) {
      toastError(problem);
      return null;
    }
    if (routeId && !dirty) return routeId;
    setSaving(true);
    try {
      const r = await call<unknown, { planId: string; revision: number }>('savePlan', { ...(routeId ? { planId: routeId } : {}), meta: cleanMeta, days: planDays });
      setDirty(false);
      dirtyRef.current = false;
      toast('Draft saved');
      if (!routeId) {
        loadedFor.current = r.planId;
        nav(`/plans/${r.planId}/edit${thenShare ? '?share=1' : ''}`, { replace: true });
      }
      return r.planId;
    } catch (e) {
      toastError(errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const share = async () => {
    const id = await save(true);
    if (id) setSheet('share');
  };
  const closeSheet = () => {
    setSheet(null);
    if (params.get('share')) setParams({}, { replace: true });
  };
  const close = () => {
    const to = routeId ? `/plans/${routeId}` : '/plans?tab=writing';
    if (dirty) setLeaveTo(to);
    else nav(to);
  };

  const header = (
    <PageHeader
      title={routeId ? 'Edit plan' : 'New plan or devotional'}
      subtitle={dirty ? 'Unsaved changes' : routeId ? 'All changes saved' : undefined}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={close}>Close</Button>
          <Button size="sm" busy={saving} disabled={inReview || !ready} onClick={() => void save()}>Save draft</Button>
        </>
      }
    />
  );

  if (routeId && (planDoc === null || (planDoc && !mine) || loadError)) {
    return (
      <>
        <PageHeader title="Edit plan" back="/plans?tab=writing" />
        <EmptyState emoji="✍️" title={loadError ? 'This plan could not be loaded' : 'This plan is not yours to edit'}>
          {loadError ? 'Check your connection and try again.' : 'Only the person who wrote a plan can change it.'}
        </EmptyState>
      </>
    );
  }
  if (!ready) {
    return (
      <>
        {header}
        <PageSpinner />
      </>
    );
  }

  return (
    <>
      {header}
      <Page>
        {planDoc && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
            <StatusChip status={planDoc.status} />
            {inReview && <span>This is being reviewed right now, so it cannot be changed for a moment.</span>}
            {!inReview && planDoc.liveRevision !== null && <span>The shared version stays as it is until you choose Share again.</span>}
          </div>
        )}
        {user && !user.emailVerified && <p className="mb-3 rounded-xl bg-raised px-3 py-2 text-sm text-muted">Verify your email address (in Settings) before saving what you write.</p>}

        <Card className="space-y-4">
          <Field label="Title">{(id) => <Input id={id} value={meta.title} maxLength={LIMITS.titleMax} placeholder="For example: Seven days in Philippians" onChange={(e) => patchMeta({ title: e.target.value })} />}</Field>
          <Field label="Description" hint="A sentence or two about what this is and who it is for.">
            {(id) => <Textarea id={id} value={meta.description} maxLength={LIMITS.descriptionMax} onChange={(e) => patchMeta({ description: e.target.value })} />}
          </Field>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-ink">Emoji</legend>
            <div className="flex flex-wrap gap-1.5">
              {EMOJI_CHOICES.map((em) => (
                <button key={em} type="button" aria-label={`Emoji ${em}`} aria-pressed={meta.emoji === em} onClick={() => patchMeta({ emoji: em })} className={cx('flex h-10 w-10 items-center justify-center rounded-xl border text-xl', meta.emoji === em ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-raised')}>
                  <span aria-hidden>{em}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-ink">Colour</legend>
            <div className="flex flex-wrap gap-2">
              {COLOR_CHOICES.map((c) => (
                <button key={c} type="button" aria-label={c} aria-pressed={meta.color === c} onClick={() => patchMeta({ color: c })} className={cx('flex h-10 w-10 items-center justify-center rounded-full border-2', meta.color === c ? 'border-ink' : 'border-transparent')}>
                  <span aria-hidden className={cx('tone-solid block h-7 w-7 rounded-full', `tone-${c}`)} />
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <Field label="Topics" hint={`Up to 8. They help people find it in the library. ${meta.topics.length} of 8 used.`}>
              {(id) => (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTopic();
                  }}
                >
                  <Input id={id} value={topicText} maxLength={30} placeholder="For example: Prayer" onChange={(e) => setTopicText(e.target.value)} />
                  <Button type="submit" variant="secondary" disabled={!topicText.trim() || meta.topics.length >= 8}>Add</Button>
                </form>
              )}
            </Field>
            {meta.topics.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Topics">
                {meta.topics.map((t) => (
                  <RemovableChip key={t} label={t} onRemove={() => patchMeta({ topics: meta.topics.filter((x) => x !== t) })} />
                ))}
              </ul>
            )}
          </div>
        </Card>

        <SectionTitle>{plural(days.length, 'day')}</SectionTitle>
        <ol className="space-y-2">
          {days.map((d, i) => (
            <DayEditor
              key={d.key}
              day={d}
              n={i + 1}
              count={days.length}
              open={openDay === d.key}
              onToggle={() => setOpenDay(openDay === d.key ? null : d.key)}
              onMove={(by) => moveDay(i, by)}
              onRemove={() => removeDay(i)}
              onChange={(fn) => patchDay(d.key, fn)}
            />
          ))}
        </ol>
        <Button className="mt-3" variant="secondary" block onClick={addDay}>+ Add a day</Button>

        <Card className="mt-6 space-y-3">
          <p className="text-sm text-muted">Your work is private until you share it. Save as often as you like.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSheet('ideas')}>Ideas</Button>
            <Button variant="secondary" onClick={() => setSheet('check')}>Check before submitting</Button>
            <span className="flex-1" />
            <Button variant="secondary" busy={saving} disabled={inReview} onClick={() => void save()}>Save draft</Button>
            <Button busy={saving} disabled={inReview} onClick={share}>Share…</Button>
          </div>
        </Card>
      </Page>

      {sheet === 'share' && routeId && <ShareSheet planId={routeId} plan={planDoc ?? null} onClose={closeSheet} />}
      {sheet === 'ideas' && <IdeasSheet meta={cleanMeta} onClose={closeSheet} />}
      {sheet === 'check' && (
        <CheckSheet
          meta={cleanMeta}
          days={planDays}
          problem={problemWith(cleanMeta, planDays)}
          onClose={closeSheet}
          onGoToDay={(n) => {
            closeSheet();
            setOpenDay(days[n - 1]?.key ?? null);
          }}
        />
      )}
      <Sheet
        open={leaveTo !== null}
        onClose={() => setLeaveTo(null)}
        title="Leave without saving?"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setLeaveTo(null)}>Keep editing</Button>
            <Button
              variant="danger"
              block
              onClick={() => {
                const to = leaveTo;
                dirtyRef.current = false;
                setDirty(false);
                setLeaveTo(null);
                if (to) nav(to);
              }}
            >
              Leave
            </Button>
          </div>
        }
      >
        <p className="text-[15px] text-ink">You have changes that are not saved yet. If you leave now they will be lost.</p>
      </Sheet>
    </>
  );
}

// ---------- small pieces ----------

function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="inline-flex h-9 items-center gap-1 rounded-full border border-line bg-surface pl-3 pr-1 text-sm text-ink">
      {label}
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-raised">
        ✕
      </button>
    </li>
  );
}

/** Scripture is chosen by reference only: the text typed here is parsed, never stored as written. */
function RefInput({ label, hint, buttonLabel, onAdd }: { label: string; hint?: string; buttonLabel: string; onAdd: (ids: string[]) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (!text.trim()) return;
    const ranges = parseReferences(text);
    const ids = (ranges ?? []).map(rangeId).filter((r) => r.length <= 40 && parseRangeId(r) !== null);
    if (!ranges || !ids.length || ids.length !== ranges.length) return setError('That does not look like a Bible reference. Try “John 3:16-18” or “Psalm 23; Romans 8”.');
    onAdd(ids);
    setText('');
    setError(null);
  };
  return (
    <Field label={label} hint={hint} error={error}>
      {(id) => (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            id={id}
            value={text}
            placeholder="John 3:16-18"
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
          <Button type="submit" variant="secondary" disabled={!text.trim()}>{buttonLabel}</Button>
        </form>
      )}
    </Field>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink disabled:opacity-30">
      <span aria-hidden>{children}</span>
    </button>
  );
}

function DayEditor({ day, n, count, open, onToggle, onMove, onRemove, onChange }: { day: EDay; n: number; count: number; open: boolean; onToggle: () => void; onMove: (by: number) => void; onRemove: () => void; onChange: (fn: (d: EDay) => EDay) => void }) {
  const [adding, setAdding] = useState(false);
  const written = day.blocks.length;
  const summary = [day.title.trim(), formatPassages(day.passages, { short: true }), written ? plural(written, 'block') : ''].filter(Boolean).join(' · ');

  const patchBlock = (key: number, p: Partial<EBlock>) => onChange((d) => ({ ...d, blocks: d.blocks.map((b) => (b.key === key ? { ...b, ...p } : b)) }));
  const moveBlock = (i: number, by: number) =>
    onChange((d) => {
      const j = i + by;
      if (j < 0 || j >= d.blocks.length) return d;
      const blocks = [...d.blocks];
      [blocks[i], blocks[j]] = [blocks[j]!, blocks[i]!];
      return { ...d, blocks };
    });
  const addBlocks = (blocks: EBlock[]) => {
    if (day.blocks.length + blocks.length > LIMITS.planBlocksPerDayMax) return toastError(`A day can have at most ${LIMITS.planBlocksPerDayMax} blocks.`);
    onChange((d) => ({ ...d, blocks: [...d.blocks, ...blocks] }));
  };
  const addPassages = (ids: string[]) => {
    const next = [...day.passages, ...ids.filter((p) => !day.passages.includes(p))];
    if (next.length > LIMITS.passagesPerSessionMax) return toastError(`A day can have at most ${LIMITS.passagesPerSessionMax} passages.`);
    onChange((d) => ({ ...d, passages: next }));
  };

  return (
    <li className={cx('rounded-2xl border bg-surface', open ? 'border-accent' : 'border-line')}>
      <div className="flex items-center gap-1 p-1.5">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left hover:bg-raised">
          <span className="shrink-0 text-sm font-semibold text-ink">Day {n}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted">{summary || 'Empty so far'}</span>
          <span aria-hidden className="text-muted">{open ? '▾' : '▸'}</span>
        </button>
        <IconButton label={`Move day ${n} up`} disabled={n === 1} onClick={() => onMove(-1)}>↑</IconButton>
        <IconButton label={`Move day ${n} down`} disabled={n === count} onClick={() => onMove(1)}>↓</IconButton>
        <IconButton label={`Remove day ${n}`} disabled={count === 1} onClick={onRemove}>✕</IconButton>
      </div>
      {open && (
        <div className="space-y-4 border-t border-line p-3">
          <Field label="Day title (optional)">{(id) => <Input id={id} value={day.title} maxLength={LIMITS.titleMax} onChange={(e) => onChange((d) => ({ ...d, title: e.target.value }))} />}</Field>

          <div>
            <RefInput label="Passages to read" hint="Type one or more references, separated by semicolons. These are what the reader is asked to read that day." buttonLabel="Add" onAdd={addPassages} />
            {day.passages.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Passages for day ${n}`}>
                {day.passages.map((p) => {
                  const r = parseRangeId(p);
                  return <RemovableChip key={p} label={r ? formatRange(r) : p} onRemove={() => onChange((d) => ({ ...d, passages: d.passages.filter((x) => x !== p) }))} />;
                })}
              </ul>
            )}
          </div>

          <div>
            <p className="text-sm font-medium text-ink">Written content (optional)</p>
            <p className="text-xs text-muted">Add this to make the day a devotional. Leave it empty for a plain reading plan.</p>
            <ol className="mt-2 space-y-3">
              {day.blocks.map((b, i) => (
                <li key={b.key} className="rounded-xl border border-line bg-paper p-2">
                  <div className="flex items-center gap-1">
                    <span className="flex-1 pl-1 text-xs font-semibold uppercase tracking-wider text-muted">{BLOCK_LABEL[b.type]}</span>
                    <IconButton label={`Move ${BLOCK_LABEL[b.type]} up`} disabled={i === 0} onClick={() => moveBlock(i, -1)}>↑</IconButton>
                    <IconButton label={`Move ${BLOCK_LABEL[b.type]} down`} disabled={i === day.blocks.length - 1} onClick={() => moveBlock(i, 1)}>↓</IconButton>
                    <IconButton label={`Remove ${BLOCK_LABEL[b.type]}`} onClick={() => onChange((d) => ({ ...d, blocks: d.blocks.filter((x) => x.key !== b.key) }))}>✕</IconButton>
                  </div>
                  {b.type === 'scripture' ? (
                    <Passage refId={b.ref} compact showLink={false} />
                  ) : b.type === 'heading' ? (
                    <Input aria-label="Heading" value={b.text} maxLength={200} onChange={(e) => patchBlock(b.key, { text: e.target.value })} />
                  ) : (
                    <>
                      <Textarea aria-label={BLOCK_LABEL[b.type]} rows={b.type === 'paragraph' ? 5 : 3} value={b.text} maxLength={LIMITS.planBlockTextMax} onChange={(e) => patchBlock(b.key, { text: e.target.value })} />
                      {b.type === 'quote' && <Input className="mt-2" aria-label="Who said it, or where it is from" placeholder="Who said it, or where it is from" value={b.source} maxLength={200} onChange={(e) => patchBlock(b.key, { source: e.target.value })} />}
                      {BLOCK_HINT[b.type] && <p className="mt-1 text-xs text-muted">{BLOCK_HINT[b.type]}</p>}
                    </>
                  )}
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Add a block">
              {BLOCK_ORDER.map((t) => (
                <Chip key={t} active={t === 'scripture' && adding} onClick={() => (t === 'scripture' ? setAdding(!adding) : addBlocks([newBlock(t)]))}>
                  + {BLOCK_LABEL[t]}
                </Chip>
              ))}
            </div>
            {adding && (
              <div className="mt-3 rounded-xl bg-raised p-3">
                <RefInput
                  label="Which passage?"
                  hint="Scripture is always shown from the app’s own Bible text, in each reader’s translation. You choose the reference; the words cannot be typed or changed."
                  buttonLabel="Insert"
                  onAdd={(ids) => {
                    addBlocks(ids.map((r) => newBlock('scripture', r)));
                    setAdding(false);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

// ---------- share ----------

type Scope = 'private' | 'group' | 'church' | 'public';

function ShareSheet({ planId, plan, onClose }: { planId: string; plan: Plan | null; onClose: () => void }) {
  const nav = useNavigate();
  const groups = useMyGroups();
  const churchIds = useSession((s) => s.memberIndex.churchIds) ?? [];
  const churches = useDocs<{ name: string }>(churchIds.map((c) => `churches/${c}`));
  const initial: Scope = plan && plan.scope !== 'builtin' ? plan.scope : 'private';
  const [scope, setScope] = useState<Scope>(initial);
  const [groupId, setGroupId] = useState(plan?.groupId ?? '');
  const [churchId, setChurchId] = useState(plan?.churchId && churchIds.includes(plan.churchId) ? plan.churchId : (churchIds[0] ?? ''));
  const [busy, setBusy] = useState(false);
  const gid = groupId || groups[0]?.id || '';

  const options: { id: Scope; label: string; explain: string; disabled?: string }[] = [
    { id: 'private', label: 'Only me', explain: 'Nobody else can see it. You can start it yourself straight away. Nothing is reviewed.' },
    { id: 'group', label: 'One of my groups', explain: 'Members of that group can see and start it straight away, and a leader can run it for the whole group. Nothing is reviewed; group leaders can remove it.', disabled: groups.length ? undefined : 'Join or create a group first.' },
    { id: 'church', label: 'My church', explain: 'A church admin reads it and approves it before members can see it. You will get a notification either way. (If you are a church admin, it is shared straight away.)', disabled: churchIds.length ? undefined : 'Join a church first.' },
    { id: 'public', label: 'Public library', explain: 'Anyone using the app can find and start it. First it goes through an automatic review that checks the references and reads the content against the basics of the Christian faith. Most are listed within a few minutes. Sometimes it is held for a person to look at, and you will be told what they decide.' },
  ];

  const submit = async () => {
    setBusy(true);
    try {
      await call('submitPlan', { planId, scope, ...(scope === 'group' ? { groupId: gid } : {}), ...(scope === 'church' ? { churchId } : {}) });
      toast(scope === 'private' ? 'Ready. Only you can see it.' : scope === 'group' ? 'Shared with the group.' : scope === 'church' ? 'Sent to your church.' : 'Sent for review. You will get a notification soon.');
      onClose();
      nav(`/plans/${planId}`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const blocked = (scope === 'group' && !gid) || (scope === 'church' && !churchId);
  return (
    <Sheet open wide onClose={onClose} title="Share" footer={<Button block busy={busy} disabled={blocked} onClick={submit}>{scope === 'public' ? 'Send for review' : scope === 'church' ? 'Send to my church' : scope === 'group' ? 'Share with the group' : 'Keep it private'}</Button>}>
      <p className="mb-3 text-sm text-muted">Choose who can see this. You can change it later.</p>
      {plan && plan.liveRevision !== null && <p className="mb-3 rounded-xl bg-raised px-3 py-2 text-sm text-ink">A version is already shared. It stays available while any review of your new edits takes place.</p>}
      <fieldset className="space-y-2">
        <legend className="sr-only">Who can see it</legend>
        {options.map((o) => (
          <label key={o.id} className={cx('block rounded-xl border px-3 py-2.5', scope === o.id ? 'border-accent bg-accent-soft' : 'border-line', o.disabled && 'opacity-60')}>
            <span className="flex items-center gap-3 text-[15px] font-medium text-ink">
              <input type="radio" name="scope" disabled={Boolean(o.disabled)} checked={scope === o.id} onChange={() => setScope(o.id)} className="accent-[var(--accent)]" />
              {o.label}
            </span>
            <span className="mt-1 block pl-7 text-sm text-muted">{o.disabled ?? o.explain}</span>
          </label>
        ))}
      </fieldset>
      {scope === 'group' && groups.length > 0 && (
        <div className="mt-3">
          <Field label="Which group?">
            {(id) => (
              <Select id={id} value={gid} onChange={(e) => setGroupId(e.target.value)}>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
      {scope === 'church' && churchIds.length > 1 && (
        <div className="mt-3">
          <Field label="Which church?">
            {(id) => (
              <Select id={id} value={churchId} onChange={(e) => setChurchId(e.target.value)}>
                {churchIds.map((c) => (
                  <option key={c} value={c}>{churches[`churches/${c}`]?.name ?? 'Church'}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
    </Sheet>
  );
}

// ---------- the author's helper ----------

function IdeasSheet({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [left, setLeft] = useState<{ remaining: number; limit: number } | null>(null);

  const ask = async (extra?: string) => {
    const typed = (extra ?? text).trim();
    const prompt = [meta.title && `Title: ${meta.title}`, meta.description && `Description: ${meta.description}`, typed].filter(Boolean).join('\n').slice(0, 4000);
    if (!prompt) return toastError('Add a title, or say what you would like to write about.');
    setBusy(true);
    try {
      const r = await call<unknown, AiAnswer & { remaining: number; limit: number }>('aiAssistant', { mode: 'outline', text: prompt, save: false });
      setAnswer({ blocks: r.blocks, followups: r.followups });
      setLeft({ remaining: r.remaining, limit: r.limit });
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open wide onClose={onClose} title="Ideas" footer={<Button block busy={busy} onClick={() => void ask()}>{answer ? 'Ask again' : 'Suggest an outline'}</Button>}>
      <p className="mb-3 text-sm text-muted">The assistant suggests an outline and passages to consider, using your title and description. It gives references, never the words of Scripture, and the writing stays yours.</p>
      <Field label="What are you hoping to write about? (optional)">{(id) => <Textarea id={id} value={text} maxLength={2000} placeholder="For example: five days on trusting God when plans change" onChange={(e) => setText(e.target.value)} />}</Field>
      {busy && <p role="status" className="mt-4 text-sm text-muted">Thinking…</p>}
      {answer && !busy && (
        <div className="mt-4">
          <AiAnswerView
            answer={answer}
            onFollowup={(q) => {
              setText(q);
              void ask(q);
            }}
          />
        </div>
      )}
      {left && <p className="mt-3 text-xs text-muted">{left.remaining} of {left.limit} assistant requests left today.</p>}
    </Sheet>
  );
}

const CHECK_MAX_DAYS = 60;
interface CheckResult {
  ok: boolean;
  stage: 'mechanical' | 'ai';
  findings: ReviewFinding[];
  summary: string;
  remaining: number;
}

function CheckSheet({ meta, days, problem, onClose, onGoToDay }: { meta: Meta; days: PlanDay[]; problem: string | null; onClose: () => void; onGoToDay: (n: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);

  const run = async () => {
    if (problem) return toastError(problem);
    setBusy(true);
    try {
      setResult(await call<unknown, CheckResult>('aiAssistant', { kind: 'check', title: meta.title, description: meta.description, days: days.slice(0, CHECK_MAX_DAYS) }));
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const byDay = new Map<number, ReviewFinding[]>();
  for (const f of result?.findings ?? []) byDay.set(f.day, [...(byDay.get(f.day) ?? []), f]);
  const groups = [...byDay.entries()].sort((a, b) => a[0] - b[0]);

  return (
    <Sheet open wide onClose={onClose} title="Check before submitting" footer={<Button block busy={busy} onClick={run}>{result ? 'Check again' : 'Run the check'}</Button>}>
      <p className="text-sm text-muted">This runs the same review the public library uses, without saving or submitting anything, so you can see what it would say. It uses one of your assistant requests for today.</p>
      {days.length > CHECK_MAX_DAYS && <p className="mt-2 text-sm text-muted">Only the first {CHECK_MAX_DAYS} days are checked here. The full plan is reviewed when you submit it.</p>}
      {problem && <p role="alert" className="mt-3 rounded-xl bg-raised px-3 py-2 text-sm text-danger">{problem}</p>}
      {busy && <p role="status" className="mt-4 text-sm text-muted">Reading it through. This can take a minute…</p>}
      {result && !busy && (
        <div className="mt-4 space-y-3">
          <div className="rounded-xl bg-raised p-3">
            <p className={cx('font-semibold', result.ok ? 'text-good' : 'text-ink')}>
              {result.ok ? 'Nothing stood out' : result.stage === 'mechanical' ? 'A few things need fixing first' : 'Some things may be held for a person to look at'}
            </p>
            {result.summary && <p className="mt-1 text-sm text-ink">{result.summary}</p>}
            {result.ok && <p className="mt-1 text-xs text-muted">This is a preview, not a promise: the real review runs again when you submit.</p>}
          </div>
          {groups.map(([day, findings]) => (
            <section key={day} className="rounded-xl border border-line p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-ink">{day > 0 ? `Day ${day}` : 'Title and description'}</h3>
                {day > 0 && day <= days.length && <Button size="sm" variant="ghost" onClick={() => onGoToDay(day)}>Go to day {day}</Button>}
              </div>
              <ul className="mt-1 space-y-2">
                {findings.map((f, i) => (
                  <li key={i} className="text-sm text-ink">
                    {f.severity === 'high' && <span className="mr-1 font-semibold text-danger">Important:</span>}
                    {f.issue}
                    {f.excerpt && <span className="block text-muted">“{f.excerpt}”</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-xs text-muted">{result.remaining} assistant requests left today.</p>
        </div>
      )}
    </Sheet>
  );
}
