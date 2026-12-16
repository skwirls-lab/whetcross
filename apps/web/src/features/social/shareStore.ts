import { create } from 'zustand';

/** Something the user chose to share as a post: a verse note, a milestone, plain encouragement, or a question for a group. */
export interface ShareDraft {
  kind: 'note' | 'milestone' | 'text' | 'discussion';
  text: string;
  ref?: string | null;
  emoji?: string | null;
  milestoneId?: string;
  /** Pre-selects one group and hides the friends option (used by the group composer). */
  groupId?: string;
}

export const useShare = create<{ draft: ShareDraft | null }>(() => ({ draft: null }));
export const openShare = (draft: ShareDraft) => useShare.setState({ draft });
export const closeShare = () => useShare.setState({ draft: null });
