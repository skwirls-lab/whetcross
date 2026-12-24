import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LIMITS, toLocalDate, type GroupDay } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, Field, Input, PageSpinner, SectionTitle, Sheet, Textarea, Toggle, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, errorMessage } from '@/lib/firebase';
import { useDocs, useMyGroups } from '@/lib/data';
import { deviceTimeZone, useSession } from '@/lib/session';
import { ColorPicker, EmojiPicker, TimeZoneSelect } from './GroupPage';

/** Accepts a bare invite code or a whole invite link and returns the code. */
export function parseInviteCode(input: string): string | null {
  const text = input.trim();
  const fromLink = /\/join\/([\w-]+)/.exec(text)?.[1];
  const code = fromLink ?? text;
  return /^[\w-]{4,40}$/.test(code) ? code : null;
}

/** "Join with a code or link": hands off to the join screen, which shows what the invite is for. */
export function JoinCodeForm({ what }: { what: string }) {
  const nav = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const code = parseInviteCode(value);
        if (!code) return setError('That does not look like an invite code or link.');
        nav(`/join/${code}`);
      }}
    >
      <Field label={`Join ${what} with a code or link`} error={error}>
        {(id) => (
          <div className="flex gap-2">
            <Input
              id={id}
              value={value}
              placeholder="Paste an invite link or code"
              autoCapitalize="none"
              autoCorrect="off"
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
            />
            <Button type="submit" variant="secondary" disabled={!value.trim()}>Join</Button>
          </div>
        )}
      </Field>
    </form>
  );
}

export default function GroupsPage() {
  const ids = useSession((s) => s.memberIndex.groupIds);
  const groups = useMyGroups();
  const [creating, setCreating] = useState<false | 'group' | 'partner'>(false);
  // "Invite a partner" on Home leads here with the sheet already set up for two people.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get('new') !== 'partner') return;
    setCreating('partner');
    setParams({}, { replace: true });
  }, [params]);
  const now = new Date();
  const dayPath = (g: { id: string; timeZone: string }) => `groups/${g.id}/days/${toLocalDate(now, g.timeZone)}`;
  const days = useDocs<GroupDay>(groups.map(dayPath));
  const loading = ids.length > 0 && groups.length === 0;

  return (
    <>
      <PageHeader title="Groups" actions={<Button size="sm" onClick={() => setCreating('group')}>New group</Button>} />
      <Page>
        {loading ? (
          <PageSpinner />
        ) : groups.length === 0 ? (
          <EmptyState emoji="👥" title="Read alongside others" action={<Button onClick={() => setCreating('group')}>Start a group</Button>}>
            A group is a few people who encourage one another to stay in the Word. Progress is shared: the group grows when more of you show up, and no one is ranked. Start one, or join with an invite link.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {groups.map((g) => {
              const day = days[dayPath(g)];
              const active = day?.activeCount ?? 0;
              const of = day?.memberCount ?? g.memberCount;
              return (
                <li key={g.id}>
                  <Link to={`/groups/${g.id}`} className="block rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                    <Card className="flex items-center gap-3 hover:bg-raised">
                      <EmojiBadge emoji={g.emoji} color={g.color} size={48} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-ink">{g.name}</p>
                        <p className="truncate text-sm text-muted">Level {g.level} · {active} of {of} read today</p>
                      </div>
                      <span aria-hidden className="text-muted">›</span>
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <SectionTitle>Have an invite?</SectionTitle>
        <Card>
          <JoinCodeForm what="a group" />
        </Card>

        <SectionTitle>Churches</SectionTitle>
        <Link to="/churches" className="block rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
          <Card className="flex items-center gap-3 hover:bg-raised">
            <EmojiBadge emoji="⛪" color="stone" size={48} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">My churches</p>
              <p className="text-sm text-muted">Announcements, a church-wide prayer list, and a directory of its groups.</p>
            </div>
            <span aria-hidden className="text-muted">›</span>
          </Card>
        </Link>
      </Page>
      <CreateGroupSheet mode={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CreateGroupSheet({ mode, onClose }: { mode: false | 'group' | 'partner'; onClose: () => void }) {
  const partner = mode === 'partner';
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [emoji, setEmoji] = useState('📖');
  const [color, setColor] = useState('amber');
  const [timeZone, setTimeZone] = useState(deviceTimeZone());
  const [openAccountability, setOpenAccountability] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!mode) return;
    setEmoji(partner ? '🤝' : '📖');
    setOpenAccountability(partner);
  }, [mode]);

  const create = async () => {
    setBusy(true);
    try {
      const r = await call<unknown, { id: string }>('createGroup', { name: name.trim(), description: description.trim(), emoji, color, timeZone, openAccountability });
      toast('Group created. Share the invite link to bring others in.');
      onClose();
      nav(`/groups/${r.id}?tab=settings`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={Boolean(mode)} onClose={onClose} title={partner ? 'Start with a partner' : 'Start a group'} footer={<Button block busy={busy} disabled={name.trim().length < 2} onClick={create}>{partner ? 'Create and get the link' : 'Create group'}</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{partner ? 'This makes a private group for the two of you. Next you get a link to send; more people can join later if you like.' : `Groups are private. People join only with your invite link, up to ${LIMITS.groupMembersMax} members.`}</p>
        <Field label="Name">
          {(id) => <Input id={id} value={name} maxLength={LIMITS.groupNameMax} placeholder={partner ? 'Ruth and Sam' : 'Tuesday night group'} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {/* For two people a name is enough; the rest can be set later in the group's settings. */}
        {!partner && (
          <>
            <Field label="Description (optional)">
              {(id) => <Textarea id={id} value={description} maxLength={LIMITS.descriptionMax} onChange={(e) => setDescription(e.target.value)} />}
            </Field>
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink">Emoji</p>
              <EmojiPicker value={emoji} onChange={setEmoji} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink">Color</p>
              <ColorPicker value={color} onChange={setColor} />
            </div>
            <Field label="Time zone" hint="Decides when the group's day starts and ends.">
              {(id) => <TimeZoneSelect id={id} value={timeZone} onChange={setTimeZone} />}
            </Field>
          </>
        )}
        <Toggle
          checked={openAccountability}
          onChange={setOpenAccountability}
          label="Open accountability"
          description="For accountability partners. Every member sees every member’s daily reading: whether they read, how long, and how many chapters, shared or not. Notes and unshared passages stay private. People are told before they join, and only you, the owner, can change it later."
        />
      </div>
    </Sheet>
  );
}
