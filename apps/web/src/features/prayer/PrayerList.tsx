/**
 * Prayer requests (§9A): the card, the composer sheet, and the list shown inside a group or a church.
 * A request document is a card that is safe to show to its audience; lists come from small index collections.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { LIMITS, findProfanity, toLocalDate, type Church, type PrayerRequest } from '@app/shared';
import { Avatar, Button, Card, Chip, EmptyState, Menu, PageSpinner, Sheet, Textarea, Toggle, cx, timeAgo, toast, toastError } from '@/components/ui';
import { call, db, errorMessage } from '@/lib/firebase';
import { tsMillis, useDocs, useMyGroups } from '@/lib/data';
import { useDoc, type WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { LinkedText } from '@/features/social/PostCard';
import { openReport } from '@/features/social/reportStore';

/** An entry in `groups/{id}/prayers`, `churches/{id}/prayers` or `users/{uid}/prayerFeed`. The doc id is the request id. */
export interface PrayerIndexEntry {
  requestId: string;
  status: PrayerRequest['status'];
  createdAt: unknown;
  groupIds: string[];
  churchIds: string[];
  friends: boolean;
  /** Only on entries in my own prayer feed. */
  mine?: boolean;
}

/**
 * Live entries of several index collections, newest first. `undefined` until every collection has answered.
 * A collection the reader may not see counts as empty.
 */
export function usePrayerIndexes(paths: string[], max = 50): WithId<PrayerIndexEntry>[] | undefined {
  const key = paths.join('|');
  const [state, setState] = useState<Record<string, WithId<PrayerIndexEntry>[]>>({});
  useEffect(() => {
    setState({});
    const subs = paths.map((p) =>
      onSnapshot(
        query(collection(db, p), orderBy('createdAt', 'desc'), limit(max)),
        (snap) => setState((s) => ({ ...s, [p]: snap.docs.map((d) => ({ ...(d.data() as PrayerIndexEntry), id: d.id })) })),
        () => setState((s) => ({ ...s, [p]: [] })),
      ),
    );
    return () => subs.forEach((u) => u());
  }, [key, max]);
  return useMemo(() => {
    if (paths.some((p) => !state[p])) return undefined;
    const byId = new Map<string, WithId<PrayerIndexEntry>>();
    // A feed entry knows whether the request is mine, so it wins over a group or church entry for the same request.
    for (const p of paths) for (const e of state[p] ?? []) if (!byId.has(e.id) || e.mine !== undefined) byId.set(e.id, e);
    return [...byId.values()].sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
  }, [state, key]);
}

/**
 * Whether I asked for this prayer. An anonymous card carries no author, so for those the answer comes from my own
 * prayer feed entry. Pass `hint` when the caller already knows (it saves a read).
 */
export function useIsMine(request: WithId<PrayerRequest> | null | undefined, hint?: boolean): boolean {
  const uid = useSession((s) => s.user?.uid);
  const direct = Boolean(request && uid && request.authorUid === uid);
  const needFeed = Boolean(request && uid && !direct && request.anonymous && hint === undefined);
  const entry = useDoc<PrayerIndexEntry>(needFeed ? doc(db, `users/${uid}/prayerFeed/${request!.id}`) : null);
  return direct || hint === true || (needFeed && entry?.mine === true);
}

const ANON_KEY = 'app.prayer.anonymous';
/** The person's standing choice to pray without their name being shown to the one who asked. */
export function prayAnonymously(): boolean {
  try {
    return localStorage.getItem(ANON_KEY) === '1';
  } catch {
    return false;
  }
}
export function setPrayAnonymously(v: boolean) {
  try {
    localStorage.setItem(ANON_KEY, v ? '1' : '0');
  } catch {
    // Private browsing: the choice simply lasts for this visit only.
  }
}

