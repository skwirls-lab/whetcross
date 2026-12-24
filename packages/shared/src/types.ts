/**
 * Firestore document shapes. Timestamps are typed loosely (`Ts`) because the web and admin SDKs use different
 * Timestamp classes; both have toMillis().
 */
import type { HighlightColor, Reaction, SessionSource, SessionType } from './config';
import type { LocalDate } from './dates';

export interface Ts {
  toMillis(): number;
  toDate(): Date;
}

export type AutoLog = 'ask' | 'always' | 'never';

// ----- users -----

/** users/{uid} — the part of a profile other signed-in users may read. */
export interface UserProfile {
  displayName: string;
  username: string;
  usernameLower: string;
  photoURL: string | null;
  bio: string;
  discoverable: boolean;
  /** Mirrors of two privacy choices so rules and profile screens need no extra read. */
  showStatsToFriends: boolean;
  createdAt: Ts;
  /** Set by Functions when onboarding finished; gates everything social. */
  onboarded: boolean;
}

export interface NotificationPrefs {
  dailyReminder: boolean;
  /** Minutes after local midnight, in 15-minute steps. */
  reminderMinutes: number;
  verseOfDay: boolean;
  planReminder: boolean;
  reactions: boolean;
  groupPosts: boolean;
  groupDigest: boolean;
  prayer: boolean;
  nudges: boolean;
  friends: boolean;
  groupProgress: boolean;
  /** Questions asked in my groups, and meetups: new ones, changes, and the reminder before one starts. */
  groupTalk: boolean;
  /** In groups with open accountability: when a partner reads, and one look in the evening at who has and has not. */
  partners: boolean;
  quietStart: number | null;
  quietEnd: number | null;
}

/** users/{uid}/private/settings */
export interface UserSettings {
  timeZone: string;
  translation: string;
  autoLog: AutoLog;
  minAutoLogSeconds: number;
  defaultGroupIds: string[];
  defaultShareFriends: boolean;
  shareDuration: boolean;
  shareTakeaway: boolean;
  countPrivateForGroups: boolean;
  aiUseHistory: boolean;
  notifications: NotificationPrefs;
  reader: { fontSize: number; font: 'serif' | 'sans'; lineHeight: number; theme: 'system' | 'light' | 'dark' | 'sepia'; verseNumbers: boolean; versePerLine: boolean };
  ageConfirmedAt: Ts | null;
  termsAcceptedAt: Ts | null;
}

/** users/{uid}/private/standing — written by administrators through Functions; never client-readable. Absent means in good standing. */
export interface AccountStanding {
  suspendedFromPublishing?: boolean;
  suspended?: boolean;
}

/** users/{uid}/private/stats — Functions only. Totals are sums over the day documents. */
export interface UserStats {
  currentStreak: number;
  longestStreak: number;
  totalActiveDays: number;
  graceBanked: number;
  graceDays: LocalDate[];
  lastActive: LocalDate | null;
  /** Every active day, sorted. The app recomputes the streak from this with today's date. */
  activeDays: LocalDate[];
  /**
   * Active days that were only logged more than STREAK.backfillDays after the fact. They count as active days but
   * do not hold or repair a streak. Always a subset of activeDays; pass it to computeStreak with them.
   */
  lateDays?: LocalDate[];
  totalSeconds: number;
  totalSessions: number;
  /** Chapter readings, counting re-reads. */
  totalChapters: number;
  secondsByType: Partial<Record<SessionType, number>>;
  /** Seconds by hour of day (0-23) in the user's time zone. */
  secondsByHour: number[];
  updatedAt?: Ts;
}

/** users/{uid}/days/{date} — Functions only. One calendar day's totals; drives the heat map. */
export interface UserDay {
  date: LocalDate;
  seconds: number;
  sessions: number;
  qualifying: boolean;
  /** Present (true) only when every qualifying session for the day was logged too late to count for the streak. */
  late?: boolean;
  /** Chapter id -> times read that day. */
  chapters: Record<string, number>;
  byType: Partial<Record<SessionType, number>>;
  byHour: Record<string, number>;
}

