import { create } from 'zustand';
import { areaOf, screenOf, type Area, type FeedbackKind } from '@app/shared';

interface FeedbackState {
  open: boolean;
  /** Where the person was before they came to say something. The pages that hold the button do not count. */
  last: { area: Area; screen: string };
  /** What has been written so far. Closing the sheet keeps it. */
  draft: { kind: FeedbackKind; area: Area | null; text: string; mayReply: boolean };
}
export const EMPTY: FeedbackState['draft'] = { kind: 'problem', area: null, text: '', mayReply: false };
export const useFeedback = create<FeedbackState>(() => ({ open: false, last: { area: 'other', screen: '/' }, draft: EMPTY }));

const HOLDS_THE_BUTTON = /^\/(me|settings|admin)$/;
export function noteScreen(pathname: string, search: string) {
  if (!HOLDS_THE_BUTTON.test(pathname)) useFeedback.setState({ last: { area: areaOf(pathname), screen: screenOf(pathname, search) } });
}
export const openFeedback = () => useFeedback.setState({ open: true });
export const closeFeedback = () => useFeedback.setState({ open: false });
