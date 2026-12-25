// Comments on slides and shapes: threads of them, each with who wrote it and when.
import { entryOf } from '../../core/entries.ts';
import { drawingAt, Draft, newGuid, newNumber, type Place } from '../../core/drawing/edit/index.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { CommentAuthor, Presentation, SlideComment } from '../model.ts';
import { newCommentId } from './slides.ts';

export interface CommentSelection {
  readonly comment?: Place;                // ['slides', 0, 'comments', 2]
}

export interface NewComment {
  readonly author: CommentAuthor;
  readonly text: string | RichText;
  readonly date?: Date;                    // default now
}

// The author's id in the presentation, who is entered if they are not in it yet. Two are the same if they have the same
// account, or neither has one and their names are alike. Answers to comments of the older kind are of that kind as well, whose
// authors are numbered.
const NUMBERED = /^\d+$/;
function authorOf(draft: Draft<Presentation>, author: CommentAuthor, numbered: boolean): string {
  const all = draft.document.commentAuthors ?? {}, has = (other: CommentAuthor): boolean => (author.user ?? other.user) !== undefined ? other.user === author.user : other.name === author.name;
  const known = Object.entries(all).find(([id, other]) => NUMBERED.test(id) === numbered && has(other));
  if (known) return known[0];
  const id = numbered ? newNumber(0) : newGuid(), initials = author.initials ?? author.name.split(/\s+/).map((word) => [...word][0] ?? '').join('').toUpperCase();
  draft.set(['commentAuthors', id], { ...author, initials });
  return id;
}

const contentOf = (text: string | RichText): RichText => (typeof text === 'string' ? richText(text) : text);
const comments = ['comments'] as const;

function put(draft: Draft<Presentation>, slide: Path, { author, text, date = new Date() }: NewComment, more: Partial<SlideComment>, at?: number): CommentSelection {
  const list = [...slide, ...comments], index = at ?? draft.get<readonly SlideComment[]>(list)?.length ?? 0;
  const by = authorOf(draft, author, /^\d+\.\d+$/.test(more.parent ?? ''));
  const comment: SlideComment = { id: newCommentId(by), author: by, date: date.toISOString(), text: contentOf(text), ...more };
  if (draft.get(list)) draft.insert(list, index, [comment]);
  else draft.set(list, [comment]);
  return { comment: { path: [...list, index] } };
}

// On a slide, or on a shape or some of its text there. `on` leads to the slide or to the shape.
export function addComment(document: Presentation, on: Place, comment: NewComment, where: Pick<SlideComment, 'x' | 'y' | 'characters'> = {}): Edit<CommentSelection> {
  const slide = on.path.slice(0, 2), shape = on.path.length > 2 ? drawingAt(document, on.path)?.id : undefined;
  if (on.path[0] !== 'slides' || !document.slides[on.path[1] as number]) return { ops: [], selection: {} };
  const draft = new Draft(document), selection = put(draft, slide, comment, { ...where, ...(shape !== undefined && { shape }) });
  return { ops: draft.ops, selection };
}

const commentAt = (document: Presentation, { comment }: CommentSelection): { readonly path: Path; readonly slide: Path; readonly comment: SlideComment; readonly all: readonly SlideComment[] } | undefined => {
  const [list, slide, , index] = comment?.path ?? [], all = list === 'slides' ? document.slides[slide as number]?.comments ?? [] : [], found = all[index as number];
  return found && { path: comment!.path, slide: comment!.path.slice(0, 2), comment: found, all };
};

// The comment that began a thread.
export const threadOf = (all: readonly SlideComment[], { id, parent }: SlideComment): string => (parent !== undefined && all.some((other) => other.id === parent) ? parent : id);

// An answer goes to the end of the thread, whichever of its comments it is given to.
export function replyToComment(document: Presentation, selection: CommentSelection, comment: NewComment): Edit<CommentSelection> {
  const found = commentAt(document, selection);
  if (!found) return { ops: [], selection };
  const draft = new Draft(document), parent = threadOf(found.all, found.comment), last = found.all.findLastIndex((other) => threadOf(found.all, other) === parent);
  const { x, y } = found.all.find(({ id }) => id === parent)!; // it is where the first of them is
  return { selection: put(draft, found.slide, comment, { parent, ...(x !== undefined && { x }), ...(y !== undefined && { y }) }, last + 1), ops: draft.ops };
}

// Settles a thread, or opens it again. Comments of the older kind cannot be settled in a file, so the thread becomes one of the newer kind.
export function resolveComment(document: Presentation, selection: CommentSelection, resolved = true): Edit<CommentSelection> {
  const found = commentAt(document, selection), draft = new Draft(document);
  if (found) {
    const thread = threadOf(found.all, found.comment), index = found.all.findIndex(({ id }) => id === thread);
    if (resolved && NUMBERED.test(found.all[index]!.author)) renew(draft, found.slide, found.all, thread);
    draft.set([...found.slide, 'comments', index, 'resolved'], resolved || undefined);
  }
  return { ops: draft.ops, selection };
}

function renew(draft: Draft<Presentation>, slide: Path, all: readonly SlideComment[], thread: string): void {
  let parent: string | undefined;
  for (const [index, comment] of all.entries()) {
    if (threadOf(all, comment) !== thread) continue;
    const author = authorOf(draft, entryOf(draft.document.commentAuthors ?? {}, comment.author) ?? { name: 'Author' }, false), id = newCommentId(author);
    draft.patch([...slide, ...comments, index], { id, author, ...(comment.id !== thread && { parent }) });
    if (comment.id === thread) parent = id;
  }
}

// With its answers, if it is the one they are given to.
export function removeComment(document: Presentation, selection: CommentSelection): Edit<CommentSelection> {
  const found = commentAt(document, selection), draft = new Draft(document);
  if (!found) return { ops: [], selection };
  const gone = found.all.flatMap(({ id, parent }, i) => (id === found.comment.id || parent === found.comment.id ? i : []));
  if (gone.length === found.all.length) draft.set([...found.slide, 'comments'], undefined);
  else for (const index of gone.reverse()) draft.remove([...found.slide, 'comments'], index);
  return { ops: draft.ops, selection: {} };
}

// The author's own words, for `core/text/edit`.
export const commentText = ({ comment }: CommentSelection): Path | undefined => comment && [...comment.path, 'text'];
