import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { BRAND } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, PageSpinner, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, errorMessage } from '@/lib/firebase';
import { useSession } from '@/lib/session';
import { AccountabilityJoinNotice } from './Accountability';

type Preview = { found: false } | { found: true; kind: 'group' | 'church'; id: string; name: string; description: string; emoji: string; color: string; memberCount: number; /** Whose group it is. Null for a church, or if they are gone. */ leader?: string | null; openAccountability?: boolean; /** A church that everyone who joins this group becomes a member of. */ church?: { id: string; name: string } | null };
interface JoinResult {
  kind: 'group' | 'church';
  id: string;
  status: 'joined' | 'requested';
}

const primaryLink = 'inline-flex h-12 items-center rounded-full bg-accent px-6 font-medium text-accent-ink hover:opacity-90';

function ChurchJoinNotice({ name }: { name: string }) {
  return (
    <p role="note" className="max-w-md rounded-2xl border border-line bg-raised px-3 py-2 text-left text-sm text-ink">
      <span className="font-medium">This group is part of {name}, so joining adds you to the church as well.</span> Its members can see your name in the member list. You will see its announcements and prayer list. The church does not see your reading unless you share it, and you can leave it at any time.
    </p>
  );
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
    // Asked for before signing in as well: a person should see what they were invited to before making an account.
    if (user === undefined || !code) return;
    let live = true;
    setPreview(null);
    setError(null);
    call<{ code: string }, Preview>('previewInvite', { code })
      .then((p) => live && setPreview(p))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [user === undefined, uid, code, attempt]);

  const join = async () => {
    setBusy(true);
    try {
      // The backend is told what this screen said about open accountability and about the group's church, so nobody
      // comes into either without having been told.
      const told = preview?.found === true && preview.openAccountability === true;
      const toldChurch = preview?.found ? (preview.church?.id ?? null) : null;
      const r = await call<{ code: string; toldOpenAccountability: boolean; toldChurch: string | null }, JoinResult>('joinByInvite', { code, toldOpenAccountability: told, toldChurch });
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
  // Someone who has just signed up finishes that first; the invitation is kept and shown again at the end.
  else if (user && !profile) return <Navigate to="/welcome" replace />;
  else if (error && !user) {
    // Nothing could be looked up (no connection, say). The invitation still works after signing in.
    body = (
      <EmptyState emoji="👋" title="You are invited" action={<Link to="/signin?new=1" className={primaryLink}>Create an account</Link>}>
        Someone invited you to read the Bible alongside them. <Link to="/signin" className="font-medium text-accent">I already have an account</Link>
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
      <EmptyState emoji="🔗" title="This invite is no longer valid" action={user ? <Link to="/groups" className="font-medium text-accent">Go to my groups</Link> : <Link to="/" className="font-medium text-accent">See what this is about</Link>}>
        The link may have been replaced or turned off. Ask the person who sent it for a new one.
      </EmptyState>
    );
  } else {
    const isChurch = preview.kind === 'church';
    const to = isChurch ? `/churches/${preview.id}` : `/groups/${preview.id}`;
    const church = preview.church && !(index.churchIds ?? []).includes(preview.church.id) ? preview.church : null;
    const already = (isChurch ? index.churchIds : index.groupIds).includes(preview.id);
    body = (
      <Card className="mx-auto flex max-w-md flex-col items-center gap-3 py-8 text-center">
        <EmojiBadge emoji={preview.emoji} color={preview.color} size={72} />
        <p className="text-[15px] text-muted">{isChurch ? 'You are invited to join' : preview.leader ? `${preview.leader} invites you to join` : 'You are invited to join'}</p>
        <h2 className="text-xl font-semibold text-ink">{preview.name}</h2>
        {preview.description && <p className="whitespace-pre-wrap text-[15px] text-muted">{preview.description}</p>}
        <p className="text-sm text-muted">{preview.memberCount} {preview.memberCount === 1 ? 'member' : 'members'}</p>
        {!user ? (
          <>
            {preview.openAccountability && <AccountabilityJoinNotice />}
            {church && <ChurchJoinNotice name={church.name} />}
            <Link to="/signin?new=1" state={{ joining: preview.name }} className={primaryLink}>Create an account to join</Link>
            <Link to="/signin" state={{ joining: preview.name }} className="min-h-9 py-1.5 text-sm font-medium text-accent hover:underline">I already have an account</Link>
            <p className="max-w-xs text-xs text-muted">{BRAND.name} is a free app for keeping each other in the Word. No ads.</p>
          </>
        ) : already ? (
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
            {church && <ChurchJoinNotice name={church.name} />}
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