/** users/{uid}/private/coverage — Functions only. */
export interface UserCoverage {
  /** Chapter id -> times read. */
  chapters: Record<string, number>;
  /** Chapter id -> most recent local date read. */
  lastRead: Record<string, LocalDate>;
  /** Book id -> date first completed. */
  booksCompleted: Record<string, LocalDate>;
  /** One date per time through the whole Bible. */
  bibleCompletions: LocalDate[];
  updatedAt?: Ts;
}

/** users/{uid}/private/memberIndex — Functions only. */
export interface MemberIndex {
  groupIds: string[];
  churchIds: string[];
  friendCount: number;
  /** Groups the user has asked to join and not yet heard back from. */
  requestedGroupIds?: string[];
}

export interface Device {
  token: string;
  platform: string;
  updatedAt: Ts;
}

export interface Milestone {
  key: string;
  title: string;
  detail: string;
  emoji: string;
  earnedAt: Ts;
  shared: boolean;
  seen: boolean;
}

export type AnnotationType = 'highlight' | 'bookmark' | 'note';
/** users/{uid}/annotations/{id} */
export interface Annotation {
  type: AnnotationType;
  /** Range id; translation-independent. */
  ref: string;
  /** Sort key: ordinal of the first verse. */
  ord: number;
  color: HighlightColor | null;
  text: string;
  createdAt: Ts;
  updatedAt: Ts;
}

// ----- sessions and posts -----

export interface PlanRef {
  planId: string;
  enrollmentId: string;
  day: number;
}

/** sessions/{id} — owner only. */
export interface Session {
  uid: string;
  type: SessionType;
  source: SessionSource;
  /** Range ids. */
  passages: string[];
  /** Chapter ids touched; set by the client and corrected by Functions. */
  chapters: string[];
  durationSec: number | null;
  startedAt: Ts | null;
  endedAt: Ts | null;
  localDate: LocalDate;
  title: string;
  takeaway: string;
  groupIds: string[];
  friends: boolean;
  share: { duration: boolean; passages: boolean; takeaway: boolean };
  auto: boolean;
  planRef: PlanRef | null;
  createdAt: Ts;
  updatedAt: Ts;
}

/** `discussion` is a question for a group, with an optional passage (`ref`) shown beside it. */
export type PostKind = 'session' | 'text' | 'note' | 'milestone' | 'prayer_answered' | 'plan_complete' | 'group_event' | 'discussion';

export interface Audience {
  groupIds: string[];
  churchIds: string[];
  friends: boolean;
}

/** posts/{id} */
export interface Post extends Audience {
  authorUid: string;
  authorName: string;
  authorPhoto: string | null;
  kind: PostKind;
  text: string;
  /** Session projection: only the fields the author chose to share. */
  session?: { type: SessionType; source: SessionSource; passages: string[]; durationSec: number | null; title: string; localDate: LocalDate } | null;
  /** Shared verse note. */
  ref?: string | null;
  /** Group event or milestone decoration. */
  emoji?: string | null;
  /** For the feed's notice about a meetup: which one, so the two go together. */
  meetupId?: string;
  /** A badge, a level, or the weekly bonus: pleasant, but several in a row are shown as one line. */
  milestone?: true;
  pinnedIn?: string[];
  reactionCounts: Partial<Record<Reaction, number>>;
  commentCount: number;
  createdAt: Ts;
  updatedAt: Ts;
}

export interface Comment {
  authorUid: string;
  authorName: string;
  authorPhoto: string | null;
  text: string;
  createdAt: Ts;
  editedAt: Ts | null;
}

export interface ReactionDoc {
  type: Reaction;
  createdAt: Ts;
}

/** users/{uid}/feed/{postId} and groups/{gid}/feed/{postId} */
export interface FeedEntry {
  postId: string;
  authorUid: string;
  createdAt: Ts;
  pinned?: boolean;
  /** The post's kind, so a group can list only its discussions. Absent on entries written before discussions existed. */
  kind?: PostKind;
}

// ----- friends -----

export interface FriendRequest {
  from: string;
  to: string;
  fromName: string;
  fromUsername: string;
  fromPhoto: string | null;
  createdAt: Ts;
}

export interface Friendship {
  uids: [string, string];
  createdAt: Ts;
}

// ----- groups and churches -----

export type GroupRole = 'owner' | 'leader' | 'member';

