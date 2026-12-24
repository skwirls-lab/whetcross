import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, doc, getDoc, limit, orderBy, query, where } from 'firebase/firestore';
import { LIMITS, SESSION_SOURCES, SESSION_SOURCE_LABEL, SESSION_TYPES, SESSION_TYPE_LABEL, addDays, formatRange, isQualifying, nextChapter, normalizeRanges, parseRangeId, parseReferences, rangeId, wholeChapters, type Session, type SessionSource, type SessionType, type VerseRange } from '@app/shared';
import { Button, Chip, Field, Input, Select, Sheet, Textarea, Toggle, toast, toastError } from '@/components/ui';
import { db, errorMessage } from '@/lib/firebase';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { BookGrid } from '@/features/reader/BookPicker';
import { storedPosition } from '@/features/reader/ReaderPage';
import { AudiencePicker, type AudienceValue } from '@/features/social/AudiencePicker';
import { nameList, useOpenGroups } from '@/features/groups/Accountability';
import { deleteSession, loadNote, saveSession, todayLocal } from './api';
import { closeQuickLog, useQuickLog } from './quickLogStore';
import { stopwatch, useStopwatch } from './stopwatch';

const TYPE_EMOJI: Record<SessionType, string> = { bible: '📖', devotional: '🌅', prayer: '🙏', sermon: '⛪', study: '✏️', other: '✨' };
const QUICK_MINUTES = [5, 10, 15, 20, 30, 45, 60];

interface Form {
  type: SessionType;
  source: SessionSource;
  passages: string[];
  passageText: string;
  minutes: string;
  localDate: string;
  title: string;
  takeaway: string;
  note: string;
  audience: AudienceValue;
  shareDuration: boolean;
  sharePassages: boolean;
  shareTakeaway: boolean;
}

/** The assistant's reflection questions for a passage; the same link the reader's "Questions" button uses. */
export const reflectLink = (passage: string) => `/assistant?mode=questions&ref=${passage}`;

const RECENT_CHIPS = 4;

/**
 * Passages from my latest entries (newest first, no repeats), and where to carry on: the chapter after my most
 * recent logged passage, or else the chapter last open in the reader on this device.
 */
function useSuggestions(uid: string | undefined, open: boolean) {
  const recent = useQuery<Session>(uid && open ? query(collection(db, 'sessions'), where('uid', '==', uid), orderBy('localDate', 'desc'), orderBy('createdAt', 'desc'), limit(12)) : null, `quicklog-recent:${uid}:${open}`);
  return useMemo(() => {
    const seen = new Set<string>();
    const passages: string[] = [];
    for (const s of recent ?? []) {
      for (const p of s.passages ?? []) {
        if (seen.has(p) || !parseRangeId(p)) continue;
        seen.add(p);
        passages.push(p);
      }
    }
    const last = passages[0] ? parseRangeId(passages[0]) : null;
    const after = last ? nextChapter(last.book, last.c2) : null;
    const pos = after ?? (last ? null : storedPosition());
    return { recent: passages, next: pos ? rangeId(wholeChapters(pos.book, pos.chapter)) : null };
  }, [recent]);
}

