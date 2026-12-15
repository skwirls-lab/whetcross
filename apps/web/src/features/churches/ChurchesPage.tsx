import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LIMITS, type Church } from '@app/shared';
import { Button, Card, EmojiBadge, EmptyState, Field, Input, PageSpinner, SectionTitle, Sheet, Textarea, toast, toastError } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { call, errorMessage } from '@/lib/firebase';
import { useDocs } from '@/lib/data';
import type { WithId } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { ColorPicker, EmojiPicker } from '@/features/groups/GroupPage';
import { JoinCodeForm } from '@/features/groups/GroupsPage';

export default function ChurchesPage() {
  const ids = useSession((s) => s.memberIndex.churchIds);
  const docs = useDocs<Church>(ids.map((c) => `churches/${c}`));
  const churches = ids.map((c) => docs[`churches/${c}`]).filter((c): c is WithId<Church> => Boolean(c));
  const loading = ids.some((c) => docs[`churches/${c}`] === undefined);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader title="Churches" back="/groups" actions={<Button size="sm" onClick={() => setCreating(true)}>New church</Button>} />
      <Page>
        {loading && !churches.length ? (
          <PageSpinner />
        ) : churches.length === 0 ? (
          <EmptyState emoji="⛪" title="Gather your church" action={<Button onClick={() => setCreating(true)}>Add your church</Button>}>
            A church brings its groups together: announcements, a church-wide prayer list, shared plans, and a directory of groups people can ask to join. Join yours with an invite link, or add it.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {churches.map((c) => (
              <li key={c.id}>
                <Link to={`/churches/${c.id}`} className="block rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                  <Card className="flex items-center gap-3 hover:bg-raised">
                    <EmojiBadge emoji={c.emoji} color={c.color} size={48} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">
                        {c.name}
                        {c.verified && <span className="ml-1.5 text-xs font-medium text-good">✓ Verified</span>}
                      </p>
                      <p className="truncate text-sm text-muted">
                        {c.city ? `${c.city} · ` : ''}
                        {c.memberCount} {c.memberCount === 1 ? 'member' : 'members'} · {c.groupCount} {c.groupCount === 1 ? 'group' : 'groups'}
                      </p>
                    </div>
                    <span aria-hidden className="text-muted">›</span>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <SectionTitle>Have an invite?</SectionTitle>
        <Card>
          <JoinCodeForm what="a church" />
        </Card>
      </Page>
      <CreateChurchSheet open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CreateChurchSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [description, setDescription] = useState('');
  const [statementOfFaith, setStatement] = useState('');
  const [emoji, setEmoji] = useState('⛪');
  const [color, setColor] = useState('stone');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const r = await call<unknown, { id: string }>('createChurch', { name: name.trim(), city: city.trim(), description: description.trim(), statementOfFaith: statementOfFaith.trim(), emoji, color });
      toast('Church created. Share the invite link to bring people in.');
      onClose();
      nav(`/churches/${r.id}?tab=settings`);
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Add your church" footer={<Button block busy={busy} disabled={name.trim().length < 2} onClick={create}>Create church</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">You will be its first admin. People join with your invite link, and groups link to it when an admin approves.</p>
        <Field label="Name">
          {(id) => <Input id={id} value={name} maxLength={LIMITS.groupNameMax} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="City or region (optional)">
          {(id) => <Input id={id} value={city} maxLength={80} onChange={(e) => setCity(e.target.value)} />}
        </Field>
        <Field label="Description (optional)">
          {(id) => <Textarea id={id} value={description} maxLength={LIMITS.descriptionMax} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <Field label="Statement of faith (optional)" hint="You can add or change this later.">
          {(id) => <Textarea id={id} rows={5} value={statementOfFaith} maxLength={8000} onChange={(e) => setStatement(e.target.value)} />}
        </Field>
        <div className="space-y-1">
          <p className="text-sm font-medium text-ink">Emoji</p>
          <EmojiPicker value={emoji} onChange={setEmoji} extra="⛪" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-ink">Color</p>
          <ColorPicker value={color} onChange={setColor} />
        </div>
      </div>
    </Sheet>
  );
}
