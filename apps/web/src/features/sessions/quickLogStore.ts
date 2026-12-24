import { create } from 'zustand';
import type { PlanRef, SessionType } from '@app/shared';

/** What the quick-log sheet should start with. */
export interface LogDraft {
  /** When set, the sheet edits this session instead of creating one. */
  editId?: string;
  /** Id to create the session under, so one reader sitting can never be logged twice. */
  autoId?: string;
  type?: SessionType;
  source?: 'in_app' | 'physical' | 'other_app' | 'audio' | 'none';
  passages?: string[];
  durationSec?: number | null;
  startedAt?: number | null;
  endedAt?: number | null;
  localDate?: string;
  title?: string;
  takeaway?: string;
  note?: string;
  auto?: boolean;
  planRef?: PlanRef | null;
  groupIds?: string[];
  friends?: boolean;
  /** Called once the entry is settled: saved, or thrown away with the Discard button. */
  onDone?: (how: 'saved' | 'discarded') => void;
  /** Called when the sheet is closed any other way (✕, a tap outside, Escape). Whatever was timed must be kept. */
  onLater?: () => void;
}

export const useQuickLog = create<{ open: boolean; draft: LogDraft }>(() => ({ open: false, draft: {} }));

export function openQuickLog(draft: LogDraft = {}) {
  useQuickLog.setState({ open: true, draft });
}
export function closeQuickLog() {
  useQuickLog.setState({ open: false, draft: {} });
}
