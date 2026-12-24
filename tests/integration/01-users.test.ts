/** §4: onboarding, usernames, profile updates, claims, and the reminder index kept by the settings trigger. */
import { beforeAll, describe, expect, it } from 'vitest';
import { auth, callFunction, createAdmin, createUser, db, exists, expectFail, get, makeGroup, resetEmulators, waitFor } from './helpers';

beforeAll(resetEmulators);

const onboarding = (over: Record<string, unknown> = {}) => ({ displayName: 'Mary Jones', username: 'MaryJ', age13: true, acceptTerms: true, timeZone: 'America/Chicago', translation: 'WEB', autoLog: 'always', dailyReminder: true, reminderMinutes: 437, ...over });

describe('onboarding', () => {
  it('rejects callers who are not signed in, and unknown actions', async () => {
    await expectFail(callFunction('api', { action: 'completeOnboarding', data: onboarding() }), 'unauthenticated');
    const u = await createUser({ onboard: false });
    await expectFail(u.call('noSuchAction'), 'not-found');
    await expectFail(callFunction('api', { data: {} }, u.token), 'invalid-argument');
  });

  it('gates everything else until the profile exists', async () => {
    const u = await createUser({ onboard: false });
    await expectFail(u.call('updateProfile', { bio: 'hello' }), 'failed-precondition');
    await expectFail(u.call('createGroup', { name: 'Too early', timeZone: 'UTC' }), 'failed-precondition');
    expect(await exists(`users/${u.uid}`)).toBe(false);
  });

  it('creates the profile, username, settings, and member index', async () => {
    const before = ((await get('adminData/counters'))?.users as number | undefined) ?? 0;
    const u = await createUser({ onboard: false });
    expect(await u.call('completeOnboarding', onboarding())).toEqual({ ok: true });

    const profile = await get(`users/${u.uid}`);
    expect(profile).toMatchObject({ displayName: 'Mary Jones', username: 'MaryJ', usernameLower: 'maryj', bio: '', discoverable: false, showStatsToFriends: false, onboarded: true, photoURL: null });
    expect(profile!.createdAt).toBeTruthy();
    expect(await get('usernames/maryj')).toEqual({ uid: u.uid });

    const settings = await get(`users/${u.uid}/private/settings`);
    expect(settings).toMatchObject({ timeZone: 'America/Chicago', translation: 'WEB', autoLog: 'always', countPrivateForGroups: true, aiUseHistory: false });
    expect(settings!.notifications).toMatchObject({ dailyReminder: true, reminderMinutes: 437, nudges: true, groupPosts: false });
    expect(settings!.ageConfirmedAt).toBeTruthy();
    expect(settings!.termsAcceptedAt).toBeTruthy();
    // Nothing about standing is written until an administrator acts: absent means in good standing.
    expect(await exists(`users/${u.uid}/private/standing`)).toBe(false);
    expect(await get(`users/${u.uid}/private/memberIndex`)).toEqual({ groupIds: [], churchIds: [], friendCount: 0 });
    expect((await get('adminData/counters'))!.users).toBe(before + 1);

    // The settings trigger indexes the reminder time in 15-minute slots.
    const reminder = await waitFor(() => get(`reminders/${u.uid}`));
    expect(reminder).toMatchObject({ timeZone: 'America/Chicago', slot: 435 });

    await expectFail(u.call('completeOnboarding', onboarding({ username: 'someone_else' })), 'already-exists');
    expect(await exists('usernames/someone_else')).toBe(false);
  });

  it('keeps usernames unique, ignoring case', async () => {
    const a = await createUser({ onboard: false });
    const b = await createUser({ onboard: false });
    await a.call('completeOnboarding', onboarding({ username: 'Barnabas' }));
    await expectFail(b.call('completeOnboarding', onboarding({ username: 'barNABAS' })), 'already-exists');
    expect(await exists(`users/${b.uid}`)).toBe(false);
    expect(await exists(`users/${b.uid}/private/settings`)).toBe(false);
    expect(await get('usernames/barnabas')).toEqual({ uid: a.uid });
    // The same person can still pick another name.
    await b.call('completeOnboarding', onboarding({ username: 'Barnabas2' }));
    expect(await get('usernames/barnabas2')).toEqual({ uid: b.uid });
  });

  it('validates the input', async () => {
    const u = await createUser({ onboard: false });
    await expectFail(u.call('completeOnboarding', onboarding({ username: 'no spaces!' })), 'invalid-argument');
    await expectFail(u.call('completeOnboarding', onboarding({ username: 'ab' })), 'invalid-argument');
    await expectFail(u.call('completeOnboarding', onboarding({ timeZone: 'Mars/Olympus' })), 'invalid-argument');
    await expectFail(u.call('completeOnboarding', onboarding({ username: 'terms_no', acceptTerms: false })), 'failed-precondition');
    expect(await exists(`users/${u.uid}`)).toBe(false);
    expect(await exists('usernames/terms_no')).toBe(false);
  });

  it('removes the sign-in of someone under 13', async () => {
    const u = await createUser({ onboard: false });
    await expectFail(u.call('completeOnboarding', onboarding({ username: 'too_young', age13: false })), 'failed-precondition');
    await expect(auth.getUser(u.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect(await exists(`users/${u.uid}`)).toBe(false);
    expect(await exists('usernames/too_young')).toBe(false);
  });
});

describe('profile', () => {
  it('updates fields and moves the username atomically', async () => {
    const u = await createUser({ name: 'Old Name' });
    const other = await createUser();
    const g = await makeGroup(u);
    await u.call('updateProfile', { displayName: '  New Name ', bio: 'Reading through Romans.', discoverable: true, showStatsToFriends: true });
    expect(await get(`users/${u.uid}`)).toMatchObject({ displayName: 'New Name', bio: 'Reading through Romans.', discoverable: true, showStatsToFriends: true, username: u.username });
    // The denormalized name on membership rows follows.
    expect(await get(`groups/${g.id}/members/${u.uid}`)).toMatchObject({ displayName: 'New Name', role: 'owner' });

    await expectFail(u.call('updateProfile', { username: other.username.toUpperCase() }), 'already-exists');
    expect(await get(`users/${u.uid}`)).toMatchObject({ username: u.username });
    expect(await get(`usernames/${u.username}`)).toEqual({ uid: u.uid });

    await u.call('updateProfile', { username: 'Renamed_One' });
    expect(await get(`users/${u.uid}`)).toMatchObject({ username: 'Renamed_One', usernameLower: 'renamed_one' });
    expect(await get('usernames/renamed_one')).toEqual({ uid: u.uid });
    expect(await exists(`usernames/${u.username}`)).toBe(false);
    expect(await get(`groups/${g.id}/members/${u.uid}`)).toMatchObject({ username: 'Renamed_One' });

    // The freed name can be taken by someone else; a case-only change keeps the reservation.
    await other.call('updateProfile', { username: u.username });
    expect(await get(`usernames/${u.username}`)).toEqual({ uid: other.uid });
    await u.call('updateProfile', { username: 'RENAMED_one' });
    expect(await get(`users/${u.uid}`)).toMatchObject({ username: 'RENAMED_one', usernameLower: 'renamed_one' });
    expect(await get('usernames/renamed_one')).toEqual({ uid: u.uid });

    await expectFail(u.call('updateProfile', { bio: 'x'.repeat(301) }), 'invalid-argument');
    await expectFail(u.call('updateProfile', { displayName: '' }), 'invalid-argument');
  });

  it('finds people by exact username only when they opted in', async () => {
    const a = await createUser();
    const b = await createUser();
    expect(await a.call('findUser', { username: b.username })).toEqual({ user: null });
    await b.call('updateProfile', { discoverable: true });
    expect(await a.call('findUser', { username: b.username.toUpperCase() })).toEqual({ user: { uid: b.uid, displayName: b.name, username: b.username, photoURL: null } });
    expect(await b.call('findUser', { username: b.username })).toEqual({ user: null });
    expect(await a.call('findUser', { username: 'nobody_here' })).toEqual({ user: null });
  });
});

describe('claims and the reminder index', () => {
  it('grants the admin claim only to verified accounts listed in ADMIN_EMAILS', async () => {
    const plain = await createUser();
    expect(await plain.call('syncClaims')).toEqual({ changed: false });
    expect((await auth.getUser(plain.uid)).customClaims?.admin).toBeUndefined();
    await expectFail(plain.call('adminSetAiConfig', { enabled: true }), 'permission-denied');

    const admin = await createAdmin();
    expect((await auth.getUser(admin.uid)).customClaims).toMatchObject({ admin: true });
    expect((await get('adminData/admins'))!.uids).toContain(admin.uid);
    expect(await admin.call('syncClaims')).toEqual({ changed: false });
    await admin.call('adminSetAiConfig', { enabled: true });

    // Losing verification removes the claim on the next sync.
    await auth.updateUser(admin.uid, { emailVerified: false });
    await admin.refresh();
    expect(await admin.call('syncClaims')).toEqual({ changed: true });
    expect((await auth.getUser(admin.uid)).customClaims).toMatchObject({ admin: false });
    expect((await get('adminData/admins'))!.uids).not.toContain(admin.uid);
    await admin.refresh();
    await expectFail(admin.call('adminSetAiConfig', { enabled: true }), 'permission-denied');
    await auth.deleteUser(admin.uid);
  });

  it('never grants admin to an unverified account with the admin email', async () => {
    const fake = await createUser({ email: 'admin@example.com', verified: false, onboard: false });
    expect(await fake.call('syncClaims')).toEqual({ changed: false });
    expect((await auth.getUser(fake.uid)).customClaims?.admin).toBeUndefined();
  });

  it('keeps reminders/{uid} in step with the notification settings', async () => {
    const u = await createUser({ onboarding: { dailyReminder: true, reminderMinutes: 21 * 60 + 50, timeZone: 'Asia/Tokyo' } });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ timeZone: 'Asia/Tokyo', slot: 21 * 60 + 45 }));
    expect((await get('adminData/timezones'))!.zones).toContain('Asia/Tokyo');
    // The client writes its own settings document; turning every scheduled notification off drops the index entry.
    const ref = db.doc(`users/${u.uid}/private/settings`);
    await ref.update({ 'notifications.dailyReminder': false, 'notifications.planReminder': false, 'notifications.verseOfDay': false, 'notifications.groupDigest': false, 'notifications.partners': false });
    await waitFor(async () => !(await exists(`reminders/${u.uid}`)));
    await ref.update({ 'notifications.verseOfDay': true, 'notifications.reminderMinutes': 6 * 60 });
    await waitFor(async () => expect(await get(`reminders/${u.uid}`)).toMatchObject({ slot: 360 }));
  });
});
