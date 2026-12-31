// PowerPoint shows replies directly under the first comment, even when they answer other
// replies. Keep the original positions in the list for editing from the accessibility tree.
import type { Drawing } from '../../core/drawing/model.ts';
import type { Slide, SlideComment } from '../model.ts';
import { remember } from '../resolve/remember.ts';
import { threadsOf } from '../resolve/threads.ts';
import type { TextPlace } from './text.ts';

interface Thread {
  readonly index: number;
  readonly replies: readonly number[];
}

interface Comments {
  readonly threads: readonly Thread[];
  readonly marks: ReadonlyMap<string, readonly SlideComment[]>;
  readonly places: ReadonlyMap<string, TextPlace>;
}

export const commentsOn = remember(({ shapes, comments }: Slide): Comments | undefined => {
  if (!comments?.length) return undefined;
  const { first, head } = threadsOf(comments);
  const roots: number[] = [], replies = new Map<number, number[]>(), marks = new Map<string, SlideComment[]>();
  const wanted = new Set<string>(), places = new Map<string, TextPlace>();
  for (const [i, comment] of comments.entries()) {
    const { parent, shape, characters } = comment, root = parent === undefined ? undefined : head.get(parent);
    const index = root === undefined ? i : first.get(root)!;
    if (shape !== undefined) wanted.add(shape);
    if (index !== i) {
      const list = replies.get(index);
      if (list) list.push(i);
      else replies.set(index, [i]);
      continue;
    }
    roots.push(i);
    if (shape !== undefined && characters) {
      const list = marks.get(shape);
      if (list) list.push(comment);
      else marks.set(shape, [comment]);
    }
  }
  const visit = (drawings: readonly Drawing[], groups: readonly Drawing[]): void => {
    for (const drawing of drawings) {
      if (!wanted.size) break;
      if (wanted.delete(drawing.id)) places.set(drawing.id, { drawing, groups });
      if (drawing.type === 'group') visit(drawing.children, [...groups, drawing]);
    }
  };
  visit(shapes, []);
  return { threads: roots.map((index) => ({ index, replies: replies.get(index) ?? [] })), marks, places };
});
