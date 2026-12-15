/** Data helpers for plans and devotionals: built-in plans come from shared code, community plans from Firestore. */
import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { addDays, builtinDays, builtinPlan, diffDays, formatRanges, isBuiltinPlanId, parseRangeId, toLocalDate, type BuiltinPlan, type Enrollment, type LocalDate, type Plan, type PlanDay, type PlanStatus, type VerseRange } from '@app/shared';
import { call, db } from '@/lib/firebase';
import { useDoc, useQuery, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';

/** What a list or header needs to know about a plan, whichever kind it is. */
export interface PlanSummary {
  id: string;
  builtin: boolean;
  title: string;
  description: string;
  emoji: string;
  color: string;
  topics: string[];
  dayCount: number;
  hasContent: boolean;
  authorName: string;
  churchName: string | null;
  usedBy: number;
  featured: boolean;
}

export function summaryOfBuiltin(b: BuiltinPlan, usedBy = 0): PlanSummary {
  return { id: b.id, builtin: true, title: b.title, description: b.description, emoji: b.emoji, color: b.color, topics: b.topics, dayCount: b.dayCount, hasContent: false, authorName: '', churchName: null, usedBy, featured: false };
}

export function summaryOfPlan(p: WithId<Plan>): PlanSummary {
  return { id: p.id, builtin: false, title: p.title, description: p.description, emoji: p.emoji, color: p.color, topics: p.topics ?? [], dayCount: p.dayCount, hasContent: p.hasContent, authorName: p.authorName, churchName: p.churchName, usedBy: p.usedBy ?? 0, featured: p.featured === true };
}

/** How many people have started each built-in plan (a single counter document). */
export function useBuiltinUsage(): Record<string, number> {
  const user = useSession((s) => s.user);
  const d = useDoc<{ usedBy?: Record<string, number> }>(user ? doc(db, 'config', 'builtinPlans') : null);
  return d?.usedBy ?? EMPTY;
}
const EMPTY: Record<string, number> = {};

export interface LoadedPlan {
  summary: PlanSummary;
  /** The Firestore document for a community plan; null for a built-in one. */
  plan: WithId<Plan> | null;
}

/** A plan's metadata. `undefined` while loading, `null` when it does not exist or may not be seen. */
export function usePlan(id: string | undefined): LoadedPlan | null | undefined {
  const builtin = id ? isBuiltinPlanId(id) : false;
  const usage = useBuiltinUsage();
  const planDoc = useDoc<Plan>(id && !builtin ? doc(db, 'plans', id) : null);
  return useMemo(() => {
    if (!id) return null;
    if (builtin) {
      const b = builtinPlan(id);
      return b ? { summary: summaryOfBuiltin(b, usage[id] ?? 0), plan: null } : null;
    }
    if (planDoc === undefined) return undefined;
    return planDoc ? { summary: summaryOfPlan(planDoc), plan: planDoc } : null;
  }, [id, builtin, planDoc, usage]);
}

/** The title, description and look saved with one revision: for the author, what an edit awaiting review says. */
export async function fetchRevisionMeta(planId: string, revision: number): Promise<Partial<Pick<Plan, 'title' | 'description' | 'emoji' | 'color' | 'topics'>>> {
  return ((await getDoc(doc(db, 'plans', planId, 'revisions', String(revision)))).data()?.meta as Partial<Plan> | undefined) ?? {};
}

/** One revision's days, in order. Throws when the reader may not see that revision. */
export async function fetchRevisionDays(planId: string, revision: number): Promise<PlanDay[]> {
  const snap = await getDocs(collection(db, 'plans', planId, 'revisions', String(revision), 'days'));
  return snap.docs.map((d) => d.data() as PlanDay).sort((a, b) => a.n - b.n);
}

/**
 * The days of a plan. For a community plan, `revisions` lists the revisions to try in order (readers: the
 * enrollment's revision, then the plan's live one; authors: the latest). An `undefined` entry means "not known
 * yet", so loading waits. Returns `undefined` while loading and `null` when nothing could be read.
 */
export function usePlanDays(planId: string | undefined, revisions: (number | null | undefined)[]): PlanDay[] | null | undefined {
  const builtin = planId ? isBuiltinPlanId(planId) : false;
  const waiting = revisions.some((r) => r === undefined);
  const wanted = [...new Set(revisions.filter((r): r is number => typeof r === 'number'))];
  const key = `${planId}:${waiting ? '?' : wanted.join(',')}`;
  const [state, setState] = useState<{ key: string; days: PlanDay[] | null } | null>(null);
  useEffect(() => {
    if (!planId || builtin || waiting) return;
    let live = true;
    void (async () => {
      for (const rev of wanted) {
        try {
          const days = await fetchRevisionDays(planId, rev);
          if (days.length) return void (live && setState({ key, days }));
        } catch {
          // Not readable (for example an older revision); try the next one.
        }
      }
      if (live) setState({ key, days: null });
    })();
    return () => {
      live = false;
    };
  }, [key]);
  if (!planId) return null;
  if (builtin) return builtinDays(planId);
  if (waiting) return undefined;
  return state?.key === key ? state.days : undefined;
}

/** The signed-in user's enrollments, newest first. */
export function useMyEnrollments(): WithId<Enrollment>[] | undefined {
  const uid = useSession((s) => s.user?.uid);
  const list = useQuery<Enrollment>(uid ? collection(db, 'users', uid, 'enrollments') : null, `enrollments:${uid ?? ''}`);
  return useMemo(() => list && [...list].sort((a, b) => millis(b.createdAt) - millis(a.createdAt)), [list]);
}

export const millis = (t: unknown): number => (t && typeof (t as { toMillis?: unknown }).toMillis === 'function' ? (t as { toMillis(): number }).toMillis() : 0);

/** Today's calendar date in the user's own time zone. */
export function useToday(): LocalDate {
  const tz = useSession((s) => s.settings.timeZone);
  return toLocalDate(new Date(), tz);
}

type Schedule = Pick<Enrollment, 'startDate' | 'dayCount'>;

/** Which day of the schedule falls on `today`, without clamping: 0 or less before the start, more than dayCount after the end. */
export const scheduledDay = (e: Schedule, today: LocalDate): number => diffDays(e.startDate, today) + 1;

/** Today's day number, kept within the plan. */
export const todayDayNumber = (e: Schedule, today: LocalDate): number => Math.max(1, Math.min(e.dayCount, scheduledDay(e, today)));

/** The first day not yet done, or null when every day is done. */
export function nextUnfinishedDay(e: Pick<Enrollment, 'completedDays' | 'dayCount'>): number | null {
  const done = new Set(e.completedDays);
  for (let n = 1; n <= e.dayCount; n++) if (!done.has(n)) return n;
  return null;
}

/** True when a day scheduled before today is still open. */
export function isBehind(e: Pick<Enrollment, 'completedDays' | 'dayCount' | 'startDate'>, today: LocalDate): boolean {
  const next = nextUnfinishedDay(e);
  return next !== null && next < Math.min(e.dayCount + 1, scheduledDay(e, today));
}

export const dateOfDay = (e: Pick<Enrollment, 'startDate'>, n: number): LocalDate => addDays(e.startDate, n - 1);

/** "Mon, Mar 4" for a YYYY-MM-DD date. */
export function formatLocalDate(d: LocalDate, opts: { year?: boolean } = {}): string {
  const t = new Date(`${d}T12:00:00Z`);
  if (Number.isNaN(t.getTime())) return d;
  return t.toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', ...(opts.year ? { year: 'numeric' } : {}) });
}

/** Range ids as readable references ("John 3:16–18; Psalm 23"). */
export function formatPassages(ids: string[], opts: { short?: boolean } = {}): string {
  return formatRanges(ids.map((p) => parseRangeId(p)).filter((r): r is VerseRange => r !== null), opts);
}

export const dayHasContent = (d: Pick<PlanDay, 'blocks'> | null | undefined): boolean => Boolean(d && d.blocks.length > 0);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const usedByText = (n: number): string => (n > 0 ? `Used by ${plural(n, 'person', 'people')}` : '');

export const STATUS_LABEL: Record<PlanStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  published: 'Published',
  changes_requested: 'Changes requested',
  rejected: 'Not accepted',
  held: 'Held for review',
  unpublished: 'Unpublished',
};

