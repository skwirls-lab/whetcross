import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { BRAND, displayNameSchema, usernameSchema, type AutoLog } from '@app/shared';
import { Button, Chip, Field, Input, Select, Toggle, toastError } from '@/components/ui';
import { Logo } from '@/components/Layout';
import { useTranslations } from '@/lib/bible';
import { call, errorMessage } from '@/lib/firebase';
import { PENDING_INVITE_KEY } from '@/lib/localData';
import { PUSH_HELP, enablePush, type PushState } from '@/lib/push';
import { deviceTimeZone, useSession } from '@/lib/session';
import { signOutHere } from '@/lib/signOut';
import { InstallGuide } from '@/features/pwa/InstallGuide';
import { PushCard } from '@/features/pwa/PushCard';

export const PENDING_INVITE = PENDING_INVITE_KEY;

export default function OnboardingPage() {
  const { user, profile, settings } = useSession();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [translation, setTranslation] = useState(settings.translation);
  const all = useTranslations();
  const [reminder, setReminder] = useState(true);
  const [reminderTime, setReminderTime] = useState('07:00');
  const [autoLog, setAutoLog] = useState<AutoLog>('ask');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    if (user && !displayName) {
      setDisplayName(user.displayName ?? '');
      setUsername((user.displayName ?? user.email?.split('@')[0] ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20));
    }
  }, [user]);

  if (user === undefined || (user && profile === undefined)) return null;
  if (!user) return <Navigate to="/signin" replace />;
  // While the account is being created the profile appears before the call returns; stay for the last step.
  const invite = sessionStorage.getItem(PENDING_INVITE);
  // An invitation opened before signing up is shown again now, so what the group shares is read before joining it.
  const start = invite ? `/join/${invite}` : '/';
  if (profile && !done && !busy) return <Navigate to={start} replace />;

  const nameError = displayName && !displayNameSchema.safeParse(displayName).success ? 'Enter a name up to 40 characters.' : '';
  const userError = username && !usernameSchema.safeParse(username).success ? '3–20 letters, numbers, or underscores.' : '';

  /**
   * Choosing a reminder is the moment to ask for notification permission and register this device. Where that
   * cannot work (blocked, unsupported, or an iPhone that has not installed the app) the reminder choice is still
   * kept and the reason is explained.
   */
  const chooseReminder = async (on: boolean) => {
    setReminder(on);
    if (!on) return setPush(null);
    setPushBusy(true);
    try {
      setPush(await enablePush(user.uid));
    } catch {
      setPush('off');
    } finally {
      setPushBusy(false);
    }
  };

  const finish = async () => {
    setBusy(true);
    setError('');
    try {
      const [h, m] = reminderTime.split(':').map(Number);
      await call('completeOnboarding', {
        displayName: displayName.trim(),
        username,
        age13: age,
        acceptTerms: terms,
        timeZone: deviceTimeZone(),
        translation,
        autoLog,
        dailyReminder: reminder,
        reminderMinutes: Math.round(((h ?? 7) * 60 + (m ?? 0)) / 15) * 15,
      });
      setDone(true);
      setStep(3);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <div className="mb-6 flex items-center gap-3">
        <Logo size={40} />
        <p className="text-lg font-semibold">{BRAND.name}</p>
        <button className="ml-auto text-sm text-muted" onClick={() => void signOutHere().catch((e) => toastError(errorMessage(e)))}>Sign out</button>
      </div>
      <div className="mb-6 flex gap-1.5" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-accent' : 'bg-line'}`} />
        ))}
      </div>

      {step === 0 && (
        <section>
          <h1 className="text-2xl font-semibold">Before we begin</h1>
          <p className="mt-2 text-muted">{BRAND.name} helps you keep track of your time with God and encourage the people you walk with. Your reading is private unless you choose to share it, or you are in a group that has agreed to open accountability.</p>
          <div className="mt-6 space-y-4">
            <label className="flex gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--accent)]" checked={age} onChange={(e) => setAge(e.target.checked)} />
              <span>I am 13 years old or older.</span>
            </label>
            <label className="flex gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5 accent-[var(--accent)]" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
              <span>
                I agree to the <Link className="text-accent underline" to="/terms" target="_blank">Terms</Link>, <Link className="text-accent underline" to="/privacy" target="_blank">Privacy Policy</Link>, and <Link className="text-accent underline" to="/guidelines" target="_blank">Community Guidelines</Link>.
              </span>
            </label>
          </div>
          <p className="mt-4 text-xs text-muted">{BRAND.name} is for people 13 and older. If you are younger, please close this page; your sign-in will not be kept.</p>
          <Button className="mt-8" block size="lg" disabled={!age || !terms} onClick={() => setStep(1)}>Continue</Button>
        </section>
      )}

      {step === 1 && (
        <section>
          <h1 className="text-2xl font-semibold">Who are you?</h1>
          <p className="mt-2 text-muted">This is how friends and your groups will see you.</p>
          <div className="mt-6 space-y-4">
            <Field label="Name" error={nameError}>{(id) => <Input id={id} value={displayName} maxLength={40} autoComplete="name" onChange={(e) => setDisplayName(e.target.value)} />}</Field>
            <Field label="Username" hint="Friends can find you by this only if you allow it in settings." error={userError}>
              {(id) => <Input id={id} value={username} maxLength={20} autoCapitalize="none" autoCorrect="off" onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} />}
            </Field>
          </div>
          <div className="mt-8 flex gap-2">
            <Button variant="secondary" onClick={() => setStep(0)}>Back</Button>
            <Button block size="lg" disabled={!displayName.trim() || !username || Boolean(nameError || userError)} onClick={() => setStep(2)}>Continue</Button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section>
          <h1 className="text-2xl font-semibold">How you read</h1>
          <p className="mt-2 text-muted">You can change all of this later.</p>
          <div className="mt-6 space-y-5">
            <Field label="Bible translation">
              {(id) => (
                <Select id={id} value={translation} onChange={(e) => setTranslation(e.target.value)}>
                  {all.map((t) => (
                    <option key={t.id} value={t.id}>{t.id} — {t.name}</option>
                  ))}
                </Select>
              )}
            </Field>
            <div>
              <p className="mb-2 text-sm font-medium">When you finish reading in the app</p>
              <div className="flex flex-wrap gap-2">
                <Chip active={autoLog === 'ask'} onClick={() => setAutoLog('ask')}>Ask me to log it</Chip>
                <Chip active={autoLog === 'always'} onClick={() => setAutoLog('always')}>Log it automatically</Chip>
                <Chip active={autoLog === 'never'} onClick={() => setAutoLog('never')}>Don't track</Chip>
              </div>
            </div>
            <div>
              <Toggle label="Daily reminder" description="A gentle nudge at the time you choose." checked={reminder} disabled={pushBusy} onChange={(on) => void chooseReminder(on)} />
              {reminder && <Input type="time" aria-label="Reminder time" step={900} value={reminderTime} onChange={(e) => setReminderTime(e.target.value)} className="mt-1 !w-40" />}
              {reminder && push && (
                <div role="status" data-testid="reminder-push" className="mt-2 text-xs text-muted">
                  {push === 'on' ? (
                    <p>Notifications are on for this device, so your reminder can reach you here.</p>
                  ) : push === 'off' ? (
                    <p>Notifications were not turned on, so the reminder cannot reach this device yet. Your reminder time is saved; you can allow notifications any time in Settings.</p>
                  ) : push === 'needs-install' ? (
                    <>
                      <p>{PUSH_HELP[push]} Your reminder time is saved. Once the app is on your home screen, open it there and turn on notifications in Settings.</p>
                      <InstallGuide />
                    </>
                  ) : (
                    <p>{PUSH_HELP[push]} Your reminder time is saved, and you can turn on notifications later in Settings.</p>
                  )}
                </div>
              )}
            </div>
          </div>
          {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
          <div className="mt-8 flex gap-2">
            <Button variant="secondary" onClick={() => setStep(1)}>Back</Button>
            <Button block size="lg" busy={busy} onClick={finish}>Create my account</Button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section>
          <h1 className="text-2xl font-semibold">You're all set</h1>
          <p className="mt-2 text-muted">{invite ? 'Your invitation is ready. Two quick things first, if you like.' : `Add ${BRAND.name} to your home screen so it opens like an app and can send reminders.`}</p>
          <PushCard />
          <InstallGuide />
          <Button className="mt-8" block size="lg" onClick={() => nav(start, { replace: true })}>{invite ? 'Open my invitation' : 'Start'}</Button>
        </section>
      )}
    </main>
  );
}
