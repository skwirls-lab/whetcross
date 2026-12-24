import { TRACKER } from './config';
import type { NotificationPrefs, UserSettings } from './types';

/**
 * What someone reads in until they choose: modern English, public domain, built in, and readable offline. It also stands
 * in for a licensed translation that cannot be loaded.
 */
export const DEFAULT_TRANSLATION = 'BSB';

export const DEFAULT_NOTIFICATIONS: NotificationPrefs = {
  // On by default (§14.1). Nothing is sent until a device has turned push on.
  dailyReminder: true,
  reminderMinutes: 7 * 60,
  verseOfDay: false,
  planReminder: true,
  reactions: true,
  groupPosts: false,
  groupDigest: false,
  prayer: true,
  nudges: true,
  friends: true,
  groupProgress: true,
  groupTalk: true,
  partners: true,
  quietStart: null,
  quietEnd: null,
};

export const DEFAULT_READER: UserSettings['reader'] = { fontSize: 19, font: 'serif', lineHeight: 1.7, theme: 'system', verseNumbers: true, versePerLine: false };

export function defaultSettings(timeZone = 'UTC'): UserSettings {
  return {
    timeZone,
    translation: DEFAULT_TRANSLATION,
    autoLog: 'ask',
    minAutoLogSeconds: TRACKER.defaultMinLogSeconds,
    defaultGroupIds: [],
    defaultShareFriends: false,
    shareDuration: true,
    shareTakeaway: true,
    countPrivateForGroups: true,
    aiUseHistory: false,
    notifications: { ...DEFAULT_NOTIFICATIONS },
    reader: { ...DEFAULT_READER },
    ageConfirmedAt: null,
    termsAcceptedAt: null,
  };
}

/** Fills in anything missing from a stored settings document. */
export function withSettingsDefaults(s: Partial<UserSettings> | null | undefined, timeZone = 'UTC'): UserSettings {
  const d = defaultSettings(timeZone);
  return { ...d, ...s, notifications: { ...d.notifications, ...s?.notifications }, reader: { ...d.reader, ...s?.reader } };
}
