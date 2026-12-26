// A workbook that nobody else is editing: see core/edit/alone.ts. Commands say by themselves what becomes of references, so
// nothing has to be known of them here. Only what is selected is remembered by the names of its cells, and goes with them.
import { applyAll, type Op } from '../../core/document/op.ts';
import { editAlone } from '../../core/edit/alone.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { PlaceIn } from '../../core/edit/replica.ts';
import { MAX_COLUMNS, MAX_ROWS, placesOf, type CellRange, type GridEdit } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { parseRanges, rangesName } from '../refs.ts';
import { landing, shiftRange } from '../shift-places.ts';
import { repair } from './check.ts';

export const editWorkbookAlone = <S = unknown>(workbook: Workbook, options: { readonly joinWithin?: number } = {}): Editing<Workbook, S> =>
  editAlone<Workbook, S>(applyAll(workbook, repair(workbook)), { ...options, follow });

type LinesEdit = Parameters<typeof landing>[0];

function follow<P extends PlaceIn>(place: P, op: Op): P | undefined {
  const { path, offset: _, ...texts } = place;
  if (!('edit' in op) || path[0] !== 'sheets' || path[1] !== op.path[1]) return place;
  const edit = op.edit as GridEdit;
  if (!('insert' in edit || 'delete' in edit)) return place;
  const lines = placesOf(edit).map(([at, count]) => [at, at + count - 1] as const);
  const moved: LinesEdit = 'insert' in edit ? { insert: edit.insert, lines } : { delete: edit.delete, lines };
  return { ...place, ...Object.fromEntries(Object.entries(texts as Record<string, string>).map(([key, text]) => [key, after(text, moved)])) };
}

// Where all of it is gone, the cells that are there now.
function after(text: string, edit: LinesEdit): string {
  const before = parseRanges(text), now = before.flatMap((range) => shiftRange(range, edit) ?? []);
  return before.length ? rangesName(now.length ? now : [nearest(before[0]!, edit)]) : text;
}

function nearest({ top, left }: CellRange, edit: LinesEdit): CellRange {
  const isRows = ('insert' in edit ? edit.insert : edit.delete) === 'rows';
  const row = Math.min(isRows ? landing(edit, top) : top, MAX_ROWS - 1), column = Math.min(isRows ? left : landing(edit, left), MAX_COLUMNS - 1);
  return { top: row, left: column, bottom: row, right: column };
}
