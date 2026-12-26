// Comments: a start and an end in the text, and what is said in `document.comments`. An answer is a comment of its own at the
// same place, that names the first one of its thread. The commands are the same as for sheets and slides.
import type { Op, Path } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import { thereIs } from '../../core/error.ts';
import { entryOf } from '../../core/entries.ts';
import { edited, isCaret, keeping, mapSelection, select, selectWord, textsIn, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import { embeds, richText, type RichText } from '../../core/text/text.ts';
import type { Comment, CommentEnd, CommentStart, WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';
import { removeMarkers, surround } from './marks.ts';
import { compare } from './order.ts';

export interface CommentAt extends TextRange {
  readonly id: string;
  readonly comment: Comment;
  readonly answers: readonly { readonly id: string; readonly comment: Comment }[];
}

// The threads, in the order of the text. What is said of a text that has been deleted since is not among them.
export function commentsIn(document: WordDocument): CommentAt[] {
  const places = placesOf(document), answers = new Map<string, { id: string; comment: Comment }[]>();
  for (const id of places.keys()) {
    const comment = entryOf(document.comments, id)!, root = rootOf(document, id);
    if (root !== id) answers.set(root, [...(answers.get(root) ?? []), { id, comment }]);
  }
  const byDate = (a: { comment: Comment }, b: { comment: Comment }): number => (a.comment.date ?? '').localeCompare(b.comment.date ?? '');
  return [...places].flatMap(([id, range]) => (rootOf(document, id) === id ? [{ ...range, id, comment: entryOf(document.comments, id)!, answers: (answers.get(id) ?? []).sort(byDate) }] : []));
}

function rootOf(document: WordDocument, id: string): string {
  const seen = new Set<string>();
  for (let parent = entryOf(document.comments, id)?.parent; parent !== undefined && entryOf(document.comments, parent) && !seen.has(parent); parent = entryOf(document.comments, id)?.parent) {
    seen.add(parent);
    id = parent;
  }
  return id;
}

// Where they are, by their ids. A start and an end may be in different cells: then it is where it ends, or if there is no end, starts.
function placesOf(document: WordDocument): Map<string, TextRange> {
  const starts = new Map<string, { path: Path; offset: number }>(), found = new Map<string, TextRange>();
  for (const { path, text } of textsIn({ body: document.body, headers: document.headers })) {
    for (const { offset, embed } of embeds(text)) {
      const { type, id } = embed as CommentStart | CommentEnd;
      if ((type !== 'commentStart' && type !== 'commentEnd') || !entryOf(document.comments, id)) continue;
      const start = starts.get(id);
      if (type === 'commentStart') starts.set(id, { path, offset });
      else found.set(id, start?.path === path ? { path, from: start.offset + 1, to: offset } : { path, from: offset, to: offset });
    }
  }
  for (const [id, { path, offset }] of starts) if (!found.has(id)) found.set(id, { path, from: offset + 1, to: offset + 1 });
  return found;
}

// The threads that a selection is in or touches, the innermost last.
export const commentsAt = (document: WordDocument, { focus }: TextSelection): CommentAt[] =>
  commentsIn(document).filter(({ path, from, to }) => path.length === focus.path.length && path.every((key, i) => key === focus.path[i]) && from <= focus.offset && focus.offset <= to)
    .sort((a, b) => b.to - b.from - (a.to - a.from));

export function nextComment(document: WordDocument, selection: TextSelection, direction: -1 | 1): TextSelection | undefined {
  const all = commentsIn(document), here = commentsAt(document, selection).at(-1);
  let index = all.findIndex(({ id }) => id === here?.id);
  if (index < 0) {
    const after = all.findIndex(({ path, from }) => compare([...path, from], [...selection.focus.path, selection.focus.offset]) > 0);
    index = after < 0 ? all.length : after;
    if (direction > 0) index--;
  }
  const next = all[index + direction];
  return next && select(next.path, next.from, next.to);
}

// ---- making them ----

export interface Who { readonly author: string; readonly initials?: string; readonly date?: string; readonly utc?: string }

// Who does something now, as Word writes it: the date in local time, though it ends in Z.
export function by(author: string, now = new Date()): Who {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000), short = (date: Date): string => `${date.toISOString().slice(0, 19)}Z`;
  return { author, initials: author.split(/\s+/).map((word) => word.charAt(0).toUpperCase()).join(''), date: short(local), utc: short(now) };
}

function contentOf(document: WordDocument, content: string | RichText): { readonly content: RichText; readonly ops: readonly Op[] } {
  if (typeof content !== 'string') return { content, ops: [] };
  const style = builtInStyle(document, 'CommentText');
  return { content: { blocks: richText(content).blocks.map((block) => ({ ...block, props: { style: style.id } })) }, ops: style.ops };
}

export interface NewComment {
  readonly author: string;
  readonly text: string | RichText;
  readonly date?: Date;                    // default now
}

const startOf = (id: string): CommentStart => ({ type: 'commentStart', id }), endOf = (id: string): CommentEnd => ({ type: 'commentEnd', id });

export interface CommentEdit extends TextEdit { readonly id: string } // of the comment; '' if there can be none there

function known(document: WordDocument, id: string): string {
  thereIs(entryOf(document.comments, id), `comment '${id}'`);
  return id;
}

// Says something about the selection, or the word at the caret.
export function addComment(document: WordDocument, selection: TextSelection, { author, date, text }: NewComment): CommentEdit {
  if (selection.focus.path[0] !== 'body') return { id: '', ops: [], selection }; // not on headers, nor on comments
  const id = newId('c', document.comments), { content, ops } = contentOf(document, text);
  const word = isCaret(selection) ? selectWord(document, selection) : selection;
  const markers = surround(document, word, startOf(id), endOf(id));
  return { id, ops: [...ops, { path: ['comments', id], set: { ...by(author, date), content } satisfies Comment }, ...markers], selection: mapSelection(selection, markers) };
}

// Answers a comment, or another answer to it.
export function replyToComment(document: WordDocument, selection: TextSelection, to: string, { author, date, text }: NewComment): CommentEdit {
  const parent = rootOf(document, known(document, to)), id = newId('c', document.comments), place = thereIs(placesOf(document).get(parent), `text with the comment '${to}'`);
  const { content, ops } = contentOf(document, text), { path, from, to: end } = place;
  // The end of the first one is at `end`, that of the answer goes behind it.
  const markers = edited(path, [{ at: from, insert: [{ insert: startOf(id) }] }, { at: end + 1, insert: [{ insert: endOf(id) }] }]);
  return { id, ...keeping(document, selection, [...ops, { path: ['comments', id], set: { ...by(author, date), content, parent } satisfies Comment }, ...markers]) };
}

// Settles the thread that a comment is in, or opens it again.
export function resolveComment(document: WordDocument, selection: TextSelection, id: string, resolved = true): CommentEdit {
  return { id, ops: setProps<Comment>(document, ['comments', rootOf(document, known(document, id))], { resolved: resolved || null }), selection };
}

// With its answers, if it is the one they are given to.
export function removeComment(document: WordDocument, selection: TextSelection, id: string): TextEdit {
  known(document, id);
  return without(document, selection, (one) => one === id || rootOf(document, one) === id);
}

export const removeAllComments = (document: WordDocument, selection: TextSelection): TextEdit => without(document, selection, () => true);

function without(document: WordDocument, selection: TextSelection, isMeant: (id: string) => boolean): TextEdit {
  const gone = new Set(Object.keys(document.comments).filter(isMeant));
  if (!gone.size) return { ops: [], selection };
  const markers = removeMarkers(document, (embed) => embed.type.startsWith('comment') && gone.has((embed as CommentStart).id));
  const ops = [...markers, ...[...gone].map((id): Op => ({ path: ['comments', id], set: undefined }))], [holder, id] = selection.focus.path;
  if (holder !== 'comments' || !gone.has(id as string)) return keeping(document, selection, ops);
  const { path, from } = placesOf(document).get(rootOf(document, id as string)) ?? { path: ['body'], from: 0 }; // whoever is in it is then where it was
  return keeping(document, select(path, from), ops);
}