/** The one place time is logged or edited: manual entry, the stopwatch's result, or a reader sitting. */
export function QuickLogSheet() {
  const { open, draft } = useQuickLog();
  const settings = useSession((s) => s.settings);
  const uid = useSession((s) => s.user?.uid);
  const suggestions = useSuggestions(uid, open);
  const openGroups = useOpenGroups();
  const [picking, setPicking] = useState(false);
  const nav = useNavigate();
  const swIdle = useStopwatch((s) => s.startedAt === null);
  const [f, setF] = useState<Form | null>(null);
  /** Editing only: the stored length, and whether the private note could be read. Null until the entry has loaded. */
  const [stored, setStored] = useState<{ durationSec: number | null; noteKnown: boolean } | null>(null);
  const [refError, setRefError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const today = todayLocal();
  const editing = Boolean(draft.editId);

  useEffect(() => {
    if (!open) return setF(null);
    setRefError(null);
    setPicking(false);
    setConfirmDelete(false);
    setStored(null);
    const base: Form = {
      type: draft.type ?? 'bible',
      source: draft.source ?? (draft.type === 'prayer' ? 'none' : 'physical'),
      passages: draft.passages ?? [],
      passageText: '',
      minutes: draft.durationSec ? String(Math.max(1, Math.round(draft.durationSec / 60))) : '',
      localDate: draft.localDate ?? today,
      title: draft.title ?? '',
      takeaway: draft.takeaway ?? '',
      note: draft.note ?? '',
      audience: { groupIds: draft.groupIds ?? settings.defaultGroupIds, friends: draft.friends ?? settings.defaultShareFriends },
      shareDuration: settings.shareDuration,
      sharePassages: true,
      shareTakeaway: settings.shareTakeaway,
    };
    setMore(Boolean(draft.title || draft.takeaway || draft.editId));
    setF(base);
    if (!draft.editId) return;
    // Editing: load the stored session and its private note.
    let live = true;
    void (async () => {
      const [snap, note] = await Promise.all([getDoc(doc(db, 'sessions', draft.editId!)).catch(() => null), loadNote(draft.editId!)]);
      if (!live) return;
      if (!snap?.exists()) {
        toastError('That entry could not be opened. Try again when you have a connection.');
        return closeQuickLog();
      }
      const s = snap.data() as Session;
      setStored({ durationSec: s.durationSec, noteKnown: note !== null });
      setF({ ...base, type: s.type, source: s.source, passages: s.passages, minutes: s.durationSec ? String(Math.max(1, Math.round(s.durationSec / 60))) : '', localDate: s.localDate, title: s.title, takeaway: s.takeaway, note: note ?? '', audience: { groupIds: s.groupIds, friends: s.friends }, shareDuration: s.share.duration, sharePassages: s.share.passages !== false, shareTakeaway: s.share.takeaway });
    })();
    return () => {
      live = false;
    };
  }, [open, draft]);

  const dates = useMemo(() => Array.from({ length: LIMITS.sessionBackdateDays + 1 }, (_, i) => addDays(today, -i)), [today]);
  if (!open || !f) return null;
  const set = (patch: Partial<Form>) => setF((cur) => (cur ? { ...cur, ...patch } : cur));

  const addPassages = (): string[] | null => {
    const text = f.passageText.trim();
    if (!text) return f.passages;
    const parsed = parseReferences(text);
    if (!parsed) {
      setRefError('That does not look like a Bible reference. Try “John 3” or “Ps 23:1-4; Rom 8”.');
      return null;
    }
    const all = normalizeRanges([...f.passages.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null), ...parsed]).map(rangeId);
    if (all.length > LIMITS.passagesPerSessionMax) {
      setRefError('That is too many passages for one entry.');
      return null;
    }
    setRefError(null);
    set({ passages: all, passageText: '' });
    return all;
  };

  /** Adds passages chosen from the grid or a chip. Returns false when the entry already has as many as it can hold. */
  const addRanges = (ranges: VerseRange[]): boolean => {
    const all = normalizeRanges([...f.passages.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null), ...ranges]).map(rangeId);
    if (all.length > LIMITS.passagesPerSessionMax) {
      setRefError('That is too many passages for one entry.');
      return false;
    }
    setRefError(null);
    set({ passages: all });
    return true;
  };
  const addPassageId = (id: string) => {
    const r = parseRangeId(id);
    if (r) addRanges([r]);
  };
  const covered = (id: string) => f.passages.includes(id);
  const chipLabel = (id: string, short = true) => formatRange(parseRangeId(id)!, { short });
  const continueId = !editing && !draft.auto && suggestions.next && !covered(suggestions.next) ? suggestions.next : null;
  const recentIds = suggestions.recent.filter((p) => !covered(p) && p !== continueId).slice(0, RECENT_CHIPS);

  const settle = (how: 'saved' | 'discarded') => {
    draft.onDone?.(how);
    closeQuickLog();
  };
  /** ✕, a tap outside, Escape: easy to do by accident, so nothing that was timed is thrown away. */
  const dismiss = () => {
    closeQuickLog();
    draft.onLater?.();
  };
  /** Until the stored entry has arrived the form holds only defaults, which must not be saved over it. */
  const loading = editing && !stored;

  const save = async () => {
    const passages = addPassages();
    if (!passages) return;
    const minutes = Number(f.minutes);
    const durationSec = f.minutes.trim() && Number.isFinite(minutes) && minutes > 0 ? Math.min(LIMITS.sessionMaxSeconds, Math.round(minutes * 60)) : null;
    // The exact seconds are kept (a reader sitting's, or the stored entry's) unless the minutes were changed.
    const precise = editing ? stored?.durationSec : draft.durationSec;
    const exact = precise && Math.max(1, Math.round(precise / 60)) === minutes ? precise : durationSec;
    const title = f.title.trim();
    if (!passages.length && !exact && !title) return toastError('Add a passage, how long you spent, or a title.');
    const shared = f.audience.groupIds.length > 0 || f.audience.friends;
    setBusy(true);
    try {
      const input = { type: f.type, source: f.source, passages, durationSec: exact, localDate: f.localDate, title, takeaway: f.takeaway.trim(), groupIds: f.audience.groupIds, friends: f.audience.friends, share: { duration: f.shareDuration, passages: f.sharePassages, takeaway: f.shareTakeaway }, auto: Boolean(draft.auto) };
      await saveSession({ id: draft.editId ?? draft.autoId, input, note: editing && !stored?.noteKnown ? undefined : f.note, startedAt: draft.startedAt, endedAt: draft.endedAt, planRef: draft.planRef, isEdit: editing });
      const counts = isQualifying(input);
      // A new entry with passages comes with an offer of reflection questions on what was just read.
      const first = passages[0];
      toast(editing ? 'Saved.' : shared ? 'Logged and shared.' : counts ? 'Logged. Well done.' : 'Logged.', !editing && first ? { action: { label: 'Reflect on this', run: () => nav(reflectLink(first)) } } : {});
      settle('saved');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await deleteSession(draft.editId!);
      toast('Entry deleted.');
      settle('discarded');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const shared = f.audience.groupIds.length > 0 || f.audience.friends;
  const dateLabel = (d: string) => (d === today ? 'Today' : d === addDays(today, -1) ? 'Yesterday' : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));

  return (
    <Sheet
      open
      onClose={dismiss}
      title={editing ? 'Edit entry' : draft.auto ? 'Log this reading?' : 'Log time'}
      footer={
        <div className="flex gap-2">
          {draft.auto && !editing && (
            <Button variant="secondary" onClick={() => settle('discarded')}>
              Discard
            </Button>
          )}
          <Button block busy={busy} disabled={loading} onClick={save}>
            {editing ? 'Save changes' : 'Save'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="What was it?">
          {SESSION_TYPES.map((t) => (
            <Chip key={t} active={f.type === t} onClick={() => set({ type: t, source: t === 'prayer' && f.source === 'physical' ? 'none' : f.source })}>
              <span aria-hidden>{TYPE_EMOJI[t]}</span> {SESSION_TYPE_LABEL[t]}
            </Chip>
          ))}
        </div>

        {f.type !== 'prayer' && (
          <Field label="What did you read?" hint="Optional. For example: John 3, or Ps 23; Rom 8:28-39" error={refError}>
            {(id) => (
              <div className="space-y-2">
                {f.passages.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {f.passages.map((p) => {
                      const r = parseRangeId(p);
                      return r ? (
                        <span key={p} className="inline-flex items-center gap-1 rounded-full bg-accent-soft py-1 pl-3 pr-1 text-sm font-medium text-accent">
                          {formatRange(r)}
                          <button type="button" aria-label={`Remove ${formatRange(r)}`} onClick={() => set({ passages: f.passages.filter((x) => x !== p) })} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-surface">
                            ×
                          </button>
                        </span>
                      ) : null;
                    })}
                  </div>
                )}
                <div className="flex gap-2">
                  <Input
                    id={id}
                    value={f.passageText}
                    placeholder="Book and chapter"
                    autoComplete="off"
                    onChange={(e) => set({ passageText: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addPassages();
                      }
                    }}
                    onBlur={() => f.passageText.trim() && addPassages()}
                  />
                  <Button variant="secondary" onClick={() => addPassages()} disabled={!f.passageText.trim()}>
                    Add
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Quick picks">
                  {continueId && (
                    <Chip onClick={() => addPassageId(continueId)} aria-label={`Continue where I left off: ${chipLabel(continueId, false)}`}>
                      <span aria-hidden>▶</span> Continue: {chipLabel(continueId)}
                    </Chip>
                  )}
                  {recentIds.map((p) => (
                    <Chip key={p} onClick={() => addPassageId(p)} aria-label={`Add ${chipLabel(p, false)}, read recently`}>
                      {chipLabel(p)}
                    </Chip>
                  ))}
                  <Chip onClick={() => setPicking(!picking)} aria-expanded={picking}>
                    <span aria-hidden>▦</span> {picking ? 'Hide the book list' : 'Pick from a list'}
                  </Chip>
                </div>
                {picking && (
                  <div className="rounded-2xl border border-line bg-raised p-3" role="group" aria-label="Pick a book and chapter">
                    <BookGrid
                      onPick={(b, c) => {
                        if (addRanges([wholeChapters(b, c)])) setPicking(false);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </Field>
        )}

        <Field label="How long?" hint="Optional. Minutes.">
          {(id) => (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input id={id} inputMode="numeric" className="!w-24 shrink-0" value={f.minutes} placeholder="min" onChange={(e) => set({ minutes: e.target.value.replace(/[^\d.]/g, '').slice(0, 4) })} />
                <div className="flex flex-1 gap-1.5 overflow-x-auto pb-1">
                  {QUICK_MINUTES.map((m) => (
                    <Chip key={m} active={f.minutes === String(m)} onClick={() => set({ minutes: String(m) })} aria-label={`${m} minutes`}>
                      {m}
                    </Chip>
                  ))}
                </div>
              </div>
              {!editing && !draft.durationSec && swIdle && (
                <button
                  type="button"
                  className="text-sm font-medium text-accent hover:underline"
                  onClick={() => {
                    stopwatch.start(f.type);
                    closeQuickLog();
                    toast('Stopwatch started. Tap Finish when you are done.');
                  }}
                >
                  ⏱ Or start a stopwatch now
                </button>
              )}
            </div>
          )}
        </Field>

        <Field label="When?">
          {(id) => (
            <Select id={id} value={f.localDate} onChange={(e) => set({ localDate: e.target.value })}>
              {(dates.includes(f.localDate) ? dates : [f.localDate, ...dates]).map((d) => (
                <option key={d} value={d}>
                  {dateLabel(d)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div>
          <p className="mb-2 text-sm font-medium text-ink">Who can see this?</p>
          <AudiencePicker value={f.audience} onChange={(audience) => set({ audience })} />
          {shared && (
            <div className="mt-2 rounded-xl bg-raised px-3">
              <Toggle label="Show how long" checked={f.shareDuration} onChange={(shareDuration) => set({ shareDuration })} />
              {f.type !== 'prayer' && <Toggle label="Show what I read" description="Off shares that you read, without the passage." checked={f.sharePassages} onChange={(sharePassages) => set({ sharePassages })} />}
              <Toggle label="Show my takeaway" checked={f.shareTakeaway} onChange={(shareTakeaway) => set({ shareTakeaway })} />
            </div>
          )}
          <p className="mt-2 text-xs text-muted">{shared ? 'Your private note is never shared.' : 'Private entries still count toward your streak, and toward your groups’ progress as a number only.'}</p>
          {openGroups.length > 0 && (
            <p className="mt-1 text-xs text-muted">
              {nameList(openGroups.map((g) => g.name))} {openGroups.length === 1 ? 'has' : 'have'} open accountability: members there see that you read today, how long, and how many chapters, whatever you choose here. What you read and what you write stay with the people you pick.
            </p>
          )}
        </div>

        {!more ? (
          <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setMore(true)}>
            + Add a title, takeaway, or private note
          </button>
        ) : (
          <div className="space-y-4">
            <Field label="Title" hint="Optional. A sermon title, a book you are studying, and so on.">
              {(id) => <Input id={id} value={f.title} maxLength={LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} />}
            </Field>
            <Field label="Takeaway" hint="Optional. One thing that stood out. Shared only if you choose.">
              {(id) => <Textarea id={id} value={f.takeaway} maxLength={LIMITS.takeawayMax} onChange={(e) => set({ takeaway: e.target.value })} />}
            </Field>
            <Field label="Private note" hint={stored && !stored.noteKnown ? 'Your note could not be loaded just now, so it cannot be changed here. It is safe, and saving this entry leaves it as it is.' : 'Only you can ever see this.'}>
              {(id) => <Textarea id={id} value={f.note} disabled={Boolean(stored && !stored.noteKnown)} maxLength={LIMITS.noteMax} onChange={(e) => set({ note: e.target.value })} />}
            </Field>
            <Field label="How did you read?">
              {(id) => (
                <Select id={id} value={f.source} onChange={(e) => set({ source: e.target.value as SessionSource })}>
                  {SESSION_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {SESSION_SOURCE_LABEL[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        )}

        {editing &&
          (confirmDelete ? (
            <div className="rounded-xl border border-danger/40 p-3">
              <p className="text-sm text-ink">Delete this entry? Your progress will be updated.</p>
              <div className="mt-2 flex gap-2">
                <Button variant="danger" size="sm" busy={busy} onClick={remove}>
                  Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" className="text-sm font-medium text-danger hover:underline" onClick={() => setConfirmDelete(true)}>
              Delete this entry
            </button>
          ))}
      </div>
    </Sheet>
  );
}
