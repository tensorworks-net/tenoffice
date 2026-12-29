// What people say about a page or a shape, and what others answer. A comment that is answered stands above its answers, which
// have none of their own. The clock and who is writing are for the caller to know.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { DrawingComment, VisioDocument } from '../model.ts';
import { freshId } from './carry.ts';
import { contentsAt, nothing, viewAt } from './context.ts';
import { dropComments } from './refs.ts';

export interface NewComment {
  readonly author: string;
  readonly initials?: string;
  readonly text: string;
  readonly date?: string;                  // ISO 8601. Default: now
}
export interface CommentThread { readonly comment: DrawingComment; readonly answers: readonly DrawingComment[] }

// Those about a page and all on it, or about one shape: ids. Each with its answers, in the order in which they were made.
export function commentsOn({ comments = [] }: VisioDocument, page?: string, shape?: string): CommentThread[] {
  const answers = Map.groupBy(comments, ({ parent }) => parent);
  return comments.filter((one) => one.parent === undefined && (page === undefined || one.page === page) && (shape === undefined || one.shape === shape)).map((comment) => ({ comment, answers: answers.get(comment.id) ?? [] }));
}

const indexOf = ({ comments = [] }: VisioDocument, id: string): number => { const at = comments.findIndex((one) => one.id === id); if (at < 0) throw new RangeError(`There is no comment ${id}`); return at; };
const said = ({ author, initials, text, date = new Date().toISOString() }: NewComment): Pick<DrawingComment, 'author' | 'initials' | 'text' | 'date'> => ({ author, ...(initials && { initials }), date, text });

function add<S>(drawing: VisioDocument, selection: S, comment: Omit<DrawingComment, 'id'>): Edit<S> & { readonly id: string } {
  const { comments = [] } = drawing, id = freshId(comments), draft = new Draft(drawing), own: DrawingComment = { id, ...comment };
  if (drawing.comments) draft.insert(['comments'], comments.length, [own]); else draft.set(['comments'], [own]);
  return { ops: draft.ops, selection, id };
}

// About a page, ['pages', 0], or the shape that stands at a path.
export function addComment<S>(drawing: VisioDocument, selection: S, about: Path, comment: NewComment): Edit<S> & { readonly id: string } {
  const page = about[0] === 'pages' ? contentsAt(drawing, about) : undefined, shape = about.length > 2 ? viewAt(drawing, about)?.shape : undefined;
  if (!page || (about.length > 2 && !shape)) throw new RangeError(`There is nothing at ${about.join('/')}`);
  return add(drawing, selection, { page: page.id, ...(shape && { shape: shape.id }), ...said(comment) });
}

export function answerComment<S>(drawing: VisioDocument, selection: S, id: string, comment: NewComment): Edit<S> & { readonly id: string } {
  const { page, shape, parent = id } = drawing.comments?.[indexOf(drawing, id)] ?? {};
  return add(drawing, selection, { page: page!, ...(shape !== undefined && { shape }), ...said(comment), parent });
}

export function setComment<S>(drawing: VisioDocument, selection: S, id: string, text: string, date = new Date().toISOString()): Edit<S> {
  const at = indexOf(drawing, id), draft = new Draft(drawing);
  if (drawing.comments![at]!.text === text) return nothing(selection);
  draft.set(['comments', at, 'text'], text);
  draft.set(['comments', at, 'edited'], date);
  return { ops: draft.ops, selection };
}

// What was to be done about it is done, or not after all. It is said of the one that is answered, for all of them.
export function setDone<S>(drawing: VisioDocument, selection: S, id: string, done: boolean): Edit<S> {
  const { parent = id } = drawing.comments![indexOf(drawing, id)]!, at = indexOf(drawing, parent), draft = new Draft(drawing);
  if ((drawing.comments![at]!.done ?? false) === done) return nothing(selection);
  draft.set(['comments', at, 'done'], done || undefined);
  return { ops: draft.ops, selection };
}

// With its answers.
export function deleteComment<S>(drawing: VisioDocument, selection: S, id: string): Edit<S> {
  indexOf(drawing, id);
  const draft = new Draft(drawing);
  dropComments(draft, (one) => one.id === id || one.parent === id);
  return { ops: draft.ops, selection };
}