export interface Group {
  name: string;
  description: string;
  emoji: string;
  color: string;
  timeZone: string;
  churchId: string | null;
  churchPending: string | null;
  listedInChurch: boolean;
  approveJoins: boolean;
  /** Whether an invite link exists. The code itself is in groups/{gid}/private/invite, readable by leaders only. */
  inviteEnabled: boolean;
  ownerUid: string;
  memberCount: number;
  xp: number;
  level: number;
  totals: { chapters: number; seconds: number; sessions: number; prayers: number; plansCompleted: number; fullHouseDays: number; streak: number; bestStreak: number; lastActiveDate: LocalDate | null };
  /**
   * Open accountability: members see each other's daily reading (whether, minutes, chapters). Only the owner
   * switches it, through Functions. Absent on groups made before it existed, which means off.
   */
  openAccountability?: boolean;
  /** The group-local date it was switched on. Nothing dated earlier is ever shown. Null or absent while off. */
  openAccountabilitySince?: LocalDate | null;
  createdAt: Ts;
}

export type MeetupKind = 'in_person' | 'in_app';
export type RsvpStatus = 'going' | 'no';

/** groups/{gid}/meetups/{id}: a gathering the group is planning. Written by Functions only. */
export interface Meetup {
  title: string;
  kind: MeetupKind;
  /** Where to meet. Empty for a time together in the app. */
  place: string;
  note: string;
  startsAt: Ts;
  createdBy: string;
  createdByName: string;
  goingCount: number;
  noCount: number;
  /** When the reminder is due; null once it has been sent or when the meetup was planned too late for one. */
  remindAt: Ts | null;
  createdAt: Ts;
  updatedAt: Ts;
}

/** groups/{gid}/meetups/{id}/rsvps/{uid} */
export interface MeetupRsvp {
  status: RsvpStatus;
  displayName: string;
  photoURL: string | null;
  updatedAt: Ts;
}

/**
 * groups/{gid}/memberDays/{uid}_{date}: one member's reading on one day, kept only while the group has open
 * accountability on and only from the day it was switched on. Never notes, titles, or passages.
 */
export interface GroupMemberDay {
  uid: string;
  date: LocalDate;
  /** Whether anything logged that day counts as time in the Word or prayer (the same test as an active day). */
  read: boolean;
  minutes: number;
  chapters: number;
  sessions: number;
  updatedAt: Ts;
}

export interface GroupMember {
  role: GroupRole;
  displayName: string;
  username: string;
  photoURL: string | null;
  joinedAt: Ts;
}

/** groups/{gid}/days/{date} — collective numbers only. */
export interface GroupDay {
  date: LocalDate;
  activeCount: number;
  memberCount: number;
  xp: number;
  prayerXp: number;
}

export interface GroupBadge {
  key: string;
  title: string;
  detail: string;
  emoji: string;
  earnedAt: Ts;
}

export type ChurchRole = 'admin' | 'member';

export interface Church {
  name: string;
  city: string;
  description: string;
  emoji: string;
  color: string;
  statementOfFaith: string;
  verified: boolean;
  autoJoinFromGroups: boolean;
  /** Whether an invite link exists. The code itself is in churches/{cid}/private/invite, readable by admins only. */
  inviteEnabled: boolean;
  memberCount: number;
  groupCount: number;
  totalXp: number;
  activeThisWeek: number;
  /** Null once the creator's account has been deleted. */
  createdBy: string | null;
  createdAt: Ts;
}

export interface ChurchMember {
  role: ChurchRole;
  displayName: string;
  username: string;
  photoURL: string | null;
  joinedAt: Ts;
}

// ----- prayer -----

export interface PrayerRequest extends Audience {
  /** Null when posted anonymously; the real author is kept in prayerRequests/{id}/private/author. */
  authorUid: string | null;
  authorName: string;
  authorPhoto: string | null;
  /** When true, members see "Someone in this group"; leaders and admins can still see the author. */
  anonymous: boolean;
  text: string;
  status: 'active' | 'answered' | 'archived';
  answeredNote: string;
  prayedCount: number;
  commentCount: number;
  lastActivityAt: Ts;
  /** Set when the author has been asked whether to keep a quiet request open. */
  archiveWarnedAt?: Ts;
  createdAt: Ts;
}

