# Firestore indexes

`firestore.indexes.json` is deployed with `firebase deploy --only firestore:indexes`. The emulator does not enforce
indexes, so a missing one only shows up in production as `FAILED_PRECONDITION: The query requires an index`. This page
maps every index to the query that needs it, and lists the queries that need none, so the file can be checked against
the code. When you add or change a query, update both.

How the decisions were made:

- Single-field indexes (ascending, descending, array-contains) exist automatically at collection scope. A query on one
  field, with or without an `orderBy` on that same field, needs nothing.
- Equality-only queries on several fields are served by merging the single-field indexes. No composite is needed.
- Equality (or `array-contains`) combined with a range filter or an `orderBy` on a different field needs a composite.
- A `collectionGroup` query needs an index with `COLLECTION_GROUP` scope even for one field. That is a field override,
  and an override replaces the automatic indexes for that field, so each override below restates the three
  collection-scope defaults and adds the collection-group one.

## Composite indexes (8)

| # | Collection | Fields | Query | Why |
|---|---|---|---|---|
| 1 | `sessions` | `uid` ASC, `localDate` DESC, `createdAt` DESC | `apps/web/src/features/sessions/HistoryPage.tsx:17` | Equality on `uid`, ordered by two other fields. |
| 2 | `posts` | `authorUid` ASC, `friends` ASC, `createdAt` DESC | `functions/src/social.ts:27` | Two equalities, ordered by `createdAt`. |
| 3 | `prayers` (under `groups/{id}` and `churches/{id}`) | `status` ASC, `createdAt` DESC | `functions/src/prayer.ts:183` | Equality on `status`, ordered by `createdAt`. |
| 4 | `prayerRequests` | `status` ASC, `lastActivityAt` ASC | `functions/src/prayer.ts:242` | Equality on `status`, range on `lastActivityAt`. |
| 5 | `plans` | `scope` ASC, `groupId` ASC, `liveRevision` ASC | `apps/web/src/features/plans/GroupPlans.tsx:166` | Two equalities, range on `liveRevision`. |
| 6 | `plans` | `scope` ASC, `churchId` ASC, `liveRevision` ASC | `apps/web/src/features/plans/GroupPlans.tsx:375` (members; the admin form of the query has no range and needs nothing) | Two equalities, range on `liveRevision`. |
| 7 | `posts` | `groupIds` CONTAINS, `authorUid` ASC | `functions/src/groups.ts:173` | Defensive, see below. |
| 8 | `sessions` | `groupIds` CONTAINS, `uid` ASC | `functions/src/groups.ts:174` | Defensive, see below. |

Indexes 7 and 8 are defensive. A query with one `array-contains` and one equality and no ordering is normally served by
merging the two single-field indexes, so these are probably not required. They are included because the query runs
when a member leaves or is removed from a group, where a failure would leave their posts visible to the group, and the
emulator cannot confirm the merge. If the Firebase console never reports them as used, they can be removed.

## Collection-group field overrides (3)

| Collection group | Field | Query | Notes |
|---|---|---|---|
| `comments` | `authorUid` | `functions/src/users.ts:197` | Account deletion removes a person's comments wherever they are (posts, prayer requests, announcements, plan-run days). |
| `devices` | `updatedAt` | `functions/src/scheduled.ts:126` | Nightly cleanup of stale push devices across all users. |
| `notifications` | `createdAt` | `functions/src/scheduled.ts:127` | Nightly cleanup of old notifications across all users. The collection-scope descending index is kept for `NotificationsPage.tsx:16`. |

## Queries that cannot be indexed

None. No query uses two `array-contains` filters, `array-contains` with `array-contains-any`, or range filters that
would need more than one composite. The only `in` filter is on a single field (`role`).

## Queries that need no index entry

One field only (automatic single-field index):

