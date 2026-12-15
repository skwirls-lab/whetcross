import type { Group } from './types';

export interface BadgeDef {
  key: string;
  title: string;
  detail: string;
  emoji: string;
}

type Totals = Group['totals'];
type Rule = BadgeDef & { earned: (t: Totals, g: { level: number; ntChapters: number }) => boolean };

/** Group badges. All are collective; none says anything about an individual member. */
const RULES: Rule[] = [
  { key: 'first-steps', title: 'First Steps', detail: 'The group logged its first time in the Word.', emoji: '👣', earned: (t) => t.sessions >= 1 },
  { key: 'full-house', title: 'Full House', detail: 'Everyone in the group was active on the same day.', emoji: '🏠', earned: (t) => t.fullHouseDays >= 1 },
  { key: 'full-house-7', title: 'Full House Week', detail: 'Seven days with everyone active.', emoji: '🏡', earned: (t) => t.fullHouseDays >= 7 },
  { key: 'full-house-30', title: 'All In', detail: 'Thirty days with everyone active.', emoji: '🏰', earned: (t) => t.fullHouseDays >= 30 },
  { key: 'streak-7', title: 'A Week Together', detail: 'Someone in the group was in the Word every day for a week.', emoji: '🔥', earned: (t) => t.bestStreak >= 7 },
  { key: 'streak-30', title: 'A Month Together', detail: 'Thirty days without a gap.', emoji: '🌄', earned: (t) => t.bestStreak >= 30 },
  { key: 'streak-100', title: 'Hundred Days', detail: 'One hundred days without a gap.', emoji: '🏔️', earned: (t) => t.bestStreak >= 100 },
  { key: 'streak-365', title: 'A Year Together', detail: 'A full year without a gap.', emoji: '🌳', earned: (t) => t.bestStreak >= 365 },
  { key: 'chapters-100', title: '100 Chapters', detail: 'One hundred chapters read together.', emoji: '📖', earned: (t) => t.chapters >= 100 },
  { key: 'chapters-500', title: '500 Chapters', detail: 'Five hundred chapters read together.', emoji: '📚', earned: (t) => t.chapters >= 500 },
  { key: 'chapters-1189', title: 'A Bible\'s Worth', detail: 'As many chapters as the whole Bible has: 1,189.', emoji: '📜', earned: (t) => t.chapters >= 1189 },
  { key: 'chapters-5000', title: '5,000 Chapters', detail: 'Five thousand chapters read together.', emoji: '🗻', earned: (t) => t.chapters >= 5000 },
  { key: 'new-testament', title: 'New Testament Together', detail: 'Between you, every chapter of the New Testament has been read.', emoji: '✝️', earned: (_, g) => g.ntChapters >= 260 },
  { key: 'hours-10', title: 'Ten Hours', detail: 'Ten hours together in the Word and prayer.', emoji: '⏳', earned: (t) => t.seconds >= 10 * 3600 },
  { key: 'hours-100', title: 'Hundred Hours', detail: 'One hundred hours together.', emoji: '⌛', earned: (t) => t.seconds >= 100 * 3600 },
  { key: 'hours-1000', title: 'Thousand Hours', detail: 'One thousand hours together.', emoji: '🕰️', earned: (t) => t.seconds >= 1000 * 3600 },
  { key: 'prayers-10', title: 'Praying Friends', detail: 'Ten prayers prayed for one another.', emoji: '🙏', earned: (t) => t.prayers >= 10 },
  { key: 'prayers-100', title: 'House of Prayer', detail: 'One hundred prayers prayed for one another.', emoji: '🕊️', earned: (t) => t.prayers >= 100 },
  { key: 'plan-1', title: 'Finished Together', detail: 'The group completed its first plan together.', emoji: '🎓', earned: (t) => t.plansCompleted >= 1 },
  { key: 'plan-5', title: 'Faithful Students', detail: 'Five plans completed together.', emoji: '🧭', earned: (t) => t.plansCompleted >= 5 },
  { key: 'level-5', title: 'Level 5', detail: 'The group reached level 5.', emoji: '⭐', earned: (_, g) => g.level >= 5 },
  { key: 'level-10', title: 'Level 10', detail: 'The group reached level 10.', emoji: '🌟', earned: (_, g) => g.level >= 10 },
  { key: 'level-25', title: 'Level 25', detail: 'The group reached level 25.', emoji: '💫', earned: (_, g) => g.level >= 25 },
];

export const GROUP_BADGES: readonly BadgeDef[] = RULES.map(({ key, title, detail, emoji }) => ({ key, title, detail, emoji }));

export function groupBadgesFor(totals: Totals, level: number, ntChapters = 0): BadgeDef[] {
  return RULES.filter((r) => r.earned(totals, { level, ntChapters })).map(({ key, title, detail, emoji }) => ({ key, title, detail, emoji }));
}

export const emptyGroupTotals = (): Totals => ({ chapters: 0, seconds: 0, sessions: 0, prayers: 0, plansCompleted: 0, fullHouseDays: 0, streak: 0, bestStreak: 0, lastActiveDate: null });
