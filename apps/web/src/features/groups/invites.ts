/** Invite links: making, sharing, and reading them. Kept apart from the group screen because Home uses them too. */
import { doc } from 'firebase/firestore';
import { BRAND } from '@app/shared';
import { toast, toastError } from '@/components/ui';
import { db } from '@/lib/firebase';
import { useDoc } from '@/lib/hooks';

export const inviteUrl = (code: string) => `${location.origin}/join/${code}`;

/** Shares an invite link with the system share sheet when there is one, otherwise copies it. The words name the group, since a link preview cannot. */
export async function shareInvite(code: string, name: string) {
  const url = inviteUrl(code);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: `Join ${name} on ${BRAND.name}`, text: `Join “${name}” on ${BRAND.name} and let’s keep each other in the Word.`, url });
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return;
    }
  }
  await copyText(url);
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied.');
  } catch {
    toastError('Could not copy. Select the link and copy it by hand.');
  }
}

/**
 * The invite code of a group or church, for its leaders. The code is kept off the group/church document (which
 * every member can read) in `private/invite`, readable by leaders and admins only. `legacy` is the document
 * itself, for one created before the code moved.
 */
export function useInviteCode(kind: 'groups' | 'churches', id: string, legacy: unknown, canRead: boolean): string | null {
  const invite = useDoc<{ code?: string }>(canRead ? doc(db, kind, id, 'private', 'invite') : null);
  const old = (legacy as { inviteCode?: unknown } | null)?.inviteCode;
  return invite?.code ?? (typeof old === 'string' && old ? old : null);
}