export interface PrayerListItem {
  text: string;
  requestId: string | null;
  remind: 'none' | 'daily' | 'weekly';
  done: boolean;
  createdAt: Ts;
}

// ----- plans -----

export type PlanScope = 'builtin' | 'private' | 'group' | 'church' | 'public';
export type PlanStatus = 'draft' | 'published' | 'in_review' | 'held' | 'rejected' | 'changes_requested' | 'unpublished';

export type PlanBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'scripture'; ref: string }
  | { type: 'question'; text: string }
  | { type: 'prayer'; text: string }
  | { type: 'quote'; text: string; source: string };

export interface PlanDay {
  n: number;
  title: string;
  passages: string[];
  blocks: PlanBlock[];
}

export interface Plan {
  title: string;
  description: string;
  emoji: string;
  color: string;
  topics: string[];
  authorUid: string | null;
  authorName: string;
  churchId: string | null;
  churchName: string | null;
  groupId: string | null;
  scope: PlanScope;
  status: PlanStatus;
  dayCount: number;
  hasContent: boolean;
  /** Revision currently shown to readers, and the newest one (which may be in review). */
  liveRevision: number | null;
  latestRevision: number;
  /** True while a reviewed revision is visible in the public library. */
  listed: boolean;
  featured: boolean;
  usedBy: number;
  reportCount: number;
  rejectionReason: string;
  createdAt: Ts;
  updatedAt: Ts;
}

export interface Enrollment {
  planId: string;
  planTitle: string;
  planEmoji: string;
  revision: number | null;
  dayCount: number;
  startDate: LocalDate;
  groupId: string | null;
  runId: string | null;
  completedDays: number[];
  finishedAt: Ts | null;
  createdAt: Ts;
}

export interface PlanRun {
  planId: string;
  planTitle: string;
  planEmoji: string;
  revision: number | null;
  dayCount: number;
  startDate: LocalDate;
  /** Null once that leader's account has been deleted. */
  startedBy: string | null;
  /** Day number -> how many members finished it. Counts only. */
  completedCounts: Record<string, number>;
  finishedCount: number;
  joinedCount?: number;
  status: 'active' | 'finished';
  createdAt: Ts;
}

export interface ReviewFinding {
  day: number;
  excerpt: string;
  issue: string;
  severity: 'low' | 'high';
}

export interface ReviewReport {
  revision: number;
  stage: 'mechanical' | 'ai' | 'error';
  verdict: 'pass' | 'flag' | 'error';
  categories: string[];
  findings: ReviewFinding[];
  summary: string;
  model: string | null;
  createdAt: Ts;
}

// ----- moderation -----

/** `encouragement` is the note one member sent another; only the person who received it can report it. */
export type ReportTargetType = 'post' | 'comment' | 'prayer' | 'plan' | 'profile' | 'group' | 'church' | 'announcement' | 'meetup' | 'encouragement';

export interface Report {
  reporter: string;
  targetType: ReportTargetType;
  /** Firestore path of the reported document. */
  targetPath: string;
  targetOwner: string | null;
  groupId: string | null;
  churchId: string | null;
  reason: string;
  /** What it said when it was reported, so changing or deleting it afterwards does not hide it from whoever decides. */
  snapshot?: { text: string; author: string };
  status: 'open' | 'resolved';
  createdAt: Ts;
}

export interface AdminQueueItem {
  kind: 'review' | 'report' | 'alert' | 'unpublished';
  title: string;
  detail: string;
  path: string | null;
  planId: string | null;
  status: 'open' | 'done';
  createdAt: Ts;
}

export interface AppNotification {
  type: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: Ts;
  /** For an encouragement: the server's record of it, which is what a report points at. */
  ref?: string;
}

// ----- config -----

export interface AiConfig {
  enabled: boolean;
  monthlyBudgetUsd: number;
  spentUsd: number;
  month: string;
  /** The UTC day `spentTodayUsd` is for. */
  day?: string;
  spentTodayUsd?: number;
}

export interface RemoteTranslationConfig {
  id: string;
  name: string;
  copyright: string;
  apiBibleId: string;
  offlineAllowed: boolean;
}
