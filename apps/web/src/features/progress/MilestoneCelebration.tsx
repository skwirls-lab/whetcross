import { collection, doc, limit, query, updateDoc, where } from 'firebase/firestore';
import type { Milestone } from '@app/shared';
import { Button, Sheet } from '@/components/ui';
import { db } from '@/lib/firebase';
import { useQuery } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { openShare } from '@/features/social/shareStore';

/** A brief, private celebration when a milestone is earned. Sharing it is a separate, explicit choice. */
export function MilestoneCelebration() {
  const user = useSession((s) => s.user);
  const unseen = useQuery<Milestone>(user ? query(collection(db, 'users', user.uid, 'milestones'), where('seen', '==', false), limit(5)) : null, `unseen:${user?.uid}`);
  const m = unseen?.[0];
  if (!user || !m) return null;
  const seen = () => void updateDoc(doc(db, 'users', user.uid, 'milestones', m.id), { seen: true }).catch(() => {});
  return (
    <Sheet
      open
      onClose={seen}
      title="A milestone"
      footer={
        <div className="flex gap-2">
          <Button
            variant="secondary"
            block
            onClick={() => {
              seen();
              openShare({ kind: 'milestone', text: m.title, emoji: m.emoji, milestoneId: m.id });
            }}
          >
            Share it
          </Button>
          <Button block onClick={seen}>
            Thanks be to God
          </Button>
        </div>
      }
    >
      <div className="celebrate flex flex-col items-center py-4 text-center">
        <span aria-hidden className="text-6xl">{m.emoji}</span>
        <p className="mt-3 text-xl font-semibold text-ink">{m.title}</p>
        <p className="mt-1 text-[15px] text-muted">{m.detail}</p>
        <p className="mt-4 text-xs text-muted">Only you can see this unless you choose to share it.</p>
      </div>
    </Sheet>
  );
}
