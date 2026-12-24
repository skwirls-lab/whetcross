import { useEffect, useState } from 'react';
import { createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword } from 'firebase/auth';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { BRAND } from '@app/shared';
import { Button, Field, Input, toast } from '@/components/ui';
import { Logo } from '@/components/Layout';
import { auth, errorMessage, firebaseConfigured } from '@/lib/firebase';
import { useSession } from '@/lib/session';
import { prepareGoogle, signInWithGoogle } from './google';

export default function SignInPage() {
  const user = useSession((s) => s.user);
  // "Get started" and invitations lead to creating an account; "Sign in" leads to signing in.
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'in' | 'up'>(params.get('new') === '1' ? 'up' : 'in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const state = useLocation().state as { from?: unknown; joining?: unknown } | null;
  const from = state?.from;
  const joining = typeof state?.joining === 'string' ? state.joining : null;
  useEffect(prepareGoogle, []);
  if (user) {
    // Someone who followed an invite link while signed out goes back to it; otherwise back to the screen
    // that asked them to sign in (for example the "Log reading" shortcut).
    const invite = sessionStorage.getItem('app.pendingInvite');
    const back = typeof from === 'string' && /^\/(?!\/)/.test(from) ? from : '/';
    return <Navigate to={invite ? `/join/${invite}` : back} replace />;
  }

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10">
      <Link to="/" className="mb-6 flex items-center gap-3">
        <Logo size={44} />
        <div>
          <p className="text-xl font-semibold text-ink">{BRAND.name}</p>
          <p className="text-sm text-muted">{BRAND.tagline}</p>
        </div>
      </Link>
      <h1 className="text-2xl font-semibold text-ink">{mode === 'in' ? 'Welcome back' : 'Create your account'}</h1>
      {joining && <p className="mt-1 text-[15px] text-muted">to join {joining}</p>}
      {!firebaseConfigured && <p role="alert" className="mt-3 rounded-xl bg-raised p-3 text-sm text-muted">Accounts are not set up for this build yet. You can still read the Bible.</p>}
      <Button className="mt-6" block size="lg" variant="secondary" disabled={busy} onClick={() => run(signInWithGoogle)}>
        Continue with Google
      </Button>
      <div className="my-5 flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (mode === 'in') await signInWithEmailAndPassword(auth, email.trim(), password);
            else {
              const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
              await sendEmailVerification(cred.user).catch(() => {});
            }
          });
        }}
      >
        <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password" hint={mode === 'up' ? 'At least 6 characters.' : undefined}>
          {(id) => <Input id={id} type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <Button type="submit" block size="lg" busy={busy}>
          {mode === 'in' ? 'Sign in' : 'Create account'}
        </Button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <button className="font-medium text-accent" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(''); }}>
          {mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
        {mode === 'in' && (
          <button
            className="text-muted hover:text-ink"
            onClick={() => (email.trim() ? run(async () => { await sendPasswordResetEmail(auth, email.trim()); toast('Password reset email sent'); }) : setError('Enter your email first.'))}
          >
            Forgot password
          </button>
        )}
      </div>
      <p className="mt-8 text-center text-xs text-muted">
        By continuing you agree to the <Link className="underline" to="/terms">Terms</Link>, <Link className="underline" to="/privacy">Privacy Policy</Link>, and <Link className="underline" to="/guidelines">Community Guidelines</Link>.
      </p>
      <Link to="/read" className="mt-4 text-center text-sm font-medium text-accent">Just read the Bible →</Link>
    </main>
  );
}
