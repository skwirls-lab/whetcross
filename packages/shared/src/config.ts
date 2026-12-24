/** Tunable product constants. Everything a future adjustment might touch is here, not scattered in code. */
export const LIMITS = {
  sessionMaxSeconds: 8 * 3600,
  sessionBackdateDays: 30,
  takeawayMax: 500,
  noteMax: 10_000,
  titleMax: 120,
  commentMax: 1000,
  postTextMax: 2000,
  prayerTextMax: 2000,
  bioMax: 300,
  displayNameMax: 40,
  groupMembersMax: 50,
  groupNameMax: 60,
  descriptionMax: 500,
  friendsMax: 500,
  groupsPerUserMax: 20,
  passagesPerSessionMax: 30,
  planDaysMax: 400,
  planBlocksPerDayMax: 40,
  planBlockTextMax: 5000,
  /**
   * The most written text (titles, descriptions and blocks together) one plan revision may hold. A year of daily
   * devotionals at a generous length fits; nothing a person would read does not.
   */
  planTotalCharsMax: 1_000_000,
  /** Chapters one session can add to a group's collective total: the longest book of the Bible, Psalms. */
  groupChaptersPerSessionMax: 150,
  /** Entries counted for one person on one day. Far more than anyone logs; it bounds what a runaway script can cost. */
  sessionsPerDayMax: 100,
  nudgeNoteMax: 200,
  /** How long the server keeps a note sent with an encouragement, so that it can be reported. */
  nudgeNoteDays: 90,
  meetupTitleMax: 80,
  meetupPlaceMax: 120,
  meetupNoteMax: 500,
  /** Meetups still to come that one group may have at a time. */
  meetupsUpcomingMax: 20,
  /** How far ahead a meetup may be planned. */
  meetupMaxDaysAhead: 366,
  /** A reminder goes out this long before a meetup starts. */
  meetupReminderMinutes: 120,
  reportsToUnpublish: 3,
  prayerArchiveDays: 60,
} as const;

export const QUALIFY = {
  /** A session with at least this many seconds makes the day active. */
  minSeconds: 120,
} as const;

export const STREAK = {
  /** Grace days a new streak begins with, so that the first missed day does not end it. */
  graceStart: 1,
  graceEarnEvery: 7,
  graceBankMax: 2,
  backfillDays: 2,
} as const;

export const TRACKER = {
  idleMs: 2 * 60 * 1000,
  chapterMinActiveMs: 20 * 1000,
  chapterMinScroll: 0.6,
  sittingGapMs: 5 * 60 * 1000,
  defaultMinLogSeconds: 60,
} as const;

export const XP = {
  dayBase: 100,
  fullHouseBonus: 50,
  weekBase: 200,
  weekSteadyDays: 4,
  planCompleted: 300,
  prayerDay: 10,
  newMemberFirstSession: 25,
  levelBase: 300,
  levelStep: 100,
  minMembers: 2,
  /** Sessions dated more than this many days back earn no group XP. */
  backdateDays: 2,
} as const;

export const AI = {
  /** One allowance for every account: assistant requests per UTC day. */
  dailyLimit: 100,
  maxInputChars: 4000,
  maxQuotedWords: 6,
  maxThreadMessages: 20,
  /** The author's pre-submit check costs one request per this many characters sent to the reviewer. */
  checkCharsPerRequest: 40_000,
} as const;

export const REACTIONS = ['pray', 'heart', 'fire', 'amen'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACTION_EMOJI: Record<Reaction, string> = { pray: '🙏', heart: '❤️', fire: '🔥', amen: '🙌' };

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export const SESSION_TYPES = ['bible', 'devotional', 'prayer', 'sermon', 'study', 'other'] as const;
export type SessionType = (typeof SESSION_TYPES)[number];
export const SESSION_SOURCES = ['in_app', 'physical', 'other_app', 'audio', 'none'] as const;
export type SessionSource = (typeof SESSION_SOURCES)[number];

export const SESSION_TYPE_LABEL: Record<SessionType, string> = {
  bible: 'Bible reading',
  devotional: 'Devotional',
  prayer: 'Prayer',
  sermon: 'Sermon',
  study: 'Study',
  other: 'Other',
};
export const SESSION_SOURCE_LABEL: Record<SessionSource, string> = {
  in_app: 'In this app',
  physical: 'Physical Bible or book',
  other_app: 'Another app',
  audio: 'Audio',
  none: 'Not applicable',
};
