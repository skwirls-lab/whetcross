import type { ReactNode } from 'react';
import type { Post, PostKind } from '@app/shared';
import { Button, PageSpinner } from '@/components/ui';
import { useDocs, useFeedEntries } from '@/lib/data';
import { PostCard } from './PostCard';

/** A list of posts read from a fan-out feed (a person's home feed or a group's feed). */
export function Feed({ path, only, groupId, canModerate, empty }: { path: string | null; only?: PostKind; groupId?: string; canModerate?: boolean; empty: ReactNode }) {
  const { entries, more, hasMore } = useFeedEntries(path, 20, only);
  const ordered = [...(entries ?? [])].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const posts = useDocs<Post>(ordered.map((e) => `posts/${e.id}`));
  if (!entries) return <PageSpinner />;
  // Entries whose post is gone or no longer visible are skipped quietly.
  const visible = ordered.filter((e) => posts[`posts/${e.id}`]);
  const loading = ordered.some((e) => posts[`posts/${e.id}`] === undefined);
  if (!visible.length) return loading ? <PageSpinner /> : <>{empty}</>;
  return (
    <div className="space-y-3">
      {visible.map((e) => (
        <PostCard key={e.id} post={posts[`posts/${e.id}`]!} groupId={groupId} canModerate={canModerate} pinned={e.pinned} />
      ))}
      {hasMore && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" onClick={more}>Show more</Button>
        </div>
      )}
    </div>
  );
}
