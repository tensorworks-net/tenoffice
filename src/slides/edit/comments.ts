// Comments on slides and shapes: threads of them, each with who wrote it and when. The commands are the same as for texts and
// sheets.
import { samePath, type Edit, type Path } from '../../core/document/op.ts';
import { drawingAt, Draft, newGuid, newNumber, type CellSelection, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import { entryOf } from '../../core/entries.ts';
import { thereIs } from '../../core/error.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { CommentAuthor, Presentation, SlideComment } from '../model.ts';
import { threadsOf } from '../resolve/threads.ts';
import { slidesIn, type SlideSelection } from './context.ts';
import { newCommentId } from './slides.ts';

export interface CommentEdit<S> extends Edit<S> { readonly id: string } // of the comment, which may be another one now; '' if there can be none there

export interface NewComment {
  readonly author: string | CommentAuthor;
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

function put(draft: Draft<Presentation>, slide: Path, { author, text, date = new Date() }: NewComment, more: Partial<SlideComment>, at?: number): string {
  const list = [...slide, ...comments], index = at ?? draft.get<readonly SlideComment[]>(list)?.length ?? 0;
  const by = authorOf(draft, typeof author === 'string' ? { name: author } : author, /^\d+\.\d+$/.test(more.parent ?? ''));
  const comment: SlideComment = { id: newCommentId(by), author: by, date: date.toISOString(), text: contentOf(text), ...more };
  draft.insert(list, index, [comment]); // also the first one: to begin the list would undo what someone else began at that moment
  return comment.id;
}

type Selection = SlideSelection | DrawingSelection | CellSelection | TextSelection;

// On the first of the selected slides or shapes, or on the shape with the selected text and that text. `where` is the place of its
// mark on the slide.
export function addComment<S extends Selection>(
  document: Presentation, selection: S, comment: NewComment, where: Pick<SlideComment, 'x' | 'y'> = {},
): CommentEdit<S> {
  const about = aboutOf(document, selection);
  if (!about) return { id: '', ops: [], selection };
  const { slide, ...on } = about, draft = new Draft(document), id = put(draft, slide, comment, { ...where, ...on });
  return { id, ops: draft.ops, selection };
}

function aboutOf(document: Presentation, selection: Selection): { readonly slide: Path } & Pick<SlideComment, 'shape' | 'characters'> | undefined {
  if ('slides' in selection) return slidesIn(document, selection).map(({ path }) => ({ slide: path }))[0];
  const path = ('drawings' in selection ? selection.drawings[0] : selection.focus)?.path ?? [], slide = path.slice(0, 2);
  if (slide[0] !== 'slides' || !document.slides[slide[1] as number]) return undefined;
  const at = path.findLastIndex((_, i) => i > 2 && drawingAt(document, path.slice(0, i + 1))), shape = drawingAt(document, path.slice(0, at + 1));
  const characters = 'anchor' in selection && shape?.type === 'shape' ? lettersIn(selection) : undefined;
  return { slide, ...(shape && { shape: shape.id }), ...(characters && { characters }) };
}

function lettersIn({ anchor, focus }: TextSelection | CellSelection): readonly [number, number] | undefined {
  if (!('offset' in anchor && 'offset' in focus) || anchor.offset === focus.offset || !samePath(anchor.path, focus.path)) return undefined;
  return [Math.min(anchor.offset, focus.offset), Math.max(anchor.offset, focus.offset)];
}

const found = (document: Presentation, id: string): Found => thereIs(find(document, id), `comment '${id}'`);

interface Found { readonly path: Path; readonly slide: Path; readonly comment: SlideComment; readonly all: readonly SlideComment[] }
function find(document: Presentation, id: string): Found | undefined {
  for (const [i, { comments: all = [] }] of document.slides.entries()) {
    const at = all.findIndex((comment) => comment.id === id);
    if (at >= 0) return { path: ['slides', i, 'comments', at], slide: ['slides', i], comment: all[at]!, all };
  }
  return undefined;
}

// The comment that began a thread.
export const threadOf = (all: readonly SlideComment[], { id, parent }: SlideComment): string =>
  parent === undefined ? id : threadsOf(all).head.get(parent) ?? id;

// An answer goes to the end of the thread, whichever of its comments it is given to.
export function replyToComment<S>(document: Presentation, selection: S, to: string, comment: NewComment): CommentEdit<S> {
  const { all, slide, comment: own } = found(document, to), draft = new Draft(document), parent = threadOf(all, own);
  const last = all.findLastIndex((other) => threadOf(all, other) === parent);
  const { x, y } = all.find(({ id }) => id === parent)!; // it is where the first of them is
  return { id: put(draft, slide, comment, { parent, ...(x !== undefined && { x }), ...(y !== undefined && { y }) }, last + 1), ops: draft.ops, selection };
}

// Settles the thread that a comment is in, or opens it again. Comments of the older kind cannot be settled in a file, so the thread
// becomes one of the newer kind.
export function resolveComment<S>(document: Presentation, selection: S, id: string, resolved = true): CommentEdit<S> {
  const { path, slide, all, comment } = found(document, id), draft = new Draft(document), thread = threadOf(all, comment), index = all.findIndex((other) => other.id === thread);
  if (resolved && NUMBERED.test(all[index]!.author)) renew(draft, slide, all, thread);
  draft.set([...slide, 'comments', index, 'resolved'], resolved || undefined);
  return { id: draft.get<SlideComment>(path)!.id, ops: draft.ops, selection };
}

function renew(draft: Draft<Presentation>, slide: Path, all: readonly SlideComment[], thread: string): void {
  const parent = newGuid(); // A reply can come before its parent in an imported document.
  for (const [index, comment] of all.entries()) {
    if (threadOf(all, comment) !== thread) continue;
    const author = authorOf(draft, entryOf(draft.document.commentAuthors ?? {}, comment.author) ?? { name: 'Author' }, false);
    draft.patch([...slide, ...comments, index], comment.id === thread ? { id: parent, author } : { id: newCommentId(author), author, parent });
  }
}

// With its answers, if it is the one they are given to.
export function removeComment<S>(document: Presentation, selection: S, id: string): Edit<S> {
  const { slide, all } = found(document, id), draft = new Draft(document);
  const replies = Map.groupBy(all, ({ parent }) => parent), removed = new Set([id]);
  for (const parent of removed) for (const reply of replies.get(parent) ?? []) removed.add(reply.id);
  const gone = all.flatMap((other, i) => removed.has(other.id) ? i : []);
  if (gone.length === all.length) draft.set([...slide, 'comments'], undefined);
  else for (const index of gone.reverse()) draft.remove([...slide, 'comments'], index);
  return { ops: draft.ops, selection };
}

// The words of a comment, for `core/text/edit`.
export function commentText(document: Presentation, id: string): Path | undefined {
  const own = find(document, id);
  return own && [...own.path, 'text'];
}