export const SCOPE_LABEL: Record<Plan['scope'], string> = {
  builtin: 'Built in',
  private: 'Only me',
  group: 'A group',
  church: 'My church',
  public: 'Public library',
};

/** Starts (or re-opens) a plan for the signed-in user and returns the enrollment id. */
export async function startPlan(input: { planId: string; startDate?: LocalDate; groupId?: string; runId?: string }): Promise<string> {
  const r = await call<typeof input, { enrollmentId: string }>('startPlan', input);
  return r.enrollmentId;
}

/** The public library: reviewed plans anyone may use. Featured first, then most used. Pass false to skip loading. */
export function usePublicPlans(enabled = true): WithId<Plan>[] | undefined {
  const user = useSession((s) => s.user);
  const on = enabled && Boolean(user);
  const list = useQuery<Plan>(on ? query(collection(db, 'plans'), where('scope', '==', 'public'), where('listed', '==', true)) : null, `plans:public:${on}`);
  return useMemo(() => list && [...list].sort((a, b) => Number(b.featured === true) - Number(a.featured === true) || (b.usedBy ?? 0) - (a.usedBy ?? 0) || a.title.localeCompare(b.title)), [list]);
}

/** Case-insensitive match on title, author, church, and topics. */
export function matchesSearch(p: PlanSummary, needle: string): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  return [p.title, p.authorName, p.churchName ?? '', p.description, ...p.topics].some((t) => t.toLowerCase().includes(n));
}
