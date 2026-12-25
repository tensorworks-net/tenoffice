// What a list of operations means for a calculation: which cells were edited, where others have gone, and how much of what
// is known still stands.
import type { Op } from '../../core/document/op.ts';
import type { GridEdit } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { type CellAddress, Moves, saysTheSame } from './moves.ts';

export type CellEdits = Extract<GridEdit, { cells: unknown }>['cells'];

export interface Changes {
  readonly edits: readonly { readonly sheet: number; readonly cells: CellEdits }[];
  readonly touched: readonly CellAddress[]; // the edited cells, where they are after all operations
  readonly moves: Moves;
  readonly layout: boolean;                // rows were hidden or shown, or a filter says why
  readonly rebuild: boolean;               // places have changed, or what names, tables and pivot tables stand for
  readonly hold: boolean;                  // what else there is has not changed, or only its places have
  readonly tables: boolean;                // tables are as they were
  readonly names: boolean;                 // and so are the names of everything: a formula means what it meant
}

// `before` and `after` are the documents before and after `ops`.
export function changesOf(before: Workbook, after: Workbook, ops: readonly Op[]): Changes {
  const edits: { readonly sheet: number; readonly cells: CellEdits }[] = [], moves = new Moves();
  let touched: CellAddress[] = [];
  let layout = false, rebuild = false, tables = true, sheets = true;
  let hold = after.externals === before.externals && after.calculation === before.calculation;
  for (const op of ops) {
    const [root, sheet, part, , property] = op.path;
    const edit = 'edit' in op ? (op.edit as GridEdit) : undefined, move = new Moves();
    if (move.add(op)) {
      moves.add(op);
      touched = touched.flatMap((cell) => move.cell(cell) ?? []);
      rebuild = true;
      sheets &&= part === 'grid';
    } else if (part === 'grid' && edit && 'cells' in edit) {
      edits.push({ sheet: sheet as number, cells: edit.cells });
      for (const [row, column] of edit.cells) touched.push({ sheet: sheet as number, row, column });
    } else if (part === 'filter' || (part === 'tables' && property === 'filter') || (part === 'grid' && edit)) layout = true;
    else if (root === undefined || (root === 'sheets' && (part === undefined || part === 'grid'))) hold = false;
    else if (part === 'name' || part === 'pivots') rebuild = !(sheets = false);
    else if (part === 'tables') rebuild = !(tables = false);
  }
  const names = after.names === before.names;
  hold &&= names || (after.names.length === before.names.length && after.names.every(({ name, sheet, formula }, i) => {
    const old = before.names[i]!;
    return name === old.name && sheet === old.sheet && saysTheSame(formula, old.formula);
  }));
  return { edits, touched, moves, layout, rebuild: rebuild || !names || !hold, hold, tables, names: hold && names && tables && sheets && !after.externals?.length };
}
