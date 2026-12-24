import { useParams } from 'react-router-dom';
import { doc } from 'firebase/firestore';
import type { Post } from '@app/shared';
import { EmptyState, PageSpinner } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { db } from '@/lib/firebase';
import { useLedGroups } from '@/lib/data';
import { useDoc } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Comments } from './Comments';
import { PostCard } from './PostCard';

export default function PostPage() {
  const { id = '' } = useParams();
  const post = useDoc<Post>(doc(db, 'posts', id));
  const uid = useSession((s) => s.user?.uid);
  const led = useLedGroups(post?.groupIds ?? []);
  return (
    <>
      <PageHeader title={post?.kind === 'discussion' ? 'Discussion' : 'Post'} back />
      <Page className="space-y-5">
        {post === undefined ? (
          <PageSpinner />
        ) : post === null ? (
          <EmptyState emoji="🍃" title="This post is not available">It may have been removed, or it was shared with a group you are not in.</EmptyState>
        ) : (
          <>
            <PostCard post={post} full />
            {post.authorUid !== 'system' && <Comments parentPath={`posts/${id}`} canModerate={post.authorUid === uid || led.length > 0} placeholder={post.kind === 'discussion' ? 'Write a reply' : 'Write an encouragement'} />}
          </>
        )}
      </Page>
    </>
  );
}
