// Notes on cells, and comments that people answer. The commands on those are the same as for texts and slides.
import type { Edit, Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { entryOf } from '../../core/entries.ts';
import { thereIs } from '../../core/error.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { CellComment, Workbook } from '../model.ts';
import { cellName } from '../refs.ts';
import { removeWhere } from './attached.ts';
import { cellAround } from './enter.ts';
import { nothing, selected, type SheetCommand, type SheetSelection } from './selection.ts';

export interface NewComment {
  readonly author?: string;                // a name. With `authorId`, the id of a person that others may have the name of too
  readonly authorId?: string;
  readonly text: string | RichText;
  readonly date?: Date;                    // default now
}
export interface CommentEdit extends Edit<SheetSelection> { readonly id: string } // of the comment; '' if there can be none there

const none = (selection: SheetSelection): CommentEdit => ({ ...nothing(selection), id: '' });

// On the active cell. A cell has one note or one thread; a comment on a cell with a thread is an answer.
export function addComment(workbook: Workbook, selection: SheetSelection, comment: NewComment, threaded = true): CommentEdit {
  const { sheet, active } = selected(workbook, selection), { row, column } = cellAround(sheet, active);
  const cell = cellName(row, column);
  const there = sheet.comments?.find((other) => other.cell === cell && other.parent === undefined);
  return there && !(threaded && there.threaded) ? none(selection) : put(workbook, selection, cell, comment, threaded, there?.id);
}

// Answers a comment, or another answer to it. A note has no answers.
export function replyToComment(workbook: Workbook, selection: SheetSelection, to: string, comment: NewComment): CommentEdit {
  const { cell, threaded, parent = to } = find(workbook, selection, to).comment;
  return threaded ? put(workbook, selection, cell, comment, true, parent) : none(selection);
}

function put(workbook: Workbook, selection: SheetSelection, cell: string, comment: NewComment, threaded: boolean, parent?: string): CommentEdit {
  const { index, sheet } = selected(workbook, selection), { text, author, date = new Date() } = comment;
  const person = threaded && author !== undefined ? personOf(workbook, author, comment.authorId) : undefined;
  const made: CellComment = {
    id: newGuid(), cell, text: typeof text === 'string' ? richText(text) : text,
    ...(person ? { author: person.id } : author !== undefined && { author }),
    ...(threaded && { threaded, date: date.toISOString().replace('Z', '') }), ...(parent !== undefined && { parent }),
  };
  return {
    id: made.id,
    ops: [...person?.ops ?? [], { path: ['sheets', index, 'comments'], at: sheet.comments?.length ?? 0, remove: 0, insert: [made] }],
    selection,
  };
}

// Who comments is a person of the workbook.
function personOf(workbook: Workbook, name: string, wanted?: string): { readonly id: string; readonly ops: readonly Op[] } {
  const { people = {} } = workbook, id = wanted ?? Object.keys(people).find((one) => entryOf(people, one) === name) ?? newGuid();
  return { id, ops: setProps(workbook, ['people'], { [id]: name }) };
}

// Where the comment with this id is on the sheet, and it.
function find(workbook: Workbook, selection: SheetSelection, id: string): { readonly index: number; readonly item: number; readonly comment: CellComment } {
  const { index, sheet: { comments = [] } } = selected(workbook, selection), item = comments.findIndex((comment) => comment.id === id);
  return { index, item, comment: thereIs(comments[item], `comment '${id}'`) };
}

// Settles the thread that a comment is in, or opens it again.
export function resolveComment(workbook: Workbook, selection: SheetSelection, id: string, resolved = true): CommentEdit {
  const { threaded, parent = id } = find(workbook, selection, id).comment;
  return threaded ? { ...change(workbook, selection, parent, { resolved }), id } : none(selection);
}

// Its text, whether a note is always shown, and where.
export const changeComment = (
  workbook: Workbook, selection: SheetSelection, id: string,
  how: { readonly text?: string | RichText; readonly visible?: boolean; readonly box?: CellComment['box'] },
): SheetCommand => change(workbook, selection, id, how);

function change(workbook: Workbook, selection: SheetSelection, id: string, how: Partial<Pick<CellComment, 'visible' | 'box' | 'resolved'>> & { readonly text?: string | RichText }): SheetCommand {
  const { index, item } = find(workbook, selection, id), { text, ...rest } = how;
  const now = { ...rest, ...(text !== undefined && { text: typeof text === 'string' ? richText(text) : text }) };
  return {
    ops: Object.entries(now).map(([key, value]) => ({
      path: ['sheets', index, 'comments', item, key], set: value === false ? undefined : value,
    })),
    selection,
  };
}

// The first of a thread takes its answers along.
export function removeComment(workbook: Workbook, selection: SheetSelection, id: string): SheetCommand {
  const { index } = find(workbook, selection, id), { comments } = workbook.sheets[index]!;
  return { ops: removeWhere(index, 'comments', comments, (comment) => comment.id === id || comment.parent === id), selection };
}
