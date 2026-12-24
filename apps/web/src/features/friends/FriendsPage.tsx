import { useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, query, where } from 'firebase/firestore';
import type { FriendRequest, Friendship } from '@app/shared';
import { Avatar, Button, Card, EmptyState, Input, PageSpinner, SectionTitle, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { useProfile } from '@/lib/data';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';

function FriendRow({ uid }: { uid: string }) {
  const p = useProfile(uid);
  if (!p) return null;
  return (
    <li>
      <Link to={`/u/${uid}`} className="flex items-center gap-3 px-4 py-3 hover:bg-raised">
        <Avatar name={p.displayName} photo={p.photoURL} />
        <span className="min-w-0">
          <span className="block truncate font-medium text-ink">{p.displayName}</span>
          <span className="block text-sm text-muted">@{p.username}</span>
        </span>
      </Link>
    </li>
  );
}

export default function FriendsPage() {
  const user = useSession((s) => s.user)!;
  const profile = useSession((s) => s.profile)!;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ uid: string; displayName: string; username: string; photoURL: string | null } | null | undefined>(undefined);
  const friendships = useQuery<Friendship>(query(collection(db, 'friendships'), where('uids', 'array-contains', user.uid)), `friends:${user.uid}`);
  const incoming = useQuery<FriendRequest>(query(collection(db, 'friendRequests'), where('to', '==', user.uid)), `fr-in:${user.uid}`);
  const outgoing = useQuery<FriendRequest>(query(collection(db, 'friendRequests'), where('from', '==', user.uid)), `fr-out:${user.uid}`);
  const link = `${location.origin}/u/${user.uid}`;

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const search = () =>
    run(async () => {
      const r = await call<{ username: string }, { user: typeof found }>('findUser', { username: name.trim().replace(/^@/, '') });
      setFound(r.user ?? null);
    });
  const shareLink = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Add me as a friend', url: link });
      else {
        await navigator.clipboard.writeText(link);
        toast('Link copied.');
      }
    } catch {
      /* dismissed */
    }
  };

  return (
    <>
      <PageHeader title="Friends" back />
      <Page className="space-y-6">
        <Card className="space-y-3">
          <p className="text-sm text-muted">Friends see only what you choose to share with friends. Being friends is always mutual.</p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <Input aria-label="Find by username" placeholder="Find by username" value={name} autoCapitalize="none" autoCorrect="off" onChange={(e) => setName(e.target.value)} />
            <Button type="submit" busy={busy} disabled={name.trim().length < 3}>Find</Button>
          </form>
          {found === null && <p className="text-sm text-muted">No one found with that username. They may have chosen not to be findable; ask them for their link instead.</p>}
          {found && (
            <div className="flex items-center gap-3">
              <Avatar name={found.displayName} photo={found.photoURL} />
              <Link to={`/u/${found.uid}`} className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{found.displayName}</span>
                <span className="block text-sm text-muted">@{found.username}</span>
              </Link>
              <Button size="sm" busy={busy} onClick={() => run(() => call('sendFriendRequest', { uid: found.uid }), 'Request sent.')}>Add friend</Button>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <p className="min-w-0 text-sm text-muted">Or send your link. You are <span className="font-medium text-ink">@{profile.username}</span>.</p>
            <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={shareLink}>Share my link</Button>
          </div>
        </Card>

        {(incoming?.length ?? 0) > 0 && (
          <section>
            <SectionTitle>Requests</SectionTitle>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {incoming!.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                  <Avatar name={r.fromName} photo={r.fromPhoto} />
                  <Link to={`/u/${r.from}`} className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{r.fromName}</span>
                    <span className="block text-sm text-muted">@{r.fromUsername}</span>
                  </Link>
                  <Button size="sm" busy={busy} onClick={() => run(() => call('respondFriendRequest', { from: r.from, accept: true }), 'You are now friends.')}>Accept</Button>
                  <Button size="sm" variant="ghost" onClick={() => run(() => call('respondFriendRequest', { from: r.from, accept: false }))}>Decline</Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(outgoing?.length ?? 0) > 0 && (
          <section>
            <SectionTitle>Waiting for a reply</SectionTitle>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {outgoing!.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <Link to={`/u/${r.to}`} className="text-[15px] font-medium text-ink hover:underline">View profile</Link>
                  <Button size="sm" variant="ghost" onClick={() => run(() => call('cancelFriendRequest', { to: r.to }))}>Cancel request</Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <SectionTitle>Your friends</SectionTitle>
          {!friendships ? (
            <PageSpinner />
          ) : !friendships.length ? (
            <EmptyState emoji="👋" title="No friends added yet">Add someone you would like to encourage and be encouraged by.</EmptyState>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {friendships.map((f) => (
                <FriendRow key={f.id} uid={f.uids.find((u) => u !== user.uid) ?? ''} />
              ))}
            </ul>
          )}
        </section>
      </Page>
    </>
  );
}
