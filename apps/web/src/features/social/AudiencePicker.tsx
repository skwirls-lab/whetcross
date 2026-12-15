import { Link } from 'react-router-dom';
import { Chip } from '@/components/ui';
import { useMyGroups } from '@/lib/data';
import { useSession } from '@/lib/session';

export interface AudienceValue {
  groupIds: string[];
  friends: boolean;
}

/** Chooses who sees something: any of my groups, and optionally my friends. Nothing chosen means private. */
export function AudiencePicker({ value, onChange, lockGroupId, allowFriends = true, privateLabel = 'Only me' }: { value: AudienceValue; onChange: (v: AudienceValue) => void; lockGroupId?: string; allowFriends?: boolean; privateLabel?: string }) {
  const groups = useMyGroups();
  const friendCount = useSession((s) => s.memberIndex.friendCount);
  const isPrivate = !value.groupIds.length && !value.friends;
  const toggleGroup = (id: string) => onChange({ ...value, groupIds: value.groupIds.includes(id) ? value.groupIds.filter((g) => g !== id) : [...value.groupIds, id] });
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Share with">
        {!lockGroupId && (
          <Chip active={isPrivate} onClick={() => onChange({ groupIds: [], friends: false })}>
            🔒 {privateLabel}
          </Chip>
        )}
        {groups
          .filter((g) => !lockGroupId || g.id === lockGroupId)
          .map((g) => (
            <Chip key={g.id} active={value.groupIds.includes(g.id)} disabled={Boolean(lockGroupId)} onClick={() => toggleGroup(g.id)}>
              {g.emoji} {g.name}
            </Chip>
          ))}
        {allowFriends && !lockGroupId && friendCount > 0 && (
          <Chip active={value.friends} onClick={() => onChange({ ...value, friends: !value.friends })}>
            👋 Friends
          </Chip>
        )}
      </div>
      {!groups.length && !friendCount && !lockGroupId && (
        <p className="mt-2 text-xs text-muted">
          <Link to="/groups" className="font-medium text-accent">Join or start a group</Link> to share with others.
        </p>
      )}
    </div>
  );
}
