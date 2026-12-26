// What a list of operations means for a calculation: which cells were edited, where others have gone, and how much of what
// is known still stands.
import type { Op } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { type GridEdit, HOW, MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Workbook } from '../model.ts';
import { Lines } from './lines.ts';
import { type CellAddress, Moves, saysTheSame } from './moves.ts';

export interface Changes {
  readonly touched: readonly CellAddress[]; // the edited cells, where they are after all operations
  readonly moves: Moves;
  readonly layout: boolean;                // rows were hidden or shown, or a filter says why
  readonly anew: boolean;                  // more has changed than what the rest of this says
  // Rows or columns of one sheet came or went, and the references in all formulas went along. `isBack`: to what they were before
  // these went or came.
  readonly lines: Lines | undefined;
  readonly isBack: boolean;
  readonly places: boolean;                // names, tables or pivot tables have changed, if only in where they are
  readonly alike: boolean;                 // if tables or pivot tables have, it is only that
  readonly hold: boolean;                  // what else there is has not changed, or only its places have
  readonly tables: boolean;                // tables are as they were
  readonly names: boolean;                 // and so are the names of everything: a formula means what it meant
}

// `before` and `after` are the documents before and after `ops`.
export function changesOf(before: Workbook, after: Workbook, ops: readonly Op[]): Changes {
  const moves = new Moves(), lines: Lines[] = [], followed = new Set<number>();
  let touched: CellAddress[] = [];
  let layout = false, tables = true, sheets = true, pivots = true, isBack = false, moved = 0;
  let hold = after.externals === before.externals && after.calculation === before.calculation;
  for (const op of ops) {
    const [root, sheet, part, , property] = op.path;
    const edit = 'edit' in op ? (op.edit as GridEdit) : undefined, move = new Moves();
    if (move.add(op)) {
      moves.add(op);
      moved++;
      touched = touched.flatMap((cell) => move.cell(cell) ?? []);
      if (edit && ('insert' in edit || 'delete' in edit)) lines.push(new Lines(sheet as number, edit));
      sheets &&= part === 'grid';
    } else if (part === 'grid' && edit && 'follows' in edit) {
      const how = edit[HOW];
      isBack ||= how !== undefined && 'before' in how;
      followed.add(sheet as number);
    } else if (part === 'grid' && edit && 'cells' in edit) {
      for (const [row, column] of edit.cells) touched.push({ sheet: sheet as number, row, column });
    } else if (part === 'filter' || (part === 'tables' && property === 'filter') || (part === 'grid' && edit)) layout = true;
    else if (root === undefined || (root === 'sheets' && (part === undefined || part === 'grid'))) hold = false;
    else if (part === 'name') sheets = false;
    else if (part === 'pivots') pivots = false;
    else if (part === 'tables') tables = false;
  }
  const holds = hold, names = after.names === before.names;
  hold &&= names || (after.names.length === before.names.length && after.names.every(({ name, sheet, formula }, i) => {
    const old = before.names[i]!;
    return name === old.name && sheet === old.sheet && saysTheSame(formula, old.formula);
  }));
  const [one] = lines, isSimple = !moved || (moved === 1 && one !== undefined && followed.has(one.sheet) && !pushesOff(before, one));
  return {
    touched, moves, layout, anew: !holds || !sheets || !isSimple, lines: one, isBack, places: !names || !tables || !pivots,
    alike: (tables || sameButPlace(before, after, 'tables')) && (pivots || sameButPlace(before, after, 'pivots')), hold, tables, names: hold && names && tables && sheets && pivots && !after.externals?.length,
  };
}

// Whether all tables or pivot tables are the same ones as before, if in other places.
const sameButPlace = (before: Workbook, after: Workbook, what: 'tables' | 'pivots'): boolean => before.sheets.length === after.sheets.length && after.sheets.every((sheet, i) => {
  const list = sheet[what] ?? [], old = before.sheets[i]![what] ?? [];
  return list === old || (list.length === old.length && list.every((one, j) => one === old[j] || equal({ ...one, range: '' }, { ...old[j], range: '' })));
});

// Whether something is moved past the last row or column.
function pushesOff({ sheets }: Workbook, { sheet, isRows, comes, total }: Lines): boolean {
  const { bottom = 0, right = 0 } = sheets[sheet]?.grid.used ?? {};
  return comes && (isRows ? bottom + total >= MAX_ROWS : right + total >= MAX_COLUMNS);
}
