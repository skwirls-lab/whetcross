import { describe, expect, it, vi } from 'vitest';
import type { Post } from '@app/shared';

// Only the arranging of rows is under test; the screen pieces it sits beside need a browser.
vi.mock('@/components/ui', () => ({}));
vi.mock('@/lib/data', () => ({}));
vi.mock('./PostCard', () => ({}));

const { gather } = await import('./Feed');

const row = (id: string, over: Partial<Post> = {}, pinned = false) => ({ post: { id, kind: 'text', text: id, ...over } as Post & { id: string }, pinned });
const badge = (id: string, over: Partial<Post> = {}) => row(id, { kind: 'group_event', text: `New badge: ${id}.`, milestone: true, ...over });
const shape = (rows: ReturnType<typeof gather>) => rows.map((r) => (Array.isArray(r) ? r.map((x) => x.post.id) : r.post.id));

describe('gathering milestones in a feed', () => {
  it('puts neighbouring ones together and leaves everything else, and the order, alone', () => {
    expect(shape(gather([badge('b1'), badge('b2'), row('hello'), badge('b3'), row('there'), badge('b4'), badge('b5'), badge('b6')]))).toEqual([['b1', 'b2'], 'hello', ['b3'], 'there', ['b4', 'b5', 'b6']]);
    expect(gather([])).toEqual([]);
  });

  it('knows older ones by their words, and never folds away a notice people need to see', () => {
    const old = (id: string, text: string) => row(id, { kind: 'group_event', text });
    expect(shape(gather([old('a', 'The group reached level 3. Well done, everyone.'), old('b', 'Weekly bonus: 3 of 4 members were in the Word.')]))).toEqual([['a', 'b']]);
    expect(shape(gather([old('open', 'Open accountability is on. Members of this group can see…'), old('meet', 'Ruth planned a meetup: Breakfast'), old('plan', 'New group plan: Romans, starting 2026-01-01.')]))).toEqual(['open', 'meet', 'plan']);
    // A member writing the same words has written a post, not earned a badge.
    expect(shape(gather([row('x', { text: 'New badge: me!' }), badge('b1')]))).toEqual(['x', ['b1']]);
  });

  it('leaves a pinned one where it was pinned', () => {
    expect(shape(gather([{ ...badge('p'), pinned: true }, badge('b1'), badge('b2')]))).toEqual(['p', ['b1', 'b2']]);
  });
});
