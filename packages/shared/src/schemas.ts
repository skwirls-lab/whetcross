/** Input validation shared by the web app and Functions. */
import { z } from 'zod';
import { HIGHLIGHT_COLORS, LIMITS, QUALIFY, REACTIONS, SESSION_SOURCES, SESSION_TYPES } from './config';
import { isLocalDate, isValidTimeZone } from './dates';
import { chaptersOfAll, parseRangeId } from './refs';
import type { PlanBlock, Session } from './types';

export const rangeIdSchema = z.string().max(40).refine((s) => parseRangeId(s) !== null, 'Not a valid Scripture reference');
export const localDateSchema = z.string().refine(isLocalDate, 'Not a valid date');
export const timeZoneSchema = z.string().max(64).refine(isValidTimeZone, 'Unknown time zone');
export const usernameSchema = z
  .string()
  .min(3)
  .max(20)
  .regex(/^[a-zA-Z0-9_]+$/, 'Use letters, numbers, and underscores only');
export const displayNameSchema = z.string().trim().min(1).max(LIMITS.displayNameMax);
export const idSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const sessionInputSchema = z
  .object({
    type: z.enum(SESSION_TYPES),
    source: z.enum(SESSION_SOURCES),
    passages: z.array(rangeIdSchema).max(LIMITS.passagesPerSessionMax),
    durationSec: z.number().int().min(0).max(LIMITS.sessionMaxSeconds).nullable(),
    localDate: localDateSchema,
    title: z.string().trim().max(LIMITS.titleMax),
    takeaway: z.string().trim().max(LIMITS.takeawayMax),
    groupIds: z.array(idSchema).max(LIMITS.groupsPerUserMax),
    friends: z.boolean(),
    share: z.object({ duration: z.boolean(), passages: z.boolean(), takeaway: z.boolean() }),
    auto: z.boolean(),
  })
  .refine((s) => s.passages.length > 0 || (s.durationSec ?? 0) > 0 || s.title.length > 0, {
    message: 'Add a passage, a duration, or a title',
  });
export type SessionInput = z.infer<typeof sessionInputSchema>;

/** Chapter ids a list of range ids touches. Invalid ids are ignored. */
export function chaptersForPassages(passages: string[]): string[] {
  return chaptersOfAll(passages.map((p) => parseRangeId(p)).filter((r) => r !== null));
}

/** Whether a session makes its day "active" for streaks and group participation (§10.1). */
export function isQualifying(s: Pick<Session, 'type' | 'durationSec' | 'passages' | 'title'>): boolean {
  if ((s.durationSec ?? 0) >= QUALIFY.minSeconds) return true;
  if (chaptersForPassages(s.passages).length >= 1) return true;
  if ((s.type === 'prayer' || s.type === 'devotional') && (s.title.trim().length > 0 || s.passages.length > 0)) return true;
  return false;
}

export const audienceSchema = z.object({
  groupIds: z.array(idSchema).max(LIMITS.groupsPerUserMax),
  churchIds: z.array(idSchema).max(5),
  friends: z.boolean(),
});

export const reactionSchema = z.enum(REACTIONS);
export const highlightColorSchema = z.enum(HIGHLIGHT_COLORS);
export const commentTextSchema = z.string().trim().min(1).max(LIMITS.commentMax);

const blockText = z.string().trim().min(1).max(LIMITS.planBlockTextMax);
export const planBlockSchema: z.ZodType<PlanBlock> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('paragraph'), text: blockText }),
  z.object({ type: z.literal('scripture'), ref: rangeIdSchema }),
  z.object({ type: z.literal('question'), text: blockText }),
  z.object({ type: z.literal('prayer'), text: blockText }),
  z.object({ type: z.literal('quote'), text: blockText, source: z.string().trim().max(200) }),
]);

export const planDaySchema = z.object({
  n: z.number().int().min(1).max(LIMITS.planDaysMax),
  title: z.string().trim().max(LIMITS.titleMax),
  passages: z.array(rangeIdSchema).max(LIMITS.passagesPerSessionMax),
  blocks: z.array(planBlockSchema).max(LIMITS.planBlocksPerDayMax),
});

export const planMetaSchema = z.object({
  title: z.string().trim().min(3).max(LIMITS.titleMax),
  description: z.string().trim().max(LIMITS.descriptionMax),
  emoji: z.string().max(8),
  color: z.string().max(20),
  topics: z.array(z.string().trim().min(1).max(30)).max(8),
});

export const EMOJI_CHOICES = ['📖', '🙏', '✝️', '🕊️', '🔥', '🌿', '⛰️', '🌅', '🍞', '💧', '🛡️', '⚓', '🌾', '🕯️', '🫶', '🏠', '🎓', '👣', '⚔️', '🪨'] as const;
export const COLOR_CHOICES = ['amber', 'rose', 'emerald', 'sky', 'violet', 'stone', 'teal', 'orange'] as const;
