import type { ReactNode } from 'react';
import type { Post, PostKind } from '@app/shared';
import { Button, PageSpinner } from '@/components/ui';
import { useDocs, useFeedEntries } from '@/lib/data';
import type { WithId } from '@/lib/hooks';
import { MilestoneRun, isMilestone } from './MilestoneRun';
import { PostCard } from './PostCard';

interface Row {
  post: WithId<Post>;
  pinned?: boolean;
}

/** Neighbouring badges and levels are gathered into one row, so that they do not push people's own words off the screen. */
export function gather(rows: Row[]): (Row | Row[])[] {
  const out: (Row | Row[])[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (row.pinned || !isMilestone(row.post)) out.push(row);
    else if (Array.isArray(last)) last.push(row);
    else out.push([row]);
  }
  return out;
}

/** A list of posts read from a fan-out feed (a person's home feed or a group's feed). */
export function Feed({ path, only, groupId, canModerate, empty }: { path: string | null; only?: PostKind; groupId?: string; canModerate?: boolean; empty: ReactNode }) {
  const { entries, more, pages, growing, hasMore } = useFeedEntries(path, 20, only);
  const ordered = [...(entries ?? [])].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const posts = useDocs<Post>(ordered.map((e) => `posts/${e.id}`));
  if (!entries) return <PageSpinner />;
  // Entries whose post is gone or no longer visible are skipped quietly.
  const rows = ordered.flatMap((e): Row[] => {
    const post = posts[`posts/${e.id}`];
    return post ? [{ post, pinned: e.pinned }] : [];
  });
  const loading = ordered.some((e) => posts[`posts/${e.id}`] === undefined);
  // The entries arrive before the posts they point at: the button stays until those are on screen, to hold their place.
  const arriving = growing || (loading && pages > 1);
  if (!rows.length) return loading ? <PageSpinner /> : <>{empty}</>;
  const card = (r: Row) => <PostCard key={r.post.id} post={r.post} groupId={groupId} canModerate={canModerate} pinned={r.pinned} />;
  return (
    <div className="space-y-3">
      {gather(rows).map((r) => (!Array.isArray(r) ? card(r) : r.length === 1 ? card(r[0]!) : <MilestoneRun key={`run-${r.at(-1)!.post.id}`} posts={r.map((x) => x.post)}>{r.map(card)}</MilestoneRun>))}
      {(hasMore || arriving) && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" busy={arriving} onClick={more}>Show more</Button>
        </div>
      )}
    </div>
  );
}
