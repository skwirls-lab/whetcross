import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { addDoc, collection, doc, limit, orderBy, query, serverTimestamp, where } from 'firebase/firestore';
import { LIMITS, type GroupMember, type PrayerListItem, type PrayerRequest } from '@app/shared';
import { Avatar, Button, Card, EmptyState, PageSpinner, SectionTitle, Sheet, Textarea, Toggle, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, db, errorMessage } from '@/lib/firebase';
import { useDocs, useMyGroups } from '@/lib/data';
import { useDoc, useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Comments } from '@/features/social/Comments';
import { openReport } from '@/features/social/reportStore';
import { PrayerCard, PrayerSheet, prayAnonymously, setPrayAnonymously, useIsMine } from './PrayerList';

interface Prayed {
  uid: string | null;
  name: string | null;
  photoURL: string | null;
  date: string;
}

type Confirm = { kind: 'delete' } | { kind: 'remove'; groupId: string } | { kind: 'reveal'; groupId: string } | null;

export default function PrayerDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const user = useSession((s) => s.user);
  const admin = useSession((s) => s.admin);
  const myGroupIds = useSession((s) => s.memberIndex.groupIds);
  const uid = user?.uid;
  const request = useDoc<PrayerRequest & { archiveWarnedAt?: unknown }>(id ? doc(db, 'prayerRequests', id) : null);
  const mine = useIsMine(request);
  const groups = useMyGroups();

  // Which of the groups this was shared with I help lead.
  const sharedGroups = useMemo(() => (request?.groupIds ?? []).filter((g) => myGroupIds.includes(g)), [request?.groupIds, myGroupIds]);
  const memberships = useDocs<GroupMember>(uid ? sharedGroups.map((g) => `groups/${g}/members/${uid}`) : []);
  const ledGroups = admin ? (request?.groupIds ?? []) : sharedGroups.filter((g) => ['owner', 'leader'].includes(memberships[`groups/${g}/members/${uid}`]?.role ?? ''));
  const groupName = (g: string) => groups.find((x) => x.id === g)?.name ?? 'this group';

  const prayed = useQuery<Prayed>(mine && id ? query(collection(db, `prayerRequests/${id}/prayed`), orderBy('createdAt', 'desc'), limit(200)) : null, `prayed:${id}:${mine}`);
  const onList = useQuery<PrayerListItem>(uid && id ? query(collection(db, `users/${uid}/prayerList`), where('requestId', '==', id), limit(1)) : null, `onList:${uid}:${id}`);

  const [anon, setAnon] = useState(prayAnonymously);
  const [editing, setEditing] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [note, setNote] = useState('');
  const [celebrate, setCelebrate] = useState(true);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<{ uid: string | null; displayName: string; username: string } | null>(null);

  if (request === undefined) {
    return (
      <>
        <PageHeader title="Prayer request" back />
        <PageSpinner />
      </>
    );
  }
  if (!request) {
    return (
      <>
        <PageHeader title="Prayer request" back />
        <Page>
          <EmptyState emoji="🙏" title="This request is not available" action={<Link to="/prayer" className="font-medium text-accent">Go to prayer</Link>}>
            It may have been removed, or it is no longer shared with you.
          </EmptyState>
        </Page>
      </>
    );
  }

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
      return true;
    } catch (e) {
      toastError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addToList = () =>
    run(() => addDoc(collection(db, `users/${uid}/prayerList`), { text: request.text.slice(0, LIMITS.prayerTextMax), requestId: id, remind: 'none', done: false, createdAt: serverTimestamp() }), 'Added to your prayer list.');

  const markAnswered = async () => {
    if (await run(() => call('markPrayerAnswered', { id, note: note.trim(), celebrate: canCelebrate && celebrate }), 'Praise God. Marked as answered.')) setAnswering(false);
  };

  const doConfirm = async () => {
    if (!confirm) return;
    if (confirm.kind === 'delete') {
      if (await run(() => call('deletePrayer', { id }), 'Request deleted.')) nav('/prayer', { replace: true });
    } else if (confirm.kind === 'remove') {
      const only = request.groupIds.length === 1 && !request.churchIds.length && !request.friends;
      if (await run(() => call('deletePrayer', { id, groupId: confirm.groupId }), 'Removed from the group.')) {
        setConfirm(null);
        if (only || admin) nav(-1);
      }
    } else {
      const ok = await run(async () => setRevealed(await call<unknown, { uid: string | null; displayName: string; username: string }>('revealPrayerAuthor', { id, groupId: confirm.groupId })));
      if (ok) setConfirm(null);
    }
  };

  // The backend only posts a celebration for named requests shared with a group or friends.
  const canCelebrate = !request.anonymous && (request.groupIds.length > 0 || request.friends);
  const named = new Map<string, Prayed>();
  for (const p of prayed ?? []) if (p.uid && p.uid !== uid && !named.has(p.uid)) named.set(p.uid, p);
  const anonymousCount = (prayed ?? []).filter((p) => !p.uid).length;
  const audience = [...request.groupIds.map(groupName).map((n) => (n === 'this group' ? 'a group' : n)), ...(request.churchIds.length ? ['your church'] : []), ...(request.friends ? ['your friends'] : [])];

  return (
    <>
      <PageHeader title="Prayer request" back />
      <Page className="space-y-4">
        <PrayerCard request={request} mine={mine} full groupId={sharedGroups[0]} />

        {!mine && (
          <Toggle
            label="Pray anonymously"
            description="The person who asked sees that someone prayed, but not your name."
            checked={anon}
            onChange={(v) => {
              setAnon(v);
              setPrayAnonymously(v);
            }}
          />
        )}

        <div className="flex flex-wrap gap-2">
          {onList?.length ? (
            <Link to="/prayer?tab=list" className="inline-flex h-10 items-center rounded-full px-4 text-[15px] font-medium text-accent hover:bg-accent-soft">✓ On your prayer list</Link>
          ) : (
            <Button variant="secondary" disabled={onList === undefined || busy} onClick={addToList}>＋ Add to my list</Button>
          )}
          {!mine && <Button variant="ghost" onClick={() => openReport({ targetType: 'prayer', targetPath: `prayerRequests/${id}`, groupId: sharedGroups[0] })}>Report</Button>}
        </div>

        {mine && (
          <Card className="space-y-3">
            <p className="text-sm text-muted">
              {audience.length ? `Shared with ${audience.join(', ')}.` : 'Not shared with anyone right now.'}
              {request.anonymous && ' Posted anonymously: members do not see your name, though group leaders can for safety.'}
            </p>
            {request.status === 'archived' && <p className="text-sm text-ink">This request was archived after a quiet stretch. Reopen it if you are still praying about it.</p>}
            {request.status === 'active' && Boolean(request.archiveWarnedAt) && <p className="text-sm text-ink">This request has been quiet for a while and will be archived soon. Keep it open if you are still praying about it.</p>}
            <div className="flex flex-wrap gap-2">
              {request.status !== 'answered' && (
                <Button
                  onClick={() => {
                    setNote('');
                    setCelebrate(true);
                    setAnswering(true);
                  }}
                >
                  🙌 Mark answered
                </Button>
              )}
              {request.status !== 'answered' && (
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => call('updatePrayer', { id, renew: true }), request.status === 'archived' ? 'Reopened.' : `Kept open for another ${LIMITS.prayerArchiveDays} days.`)}>
                  {request.status === 'archived' ? 'Reopen' : 'Keep open'}
                </Button>
              )}
              <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>
              <Button variant="ghost" className="text-danger" onClick={() => setConfirm({ kind: 'delete' })}>Delete</Button>
            </div>
            {request.status === 'active' && <p className="text-xs text-muted">Requests are archived after {LIMITS.prayerArchiveDays} days without activity. You will be asked first.</p>}
          </Card>
        )}

        {mine && (
          <section aria-label="Who prayed">
            <SectionTitle>Who prayed</SectionTitle>
            {prayed === undefined ? (
              <PageSpinner />
            ) : !named.size && !anonymousCount ? (
              <p className="text-sm text-muted">When someone prays for this, you will see it here.</p>
            ) : (
              <>
                <ul className="flex flex-wrap gap-x-4 gap-y-2">
                  {[...named.values()].map((p) => (
                    <li key={p.uid}>
                      <Link to={`/u/${p.uid}`} className="flex min-h-9 items-center gap-2 text-sm font-medium text-ink hover:underline">
                        <Avatar name={p.name ?? ''} photo={p.photoURL} size={28} />
                        {p.name}
                      </Link>
                    </li>
                  ))}
                </ul>
                {anonymousCount > 0 && <p className="mt-2 text-sm text-muted">{named.size ? 'And prayed' : 'Prayed'} for anonymously {anonymousCount === 1 ? 'once' : `${anonymousCount} times`}.</p>}
              </>
            )}
          </section>
        )}

        {!mine && (admin || ledGroups.length > 0) && (
          <Card className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">{admin ? 'Admin tools' : 'Leader tools'}</p>
            <div className="flex flex-wrap gap-2">
              {admin ? (
                <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: 'delete' })}>Delete request</Button>
              ) : (
                ledGroups.map((g) => (
                  <Button key={g} size="sm" variant="secondary" onClick={() => setConfirm({ kind: 'remove', groupId: g })}>Remove from {groupName(g)}</Button>
                ))
              )}
              {request.anonymous && ledGroups.length > 0 && <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'reveal', groupId: ledGroups[0]! })}>See who posted this</Button>}
            </div>
          </Card>
        )}

        <section aria-label="Comments">
          <SectionTitle>Comments</SectionTitle>
          {mine && request.anonymous && <p className="mb-3 rounded-xl bg-accent-soft p-3 text-xs text-muted">You posted this anonymously, but comments always show the name of the person who wrote them. Commenting here would show yours.</p>}
          <Comments parentPath={`prayerRequests/${id}`} canModerate={ledGroups.length > 0} placeholder="Add an encouragement" emptyText="No comments yet. A word of encouragement goes a long way." />
        </section>
      </Page>

      <PrayerSheet open={editing} onClose={() => setEditing(false)} editing={request} />

      <Sheet open={answering} onClose={() => setAnswering(false)} title="Mark as answered" footer={<Button block busy={busy} onClick={markAnswered}>Mark answered</Button>}>
        <div className="space-y-3">
          <Textarea aria-label="How was it answered? (optional)" placeholder="How was it answered? (optional)" rows={4} maxLength={LIMITS.prayerTextMax} value={note} onChange={(e) => setNote(e.target.value)} />
          {canCelebrate ? (
            <Toggle label="Share a celebration post" description="Lets the same groups and friends rejoice with you. Your note becomes the post." checked={celebrate} onChange={setCelebrate} />
          ) : (
            <p className="text-xs text-muted">{request.anonymous ? 'Because this request is anonymous, no celebration post is made. People who see the request will see it was answered.' : 'People who see the request will see it was answered.'}</p>
          )}
          <p className="text-xs text-muted">Everyone who prayed is told that this prayer was answered.</p>
        </div>
      </Sheet>

      <Sheet
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'delete' ? 'Delete this request?' : confirm?.kind === 'remove' ? 'Remove this request?' : 'See who posted this?'}
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant={confirm?.kind === 'reveal' ? 'primary' : 'danger'} block busy={busy} onClick={doConfirm}>
              {confirm?.kind === 'delete' ? 'Delete' : confirm?.kind === 'remove' ? 'Remove' : 'Show me'}
            </Button>
          </div>
        }
      >
        <p className="text-[15px] text-ink">
          {confirm?.kind === 'delete' && 'The request, its comments, and the record of who prayed are deleted for everyone. This cannot be undone.'}
          {confirm?.kind === 'remove' && `This takes the request out of ${groupName(confirm.groupId)}. If it was not shared anywhere else, it is deleted. The person who asked is not notified.`}
          {confirm?.kind === 'reveal' && 'This person chose to ask anonymously. Look only if you need to for their safety or the group’s, and keep what you learn to yourself. Each look is recorded.'}
        </p>
      </Sheet>

      <Sheet open={Boolean(revealed)} onClose={() => setRevealed(null)} title="Posted by" footer={<Button block onClick={() => setRevealed(null)}>Done</Button>}>
        {revealed && (
          <div className="space-y-3">
            <p className="text-lg font-semibold text-ink">{revealed.displayName}</p>
            {revealed.username && <p className="-mt-2 text-sm text-muted">@{revealed.username}</p>}
            {revealed.uid && <Link to={`/u/${revealed.uid}`} className="inline-flex min-h-9 items-center text-sm font-medium text-accent hover:underline">View profile</Link>}
            <p className="text-xs text-muted">Shown to you for moderation only. Please do not share it with the group.</p>
          </div>
        )}
      </Sheet>
    </>
  );
}
