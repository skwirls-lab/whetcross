import { useState, type ReactNode } from 'react';
import type { Post } from '@app/shared';
import { Card, timeAgo } from '@/components/ui';
import { tsMillis } from '@/lib/data';
import type { WithId } from '@/lib/hooks';

/** Badges, levels, and weekly bonuses. Ones from before they were marked are known by how they begin. */
export const isMilestone = (p: Pick<Post, 'kind' | 'text' | 'milestone'>): boolean => p.kind === 'group_event' && (p.milestone === true || /^(New badge: |The group reached level |Weekly bonus: )/.test(p.text));

/** Several of a group's milestones in a row, as one line that opens. */
export function MilestoneRun({ posts, children }: { posts: WithId<Post>[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const groups = [...new Set(posts.map((p) => p.authorName))];
  return (
    <div className="space-y-3">
      <Card className="border-dashed bg-accent-soft/40 !p-0">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
          <span aria-hidden className="flex -space-x-1 text-xl">{posts.slice(0, 3).map((p) => <span key={p.id}>{p.emoji ?? '🎉'}</span>)}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] text-ink">{posts.length} group milestones</span>
            <span className="block truncate text-xs text-muted">{groups.length <= 2 ? groups.join(' and ') : `${groups.length} groups`} · {timeAgo(tsMillis(posts[0]!.createdAt))}</span>
          </span>
          <span className="shrink-0 text-sm font-medium text-accent">{open ? 'Hide' : 'Show'}</span>
        </button>
      </Card>
      {open && children}
    </div>
  );
}
