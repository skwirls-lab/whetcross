import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sendEmailVerification } from 'firebase/auth';
import { collection, query, where } from 'firebase/firestore';
import { AI, BRAND, LIMITS, type NotificationPrefs } from '@app/shared';
import { Button, Card, Field, Input, SectionTitle, Select, Sheet, Textarea, Toggle, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { auth, call, db, errorMessage } from '@/lib/firebase';

import { useQuery } from '@/lib/hooks';
import { PUSH_HELP, disablePush, enablePush, pushState, type PushState } from '@/lib/push';
import { deviceTimeZone, updateSettings, useSession } from '@/lib/session';
import { signOutHere } from '@/lib/signOut';
import { useTranslations } from '@/lib/bible';
import { InstallGuide } from '@/features/pwa/InstallGuide';
import { AudiencePicker } from '@/features/social/AudiencePicker';
import { openFeedback } from '@/features/feedback/feedbackStore';

const timeValue = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const toMinutes = (v: string) => {
  const [h, m] = v.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

function ProfileSection() {
  const profile = useSession((s) => s.profile)!;
  const [f, setF] = useState({ displayName: profile.displayName, username: profile.username, bio: profile.bio });
  const [busy, setBusy] = useState(false);
  const dirty = f.displayName !== profile.displayName || f.username !== profile.username || f.bio !== profile.bio;
  const save = async (patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      await call('updateProfile', patch);
      toast('Saved.');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <SectionTitle>Profile</SectionTitle>
      <Card className="space-y-4">
        <Field label="Name">{(id) => <Input id={id} value={f.displayName} maxLength={LIMITS.displayNameMax} onChange={(e) => setF({ ...f, displayName: e.target.value })} />}</Field>
        <Field label="Username" hint="Letters, numbers, and underscores.">{(id) => <Input id={id} value={f.username} maxLength={20} autoCapitalize="none" onChange={(e) => setF({ ...f, username: e.target.value })} />}</Field>
        <Field label="About you" hint="Optional. Shown on your profile.">{(id) => <Textarea id={id} value={f.bio} maxLength={LIMITS.bioMax} onChange={(e) => setF({ ...f, bio: e.target.value })} />}</Field>
        <Button busy={busy} disabled={!dirty || !f.displayName.trim()} onClick={() => save({ displayName: f.displayName.trim(), bio: f.bio.trim(), ...(f.username !== profile.username ? { username: f.username.trim() } : {}) })}>
          Save profile
        </Button>
        <div className="border-t border-line pt-2">
          <Toggle label="Let people find me by username" description="Off by default. Friends can always use your link." checked={profile.discoverable} onChange={(discoverable) => void save({ discoverable })} />
          <Toggle label="Show my streak and totals to friends" description="Off by default. Groups see only how many read, unless a group’s owner has turned on open accountability; then its members see each other’s daily reading." checked={profile.showStatsToFriends} onChange={(showStatsToFriends) => void save({ showStatsToFriends })} />
        </div>
      </Card>
    </section>
  );
}

function NotificationsSection() {
  const user = useSession((s) => s.user)!;
  const n = useSession((s) => s.settings.notifications);
  const [state, setState] = useState<PushState>(() => pushState());
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<NotificationPrefs>) => void updateSettings({ notifications: patch }).catch((e) => toastError(errorMessage(e)));
  const toggleDevice = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        const s = await enablePush(user.uid);
        setState(s);
        if (s === 'on') toast('Notifications are on for this device.');
      } else {
        await disablePush(user.uid);
        setState(pushState());
      }
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const sendTest = async () => {
    setBusy(true);
    try {
      const r = await call<Record<string, never>, { devices: number; delivered: number }>('testPush', {});
      if (r.delivered > 0) toast('Sent. It should appear within a few seconds.');
      else toastError('It could not be delivered. Turn notifications off and on again here, then try once more.');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const blocked = state !== 'on' && state !== 'off';
  const quiet = n.quietStart !== null && n.quietEnd !== null;
  return (
    <section id="notifications">
      <SectionTitle>Notifications</SectionTitle>
      <Card>
        <Toggle label="Notifications on this device" description={blocked ? PUSH_HELP[state] : 'Each phone or computer is turned on separately.'} checked={state === 'on'} disabled={busy || blocked} onChange={toggleDevice} />
        {state === 'needs-install' && <InstallGuide />}
        {state === 'on' && (
          <button type="button" className="min-h-9 text-sm font-medium text-accent hover:underline disabled:opacity-50" disabled={busy} onClick={() => void sendTest()}>
            Send me a test notification
          </button>
        )}
        <div className="mt-2 border-t border-line pt-2">
          <Toggle label="Daily reminder" description="A gentle invitation, skipped when you have already read." checked={n.dailyReminder} onChange={(dailyReminder) => set({ dailyReminder })} />
          <div className="flex items-center justify-between gap-4 py-2">
            <label htmlFor="reminder-time" className="text-[15px] text-ink">Reminder time</label>
            <Input id="reminder-time" type="time" step={900} className="!w-32 shrink-0" value={timeValue(n.reminderMinutes)} onChange={(e) => e.target.value && set({ reminderMinutes: Math.round(toMinutes(e.target.value) / 15) * 15 % 1440 })} />
          </div>
          <Toggle label="Plan reminders" description="Today’s reading for plans you are doing." checked={n.planReminder} onChange={(planReminder) => set({ planReminder })} />
          <Toggle label="Verse of the day" checked={n.verseOfDay} onChange={(verseOfDay) => set({ verseOfDay })} />
          <Toggle label="Reactions, comments, and replies" description="On what you share, and in conversations you have joined." checked={n.reactions} onChange={(reactions) => set({ reactions })} />
          <Toggle label="Prayer" description="New requests in your groups, when someone prays for you, and answered prayer." checked={n.prayer} onChange={(prayer) => set({ prayer })} />
          <Toggle label="Encouragement from group members" checked={n.nudges} onChange={(nudges) => set({ nudges })} />
          <Toggle label="Friend requests" checked={n.friends} onChange={(friends) => set({ friends })} />
          <Toggle label="My accountability partners" description="In groups with open accountability: when someone reads, and a look in the evening at who has and who has not. Larger groups get only the evening one." checked={n.partners} onChange={(partners) => set({ partners })} />
          <Toggle label="Questions and meetups in my groups" description="When someone asks the group a question or plans a meetup, and a reminder before one starts." checked={n.groupTalk} onChange={(groupTalk) => set({ groupTalk })} />
          <Toggle label="Group milestones" description="Level-ups, badges, and new plans." checked={n.groupProgress} onChange={(groupProgress) => set({ groupProgress })} />
          <Toggle label="Every new post in my groups" description="Off by default. The daily summary below is quieter." checked={n.groupPosts} onChange={(groupPosts) => set({ groupPosts })} />
          <Toggle label="Daily summary of group posts" checked={n.groupDigest} onChange={(groupDigest) => set({ groupDigest })} />
        </div>
        <div className="mt-2 border-t border-line pt-2">
          <Toggle label="Quiet hours" description="No notifications between these times." checked={quiet} onChange={(on) => set(on ? { quietStart: 21 * 60, quietEnd: 7 * 60 } : { quietStart: null, quietEnd: null })} />
          {quiet && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
              <label className="text-sm text-muted" htmlFor="quiet-from">From</label>
              <Input id="quiet-from" type="time" className="!w-28" value={timeValue(n.quietStart!)} onChange={(e) => e.target.value && set({ quietStart: toMinutes(e.target.value) })} />
              <label className="text-sm text-muted" htmlFor="quiet-to">to</label>
              <Input id="quiet-to" type="time" className="!w-28" value={timeValue(n.quietEnd!)} onChange={(e) => e.target.value && set({ quietEnd: toMinutes(e.target.value) })} />
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}

function BlockedRow({ uid, name }: { uid: string; name?: string | null }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="text-[15px] text-ink">{name || 'Someone you blocked'}</span>
      <Button size="sm" variant="secondary" onClick={() => void call('blockUser', { uid, block: false }).catch((e) => toastError(errorMessage(e)))}>Unblock</Button>
    </li>
  );
}

function AccountSection() {
  const user = useSession((s) => s.user)!;
  const blocks = useQuery<{ blocked: string; blockedName?: string | null }>(query(collection(db, 'blocks'), where('blocker', '==', user.uid)), `blocks:${user.uid}`);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [keep, setKeep] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const signOutEverywhere = async () => {
    setBusy(true);
    try {
      // The backend ends every session for this account; then this device signs out too.
      await call('signOutEverywhere');
      await signOutHere({ notice: 'You are signed out on every device.' });
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const signOutOnly = async () => {
    setLeaving(true);
    try {
      await signOutHere();
    } catch (e) {
      setLeaving(false);
      toastError(errorMessage(e));
    }
  };

  const exportData = async () => {
    setBusy(true);
    try {
      const data = await call('exportMyData', {});
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${BRAND.name.toLowerCase()}-my-data.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    useSession.setState({ deleting: true });
    try {
      try {
        await call('deleteAccount', { confirm: 'DELETE', keepPublicPlans: keep });
      } catch (e) {
        // The answer can be lost on the way. The sign-in is the first thing to go, so if that is gone the account is
        // too, and the server finishes the rest by itself.
        const gone = await user.reload().then(() => false, (x: { code?: string }) => ['auth/user-not-found', 'auth/user-token-expired', 'auth/invalid-user-token'].includes(x.code ?? ''));
        if (!gone) throw e;
      }
      // The account and its device entries are gone; this clears what is left on the device.
      await signOutHere({ notice: 'Your account has been deleted.', deviceEntry: false });
    } catch (e) {
      useSession.setState({ deleting: false });
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <SectionTitle>Account</SectionTitle>
      <Card className="space-y-3">
        <p className="text-sm text-muted [overflow-wrap:anywhere]">Signed in as <span className="font-medium text-ink">{user.email}</span></p>
        {!user.emailVerified && (
          <div className="rounded-xl bg-accent-soft p-3 text-sm text-ink">
            Verify your email to share, join groups, and write plans.
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => sendEmailVerification(user).then(() => toast('Verification email sent.'), (e) => toastError(errorMessage(e)))}>Send the email again</Button>
              <Button size="sm" variant="secondary" onClick={() => user.reload().then(() => user.getIdToken(true)).then(() => toast(auth.currentUser?.emailVerified ? 'Thank you. Your email is verified.' : 'Not verified yet. Open the link in the email first.'))}>I have verified</Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" busy={busy} onClick={exportData}>Download my data</Button>
          <Button variant="secondary" busy={leaving} onClick={signOutOnly}>Sign out</Button>
        </div>
        <div className="border-t border-line pt-3">
          <p className="text-sm font-medium text-ink">Other devices</p>
          <p className="text-xs text-muted">Lost a phone, or used a shared computer? You can end your sign-in on every device at once.</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={() => setEverywhere(true)}>End sign-in everywhere</Button>
        </div>
        {(blocks?.length ?? 0) > 0 && (
          <div className="border-t border-line pt-2">
            <p className="text-sm font-medium text-ink">Blocked people</p>
            <ul className="divide-y divide-line">{blocks!.map((b) => <BlockedRow key={b.id} uid={b.blocked} name={b.blockedName} />)}</ul>
          </div>
        )}
        <div className="border-t border-line pt-3">
          <button type="button" className="text-sm font-medium text-danger hover:underline" onClick={() => setDeleting(true)}>Delete my account</button>
        </div>
      </Card>
      <Sheet
        open={everywhere}
        onClose={() => setEverywhere(false)}
        title="Sign out everywhere?"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setEverywhere(false)}>Cancel</Button>
            <Button block busy={busy} onClick={signOutEverywhere}>Sign out everywhere</Button>
          </div>
        }
      >
        <div className="space-y-3 text-[15px] text-muted">
          <p>This signs your account out on every phone, tablet, and computer, including this one. Use it if you lost a device or signed in somewhere you no longer trust.</p>
          <p>Nothing is deleted. You can sign in again straight away. Other devices may take up to an hour to notice.</p>
        </div>
      </Sheet>
      <Sheet open={deleting} onClose={() => setDeleting(false)} title="Delete your account?" footer={<Button variant="danger" block busy={busy} disabled={confirmText !== 'DELETE'} onClick={remove}>Delete everything</Button>}>
        <div className="space-y-4 text-[15px] text-muted">
          <p>This permanently deletes your profile, everything you have logged, your notes and highlights, your posts and comments, your prayer requests, and your memberships. It cannot be undone.</p>
          <p>You may want to <button type="button" className="font-medium text-accent underline" onClick={exportData}>download your data</button> first.</p>
          <Toggle label="Keep my published devotionals in the library" description="They stay available without your name." checked={keep} onChange={setKeep} />
          <Field label="Type DELETE to confirm">{(id) => <Input id={id} value={confirmText} autoCapitalize="characters" onChange={(e) => setConfirmText(e.target.value)} />}</Field>
        </div>
      </Sheet>
    </section>
  );
}

export default function SettingsPage() {
  const settings = useSession((s) => s.settings);
  const allTranslations = useTranslations();
  const save = (patch: Parameters<typeof updateSettings>[0]) => void updateSettings(patch).catch((e) => toastError(errorMessage(e)));
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  const zones = [...new Set([settings.timeZone, deviceTimeZone(), ...(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [])])];

  return (
    <>
      <PageHeader title="Settings" back />
      <Page className="space-y-7">
        <ProfileSection />

        <section>
          <SectionTitle>Reading</SectionTitle>
          <Card className="space-y-3">
            <Field label="Bible translation">
              {(id) => (
                <Select id={id} value={settings.translation} onChange={(e) => save({ translation: e.target.value })}>
                  {allTranslations.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.id})</option>)}
                </Select>
              )}
            </Field>
            <Field label="Appearance">
              {(id) => (
                <Select id={id} value={settings.reader.theme} onChange={(e) => save({ reader: { theme: e.target.value as typeof settings.reader.theme } })}>
                  <option value="system">Match my device</option>
                  <option value="light">Light</option>
                  <option value="sepia">Sepia</option>
                  <option value="dark">Dark</option>
                </Select>
              )}
            </Field>
            <Field label="When I read in the app" hint="The reader can keep track of what you read and for how long.">
              {(id) => (
                <Select id={id} value={settings.autoLog} onChange={(e) => save({ autoLog: e.target.value as typeof settings.autoLog })}>
                  <option value="ask">Ask me before logging it</option>
                  <option value="always">Log it automatically</option>
                  <option value="never">Do not track my reading</option>
                </Select>
              )}
            </Field>
            {settings.autoLog !== 'never' && (
              <Field label="Shortest reading worth logging">
                {(id) => (
                  <Select id={id} value={String(settings.minAutoLogSeconds)} onChange={(e) => save({ minAutoLogSeconds: Number(e.target.value) })}>
                    {[30, 60, 120, 300].map((s) => <option key={s} value={s}>{s < 60 ? `${s} seconds` : `${s / 60} ${s === 60 ? 'minute' : 'minutes'}`}</option>)}
                  </Select>
                )}
              </Field>
            )}
            <Field label="Time zone" hint="Decides when your day starts and ends.">
              {(id) => (
                <Select id={id} value={settings.timeZone} onChange={(e) => save({ timeZone: e.target.value })}>
                  {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                </Select>
              )}
            </Field>
          </Card>
        </section>

        <section>
          <SectionTitle>Sharing</SectionTitle>
          <Card>
            <p className="mb-2 text-sm font-medium text-ink">Share new entries with</p>
            <AudiencePicker value={{ groupIds: settings.defaultGroupIds, friends: settings.defaultShareFriends }} onChange={(v) => save({ defaultGroupIds: v.groupIds, defaultShareFriends: v.friends })} />
            <p className="mb-2 mt-2 text-xs text-muted">This is only the starting choice. You decide each time you log.</p>
            <Toggle label="Show how long I read" checked={settings.shareDuration} onChange={(shareDuration) => save({ shareDuration })} />
            <Toggle label="Show my takeaway" checked={settings.shareTakeaway} onChange={(shareTakeaway) => save({ shareTakeaway })} />
            <Toggle label="Count my private entries toward my groups" description="Your groups see only a number, such as “5 of 8 read today”, never who or what. A group with open accountability is different: its members see whether you read each day, how long, and how many chapters, whatever this is set to." checked={settings.countPrivateForGroups} onChange={(countPrivateForGroups) => save({ countPrivateForGroups })} />
          </Card>
        </section>

        <NotificationsSection />

        <section>
          <SectionTitle>Bible assistant</SectionTitle>
          <Card>
            <Toggle label="Personalize suggestions with my reading history" description="Off by default. Lets the assistant know which chapters you read recently. Your notes are never used." checked={settings.aiUseHistory} onChange={(aiUseHistory) => save({ aiUseHistory })} />
            <p className="text-xs text-muted">You can ask {AI.dailyLimit} questions a day.</p>
          </Card>
        </section>

        <section>
          <SectionTitle>This device</SectionTitle>
          <InstallGuide />
          <p className="mt-2 text-xs text-muted">To read offline, open the reader, tap the translation name, and download a translation.</p>
        </section>

        <section>
          <SectionTitle>Help</SectionTitle>
          <Card className="flex items-center justify-between gap-3">
            <p className="min-w-0 text-sm text-muted">Tell us what is not right, or what would help you.</p>
            <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={openFeedback}>Send feedback</Button>
          </Card>
        </section>

        <AccountSection />

        <p className="pb-4 text-center text-xs text-muted">
          <Link to="/about" className="underline">About</Link> · <Link to="/guidelines" className="underline">Community guidelines</Link> · <Link to="/privacy" className="underline">Privacy</Link> · <Link to="/terms" className="underline">Terms</Link>
          <br />
          {BRAND.name} is free, with no ads. Operated by {BRAND.operator}.
        </p>
      </Page>
    </>
  );
}
