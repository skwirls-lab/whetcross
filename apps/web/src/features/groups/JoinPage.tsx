import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Card, EmojiBadge, EmptyState, PageSpinner, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, errorMessage } from '@/lib/firebase';
import { useSession } from '@/lib/session';
import { AccountabilityJoinNotice } from './Accountability';

type Preview = { found: false } | { found: true; kind: 'group' | 'church'; id: string; name: string; description: string; emoji: string; color: string; memberCount: number; openAccountability?: boolean };
interface JoinResult {
  kind: 'group' | 'church';
  id: string;
  status: 'joined' | 'requested';
}

export default function JoinPage() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const user = useSession((s) => s.user);
  const profile = useSession((s) => s.profile);
  const index = useSession((s) => s.memberIndex);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!uid || !code) return;
    let live = true;
    setPreview(null);
    setError(null);
    call<{ code: string }, Preview>('previewInvite', { code })
      .then((p) => live && setPreview(p))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [uid, code, attempt]);

  const join = async () => {
    setBusy(true);
    try {
      // The backend is told what this screen said about open accountability, so nobody joins a group that switched
      // it on after the invite was opened without having been told.
      const told = preview?.found === true && preview.openAccountability === true;
      const r = await call<{ code: string; toldOpenAccountability: boolean }, JoinResult>('joinByInvite', { code, toldOpenAccountability: told });
      if (r.status === 'requested') return setRequested(true);
      toast(preview?.found ? `Welcome to ${preview.name}.` : 'You are in.');
      nav(r.kind === 'church' ? `/churches/${r.id}` : `/groups/${r.id}`, { replace: true });
    } catch (e) {
      toastError(errorMessage(e));
      // What the invite leads to may have changed (see above): show it as it is now.
      setAttempt((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (user === undefined || (user && profile === undefined)) body = <PageSpinner />;
  else if (!user) {
    body = (
      <EmptyState emoji="👋" title="Sign in to join" action={<Link to="/signin" className="inline-flex h-10 items-center rounded-full bg-accent px-5 font-medium text-accent-ink hover:opacity-90">Sign in or create an account</Link>}>
        Someone invited you to read alongside them. Sign in first and we will keep your invite ready.
      </EmptyState>
    );
  } else if (!profile) {
    body = (
      <EmptyState emoji="👋" title="Almost there" action={<Link to="/welcome" className="inline-flex h-10 items-center rounded-full bg-accent px-5 font-medium text-accent-ink hover:opacity-90">Finish setting up</Link>}>
        Finish setting up your account and we will bring you back to this invitation.
      </EmptyState>
    );
  } else if (error) {
    body = (
      <EmptyState emoji="⚠️" title="Could not open this invite" action={<Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  } else if (!preview) body = <PageSpinner />;
  else if (!preview.found) {
    body = (
      <EmptyState emoji="🔗" title="This invite is no longer valid" action={<Link to="/groups" className="font-medium text-accent">Go to my groups</Link>}>
        The link may have been replaced or turned off. Ask the person who sent it for a new one.
      </EmptyState>
    );
  } else {
    const isChurch = preview.kind === 'church';
    const to = isChurch ? `/churches/${preview.id}` : `/groups/${preview.id}`;
    const already = (isChurch ? index.churchIds : index.groupIds).includes(preview.id);
    body = (
      <Card className="mx-auto flex max-w-md flex-col items-center gap-3 py-8 text-center">
        <EmojiBadge emoji={preview.emoji} color={preview.color} size={72} />
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">{isChurch ? 'Church' : 'Group'} invitation</p>
        <h2 className="text-xl font-semibold text-ink">{preview.name}</h2>
        {preview.description && <p className="whitespace-pre-wrap text-[15px] text-muted">{preview.description}</p>}
        <p className="text-sm text-muted">{preview.memberCount} {preview.memberCount === 1 ? 'member' : 'members'}</p>
        {already ? (
          <>
            <p className="text-sm text-ink">You are already a member.</p>
            <Button onClick={() => nav(to, { replace: true })}>Open {isChurch ? 'church' : 'group'}</Button>
          </>
        ) : requested ? (
          <>
            <p className="text-[15px] text-ink">Request sent. The leaders will approve you, and we will let you know when they do.</p>
            <Link to="/groups" className="font-medium text-accent">Go to my groups</Link>
          </>
        ) : (
          <>
            {preview.openAccountability && <AccountabilityJoinNotice />}
            <Button size="lg" busy={busy} onClick={join}>Join {preview.name}</Button>
            {!preview.openAccountability && (
              <p className="max-w-xs text-xs text-muted">
                {isChurch
                  ? 'Members see announcements and the church prayer list. Your reading stays private unless you share it.'
                  : 'Your reading stays private unless you choose to share it. The group sees how many read each day, not who. If the owner ever turns on open accountability, every member is told.'}
              </p>
            )}
          </>
        )}
      </Card>
    );
  }

  return (
    <>
      <PageHeader title="Invitation" back={user ? '/groups' : '/'} />
      <Page>{body}</Page>
    </>
  );
}