| Query | File |
|---|---|
| `sessions` where `uid ==` | `functions/src/sessions.ts:131`, `functions/src/users.ts:152`, `:193` |
| `sessions` where `createdAt >=` | `functions/src/admin.ts:219`, `:220`, `:223` |
| `posts` where `authorUid ==` | `functions/src/users.ts:167`, `:194` |
| `plans` where `authorUid ==` | `functions/src/users.ts:169`, `:200`, `functions/src/plans.ts:44`, `apps/web/src/features/plans/PlansPage.tsx:223` |
| `plans` where `listed ==` | `functions/src/admin.ts:221` |
| `plans/{id}/reviews` where `stage ==` / order by `createdAt` | `apps/web/src/features/plans/PlanDetailPage.tsx:198`, `apps/web/src/features/admin/AdminPage.tsx:183` |
| `friendships` where `uids array-contains` | `functions/src/core.ts:109`, `functions/src/users.ts:183`, `apps/web/src/features/friends/FriendsPage.tsx:34` |
| `friendRequests` where `from ==` / `to ==` | `functions/src/users.ts:184`, `:185`, `apps/web/src/features/friends/FriendsPage.tsx:35`, `:36` |
| `blocks` where `blocker ==` / `blocked ==` | `functions/src/users.ts:186`, `:187`, `functions/src/prayer.ts:25`, `functions/src/social.ts:168`, `apps/web/src/features/settings/SettingsPage.tsx:135` |
| `reports` where `reporter ==` / `targetPath ==` / `status ==` | `functions/src/users.ts:198`, `functions/src/admin.ts:71`, `:145`, `:97` (admin form) |
| `adminQueue` where `status ==` | `apps/web/src/features/admin/AdminPage.tsx:85` |
| `rateLimits`, `nudges` where `expiresAt <` | `functions/src/scheduled.ts:124`, `:125` |
| `groups` where `churchId ==` / `churchPending ==` / order by `__name__` | `functions/src/churches.ts:169`, `apps/web/src/features/churches/ChurchPage.tsx:219` (admin form), `:284`, `functions/src/scheduled.ts:97` |
| `groups/{id}/members` where `role in` / order by `joinedAt` | `functions/src/admin.ts:86`, `functions/src/groups.ts:98`, `:116`, `:139`, `:182` |
| `churches/{id}/members` where `role ==` | `functions/src/admin.ts:87`, `functions/src/churches.ts:91`, `:102`, `:130`, `functions/src/plans.ts:88` |
| `groups/{id}/internal` range on `__name__` | `functions/src/churches.ts:174` |
| `groups/{id}/feed` order by `createdAt` / where `pinned ==` | `functions/src/groups.ts:88`, `functions/src/social.ts:151`, `apps/web/src/lib/data.ts:61` |
| `groups/{id}/memberDays` where `date >=` / where `uid ==` / range on `__name__` (ids are `{uid}_{date}`) | `apps/web/src/features/groups/Accountability.tsx:75`, `:184`, `functions/src/accountability.ts:80` |
| `groups/{id}/planRuns` where `status ==` | `functions/src/plans.ts:208` |
| `groups/{id}/joinRequests` order by `createdAt` | `apps/web/src/features/groups/GroupPage.tsx:507` |
| `users/{uid}/feed` where `authorUid ==` / `groupIds array-contains` / `createdAt >` / order by `createdAt` | `functions/src/users.ts:139`, `functions/src/social.ts:81`, `:82`, `functions/src/groups.ts:178`, `:199`, `functions/src/scheduled.ts:60`, `apps/web/src/lib/data.ts:61` |
| `users/{uid}/prayerFeed` where `mine ==` / `groupIds array-contains` | `functions/src/users.ts:168`, `:195`, `functions/src/prayer.ts:155`, `:171` |
| prayer index collections order by `createdAt` | `apps/web/src/features/prayer/PrayerList.tsx:40` |
| `users/{uid}/prayerList` where `done ==` / `requestId ==` / order by `createdAt` | `functions/src/scheduled.ts:66`, `apps/web/src/features/prayer/PrayerDetailPage.tsx:42`, `apps/web/src/features/prayer/PrayerPage.tsx:100` |
| `prayerRequests/{id}/prayed` order by `createdAt` | `apps/web/src/features/prayer/PrayerDetailPage.tsx:41` |
| `users/{uid}/enrollments` where `finishedAt == null` / `runId ==` | `functions/src/scheduled.ts:41`, `functions/src/plans.ts:184`, `apps/web/src/features/home/HomePage.tsx:96` |
| `users/{uid}/days` where `date >=` and/or order by `date` | `functions/src/ai.ts:42`, `apps/web/src/features/progress/useProgress.ts:30` |
| `users/{uid}/milestones` order by `earnedAt` / where `seen ==` | `apps/web/src/features/progress/useProgress.ts:35`, `apps/web/src/features/progress/MilestoneCelebration.tsx:12` |
| annotations: range on `ord` / order by `ord` | `apps/web/src/features/reader/annotations.ts:15`, `:21` |
| `users/{uid}/notifications` order by `createdAt` / where `read ==` | `apps/web/src/features/notifications/NotificationsPage.tsx:16`, `apps/web/src/features/notifications/useUnread.ts:9` |
| `users/{uid}/aiThreads` order by `updatedAt`; `messages` order by `createdAt` | `apps/web/src/features/assistant/AssistantPage.tsx:105`, `:106`, `functions/src/ai.ts:83`, `functions/src/users.ts:170` |
| comments order by `createdAt` | `apps/web/src/features/social/Comments.tsx:21` |
| `churches/{id}/announcements` order by `createdAt` | `apps/web/src/features/churches/ChurchPage.tsx:128` |
| `adminData/metrics/days` order by `day` | `apps/web/src/features/admin/AdminPage.tsx:1020` |
| mixed collections where `groupIds array-contains` | `functions/src/groups.ts:204` |

Equality on several fields, no ordering (index merging):

| Query | File |
|---|---|
| `sessions` where `uid ==`, `localDate ==` | `functions/src/sessions.ts:36`, `functions/src/accountability.ts:50` |
| `reminders` where `timeZone ==`, `slot ==` | `functions/src/scheduled.ts:87` |
| `reports` where `status ==`, `groupId ==` or `churchId ==` | `functions/src/admin.ts:97`-`106` |
| `adminQueue` where `planId ==`, `status ==` | `functions/src/review.ts:139` |
| `plans` where `authorUid ==`, `status ==` | `functions/src/plans.ts:96` |
| `plans` where `scope ==`, `listed ==` | `apps/web/src/features/plans/plansData.ts:189`, `apps/web/src/features/admin/AdminPage.tsx:762` |
| `plans` where `scope ==`, `churchId ==` (admin form) | `apps/web/src/features/plans/GroupPlans.tsx:375` |
| `users/{uid}/enrollments` where `planId ==`, `finishedAt == null` | `functions/src/plans.ts:188` |
| `groups` where `churchId ==`, `listedInChurch ==` | `apps/web/src/features/churches/ChurchPage.tsx:219` |

No filter or ordering (`limit`, `select`, or `count` only): `functions/src/scheduled.ts:135`, `functions/src/churches.ts:157`, `functions/src/prayer.ts:128`, `functions/src/social.ts:209`, `functions/src/notify.ts:36`.