/** "I prayed": once per person per day per request. */
export function usePray(requestId: string | undefined) {
  const uid = useSession((s) => s.user?.uid);
  const timeZone = useSession((s) => s.settings.timeZone);
  const log = useDoc<{ date: string }>(uid && requestId ? doc(db, `users/${uid}/prayedLog/${requestId}`) : null);
  const [busy, setBusy] = useState(false);
  const [justPrayed, setJustPrayed] = useState(false);
  const prayedToday = justPrayed || (Boolean(log) && log!.date === toLocalDate(new Date(), timeZone));
  const pray = async (anonymous = prayAnonymously()) => {
    if (!requestId || busy) return;
    setBusy(true);
    try {
      const r = await call<{ id: string; anonymous: boolean }, { already: boolean; prayedCount?: number }>('prayFor', { id: requestId, anonymous });
      setJustPrayed(true);
      toast(r.already ? 'You have already prayed for this today. Thank you.' : 'Thank you for praying.');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { prayedToday, loading: log === undefined, busy, pray };
}

export const prayedLabel = (n: number) => (n === 1 ? 'Prayed for once' : `Prayed for ${n} times`);

interface CardProps {
  request: WithId<PrayerRequest>;
  /** Set when the caller already knows whether this is my request. */
  mine?: boolean;
  /** Set when shown inside a group, to enable leader tools for that group. */
  groupId?: string;
  /** Set when shown inside a church's prayer list, to enable admin tools for that church. */
  churchId?: string;
  /** I lead the group, or am an admin of the church, this card is shown in. */
  canModerate?: boolean;
  /** Full view (the request page): whole text, no link to itself. */
  full?: boolean;
}

/** One prayer request, as shown in every list and at the top of its own page. */
export function PrayerCard({ request, mine: mineHint, groupId, churchId, canModerate, full }: CardProps) {
  const mine = useIsMine(request, mineHint);
  const { prayedToday, loading, busy, pray } = usePray(request.id);
  const [removing, setRemoving] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const link = `/prayer/${request.id}`;
  const showAuthorLink = !request.anonymous && Boolean(request.authorUid);
  const name = request.anonymous ? 'Someone in this group' : request.authorName;

  const inGroup = Boolean(groupId && request.groupIds.includes(groupId));
  const inChurch = !inGroup && Boolean(churchId && request.churchIds.includes(churchId));

  const remove = async () => {
    setRemoveBusy(true);
    try {
      // A church admin removes it from the church; a group leader from the group.
      await call('deletePrayer', inChurch ? { id: request.id, churchId } : { id: request.id, groupId });
      toast(inChurch ? 'Removed from the church.' : 'Removed from the group.');
      setRemoving(false);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setRemoveBusy(false);
    }
  };

  const items = [
    ...(!mine && canModerate && inGroup ? [{ label: 'Remove from group', danger: true, onSelect: () => setRemoving(true) }] : []),
    ...(!mine && canModerate && inChurch ? [{ label: 'Remove', danger: true, onSelect: () => setRemoving(true) }] : []),
    ...(!mine ? [{ label: 'Report', onSelect: () => openReport({ targetType: 'prayer', targetPath: `prayerRequests/${request.id}`, groupId }) }] : []),
  ];

  const head = (
    <>
      <span className="block truncate font-semibold text-ink">{name}</span>
    </>
  );

  return (
    <Card className="space-y-3">
      <div className="flex items-center gap-3">
        {showAuthorLink ? (
          <Link to={`/u/${request.authorUid}`} aria-label={name}>
            <Avatar name={name} photo={request.authorPhoto} />
          </Link>
        ) : (
          <span aria-hidden className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-lg">🙏</span>
        )}
        <div className="min-w-0 flex-1">
          {showAuthorLink ? <Link to={`/u/${request.authorUid}`} className="block hover:underline">{head}</Link> : head}
          <p className="text-xs text-muted">
            {timeAgo(tsMillis(request.createdAt))}
            {mine && ' · Your request'}
            {mine && request.anonymous && ' (posted anonymously)'}
            {request.status === 'archived' && ' · Archived'}
          </p>
        </div>
        {request.status === 'answered' && <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-gold">🙌 Answered</span>}
        {items.length > 0 && <Menu label="Request options" items={items} />}
      </div>

      {full ? (
        <LinkedText text={request.text} className="text-[15px] leading-relaxed text-ink" />
      ) : (
        <Link to={link} className="block">
          <p className="line-clamp-6 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{request.text}</p>
        </Link>
      )}

      {request.status === 'answered' && request.answeredNote && (
        <div className="rounded-xl bg-accent-soft p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-gold">How it was answered</p>
          <LinkedText text={request.answeredNote} className="mt-1 text-[15px] text-ink" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
        <Button size="sm" variant={prayedToday ? 'secondary' : 'primary'} busy={busy} disabled={loading || prayedToday} onClick={() => void pray()}>
          {prayedToday ? '✓ Prayed today' : '🙏 I prayed'}
        </Button>
        <span className={cx('text-sm text-muted', !request.prayedCount && 'sr-only')}>{request.prayedCount ? prayedLabel(request.prayedCount) : 'Not prayed for yet'}</span>
        {!full && (
          <Link to={link} className="ml-auto shrink-0 text-sm text-muted hover:text-accent">
            {request.commentCount ? `${request.commentCount} ${request.commentCount === 1 ? 'comment' : 'comments'}` : 'Open'}
          </Link>
        )}
      </div>

      <Sheet
        open={removing}
        onClose={() => setRemoving(false)}
        title="Remove this request?"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setRemoving(false)}>Keep it</Button>
            <Button variant="danger" block busy={removeBusy} onClick={remove}>Remove</Button>
          </div>
        }
      >
        <p className="text-[15px] text-ink">This takes the request out of the {inChurch ? 'church' : 'group'}. If it was not shared anywhere else, it is deleted. The person who asked is not notified.</p>
      </Sheet>
    </Card>
  );
}

interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Start with this group chosen. */
  groupId?: string;
  /** Start with this church chosen. */
  churchId?: string;
  /** When set, the sheet edits this request (text and audience) instead of creating one. */
  editing?: WithId<PrayerRequest>;
  onSaved?: (id: string) => void;
}

/** Composer for a prayer request; also edits one. */
export function PrayerSheet({ open, onClose, groupId, churchId, editing, onSaved }: SheetProps) {
  const groups = useMyGroups();
  const index = useSession((s) => s.memberIndex);
  const churchIds = index.churchIds ?? [];
  const churchDocs = useDocs<Church>(open ? churchIds.map((c) => `churches/${c}`) : []);
  const churches = churchIds.map((c) => churchDocs[`churches/${c}`]).filter((c): c is WithId<Church> => Boolean(c));

  const [text, setText] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [chosenChurches, setChosenChurches] = useState<string[]>([]);
  const [friends, setFriends] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warned, setWarned] = useState(false);

  useEffect(() => {
    if (!open) return;
    setText(editing?.text ?? '');
    setGroupIds(editing ? editing.groupIds.filter((g) => index.groupIds.includes(g)) : groupId ? [groupId] : []);
    setChosenChurches(editing ? editing.churchIds.filter((c) => churchIds.includes(c)) : churchId ? [churchId] : []);
    setFriends(editing?.friends ?? false);
    setAnonymous(editing?.anonymous ?? false);
    setWarned(false);
  }, [open, editing?.id]);

  // An anonymous request can only go to groups: friends and churches are tied to who you are.
  const fixedAnonymous = Boolean(editing?.anonymous);
  const groupsOnly = groupIds.length > 0 && !chosenChurches.length && !friends;
  const isAnonymous = fixedAnonymous || (anonymous && groupsOnly);
  const hasAudience = groupIds.length > 0 || chosenChurches.length > 0 || friends;
  const body = text.trim();
  const nowhere = !groups.length && !churches.length && !index.friendCount;
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const send = async () => {
    if (!body || !hasAudience) return;
    if (findProfanity(body).length && !warned) {
      setWarned(true);
      return toast('That includes a word some may find hurtful. Share again if you are sure.');
    }
    const audience = { groupIds, churchIds: isAnonymous ? [] : chosenChurches, friends: isAnonymous ? false : friends };
    setBusy(true);
    try {
      if (editing) {
        await call('updatePrayer', { id: editing.id, text: body, audience });
        toast('Saved.');
        onSaved?.(editing.id);
      } else {
        const r = await call<unknown, { id: string }>('createPrayer', { text: body, audience, anonymous: isAnonymous });
        toast('Your request is shared.');
        onSaved?.(r.id);
      }
      onClose();
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={editing ? 'Edit request' : 'Ask for prayer'} footer={<Button block busy={busy} disabled={!body || !hasAudience} onClick={send}>{editing ? 'Save' : 'Share request'}</Button>}>
      <div className="space-y-4">
        <div>
          <Textarea aria-label="What can people pray for?" placeholder="What can people pray for?" rows={5} maxLength={LIMITS.prayerTextMax} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="mt-1 text-right text-xs text-muted">{text.length.toLocaleString()} / {LIMITS.prayerTextMax.toLocaleString()}</p>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-ink">Share with</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Share with">
            {groups.map((g) => (
              <Chip key={g.id} active={groupIds.includes(g.id)} onClick={() => setGroupIds(toggle(groupIds, g.id))}>
                {g.emoji} {g.name}
              </Chip>
            ))}
            {!fixedAnonymous &&
              churches.map((c) => (
                <Chip key={c.id} active={chosenChurches.includes(c.id)} onClick={() => setChosenChurches(toggle(chosenChurches, c.id))}>
                  {c.emoji} {c.name}
                </Chip>
              ))}
            {!fixedAnonymous && index.friendCount > 0 && (
              <Chip active={friends} onClick={() => setFriends(!friends)}>
                👋 Friends
              </Chip>
            )}
          </div>
          {nowhere ? (
            <p className="mt-2 text-xs text-muted">
              A request is shared with a group, your church, or your friends. <Link to="/groups" className="font-medium text-accent">Join or start a group</Link>, or keep it on your own prayer list for now.
            </p>
          ) : (
            !hasAudience && <p className="mt-2 text-xs text-muted">Choose at least one. For something only you should see, use your own prayer list instead.</p>
          )}
        </div>

        {fixedAnonymous ? (
          <p className="rounded-xl bg-accent-soft p-3 text-xs text-muted">This request was posted anonymously, so it can only be shared with groups. Group leaders can still see who posted it, for safety.</p>
        ) : (
          !editing && (
            <div>
              <Toggle
                label="Post anonymously"
                description={groupsOnly ? 'Members will see “Someone in this group” instead of your name.' : 'Available when you share with groups only.'}
                checked={isAnonymous}
                disabled={!groupsOnly}
                onChange={setAnonymous}
              />
              {isAnonymous && <p className="text-xs text-muted">Group leaders can still see who posted an anonymous request, for safety. Comments you write under it will show your name.</p>}
            </div>
          )
        )}
      </div>
    </Sheet>
  );
}

/** Button that opens the composer, optionally with a group or church already chosen. */
export function NewPrayerButton({ groupId, churchId, label = 'Ask for prayer' }: { groupId?: string; churchId?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>{label}</Button>
      <PrayerSheet open={open} onClose={() => setOpen(false)} groupId={groupId} churchId={churchId} />
    </>
  );
}

/** Splits index entries into the cards that have loaded, by status, and says whether any are still loading. */
export function usePrayerCards(entries: WithId<PrayerIndexEntry>[] | undefined) {
  const ids = (entries ?? []).map((e) => e.id);
  const docs = useDocs<PrayerRequest>(ids.map((id) => `prayerRequests/${id}`));
  return useMemo(() => {
    const cards: { request: WithId<PrayerRequest>; entry: WithId<PrayerIndexEntry> }[] = [];
    let loading = entries === undefined;
    for (const entry of entries ?? []) {
      const request = docs[`prayerRequests/${entry.id}`];
      if (request === undefined) loading = true;
      else if (request) cards.push({ request, entry });
    }
    return { cards, loading };
  }, [entries, docs]);
}

/** The requests shared with one group or one church: open ones first, answered ones tucked away below. */
export function PrayerRequestList({ source, canModerate }: { source: { kind: 'group' | 'church'; id: string }; canModerate?: boolean }) {
  const path = `${source.kind === 'group' ? 'groups' : 'churches'}/${source.id}/prayers`;
  const entries = usePrayerIndexes([path]);
  const { cards, loading } = usePrayerCards(entries);
  const groupId = source.kind === 'group' ? source.id : undefined;
  const churchId = source.kind === 'church' ? source.id : undefined;
  const active = cards.filter((c) => c.request.status === 'active');
  const answered = cards.filter((c) => c.request.status === 'answered');

  if (loading && !cards.length) return <PageSpinner />;
  if (!active.length && !answered.length) {
    return (
      <EmptyState emoji="🙏" title="No prayer requests yet" action={<NewPrayerButton groupId={groupId} churchId={churchId} />}>
        {source.kind === 'group' ? 'Ask your group to pray with you. Requests shared here are seen only by its members.' : 'Ask your church family to pray with you. Requests shared here are seen only by its members.'}
      </EmptyState>
    );
  }
  return (
    <div className="space-y-3">
      {!active.length && <p className="py-4 text-center text-sm text-muted">No open requests right now.</p>}
      {active.map(({ request }) => (
        <PrayerCard key={request.id} request={request} groupId={groupId} churchId={churchId} canModerate={canModerate} />
      ))}
      {answered.length > 0 && (
        <details className="pt-2">
          <summary className="flex min-h-9 cursor-pointer items-center text-xs font-semibold uppercase tracking-wider text-muted">Answered ({answered.length})</summary>
          <div className="mt-2 space-y-3">
            {answered.map(({ request }) => (
              <PrayerCard key={request.id} request={request} groupId={groupId} churchId={churchId} canModerate={canModerate} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
