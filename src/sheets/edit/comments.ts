// Notes on cells, and comments that people answer.
import type { Op } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { entryOf } from '../../core/entries.ts';
import { richText, type RichText } from '../../core/text/text.ts';
import type { CellComment, Workbook } from '../model.ts';
import { cellName } from '../refs.ts';
import { removeWhere } from './attached.ts';
import { cellAround } from './enter.ts';
import { nothing, selected, type SheetCommand, type SheetSelection } from './selection.ts';

export interface NewComment {
  readonly text: string | RichText;
  readonly author?: string;                // a name. With `authorId`, the id of a person that others may have the name of too
  readonly authorId?: string;
  readonly date?: Date;
}

// On the active cell. A cell has one note or one thread; a comment on a cell with a thread is an answer.
export function addComment(workbook: Workbook, selection: SheetSelection, comment: NewComment, threaded = true): SheetCommand {
  const { index, sheet, active } = selected(workbook, selection), { row, column } = cellAround(sheet, active);
  const cell = cellName(row, column);
  const there = sheet.comments?.find((other) => other.cell === cell && other.parent === undefined);
  if (there && !(threaded && there.threaded)) return nothing(selection);
  const { text, author, date = new Date() } = comment;
  const person = threaded && author !== undefined ? personOf(workbook, author, comment.authorId) : undefined;
  const made: CellComment = {
    id: newGuid(), cell, text: typeof text === 'string' ? richText(text) : text,
    ...(person ? { author: person.id } : author !== undefined && { author }),
    ...(threaded && { threaded, date: date.toISOString().replace('Z', '') }), ...(there && { parent: there.id }),
  };
  return {
    ops: [...person?.ops ?? [], { path: ['sheets', index, 'comments'], at: sheet.comments?.length ?? 0, remove: 0, insert: [made] }],
    selection,
  };
}

// Who comments is a person of the workbook.
function personOf(workbook: Workbook, name: string, wanted?: string): { readonly id: string; readonly ops: readonly Op[] } {
  const { people = {} } = workbook, id = wanted ?? Object.keys(people).find((one) => entryOf(people, one) === name) ?? newGuid();
  return { id, ops: setProps(workbook, ['people'], { [id]: name }) };
}

// Where its comment with this id is.
function placeOf(workbook: Workbook, selection: SheetSelection, id: string): { readonly index: number; readonly item: number } | undefined {
  const { index, sheet } = selected(workbook, selection), item = sheet.comments?.findIndex((comment) => comment.id === id) ?? -1;
  return item < 0 ? undefined : { index, item };
}

// Its text, whether a thread is done, whether a note is always shown.
export function changeComment(
  workbook: Workbook, selection: SheetSelection, id: string,
  change: { readonly text?: string | RichText; readonly resolved?: boolean; readonly visible?: boolean; readonly box?: CellComment['box'] },
): SheetCommand {
  const found = placeOf(workbook, selection, id);
  if (!found) return nothing(selection);
  const { text, ...rest } = change;
  const now = { ...rest, ...(text !== undefined && { text: typeof text === 'string' ? richText(text) : text }) };
  return {
    ops: Object.entries(now).map(([key, value]) => ({
      path: ['sheets', found.index, 'comments', found.item, key], set: value === false ? undefined : value,
    })),
    selection,
  };
}

// The first of a thread takes its answers along.
export function removeComment(workbook: Workbook, selection: SheetSelection, id: string): SheetCommand {
  const found = placeOf(workbook, selection, id);
  if (!found) return nothing(selection);
  const { index } = found, { comments } = workbook.sheets[index]!;
  return { ops: removeWhere(index, 'comments', comments, (comment) => comment.id === id || comment.parent === id), selection };
}
