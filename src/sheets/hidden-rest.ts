// Rows that are hidden down to the last one, as LibreOffice's users have them below a form. Excel has one setting for that;
// written row by row they would be a million entries in each sheet.
import { type CellRange, type Grid, gridFrom, MAX_COLUMNS, WHOLE_SHEET } from './grid.ts';
import type { RowInfo, Sheet } from './model.ts';
import { append, type Stretch } from './stretches.ts';

const VISIBLE: RowInfo = { hidden: false };

// Naming a blank row can make it follow the column fonts instead of the default height. Keep the latter where known.
function blankRow({ grid, defaults }: Sheet): RowInfo {
  if (defaults?.rowHeight === undefined) return VISIBLE;
  const fixed: RowInfo = { height: defaults.rowHeight, custom: true };
  if (defaults.custom) return grid.rowInfos.some(({ info }) => info.height !== undefined) ? fixed : VISIBLE;
  if (defaults.heightFromColumns) return VISIBLE;
  let styled = 0;
  for (const { count, info: { format } } of grid.columnInfos) if (format?.font || format?.style) styled += count;
  return styled && styled < MAX_COLUMNS ? fixed : VISIBLE;
}

function* occupied(grid: Grid, top: number, bottom: number, right: number): Generator<number> {
  let previous = -1;
  for (const [row] of grid.cells({ top, left: 0, bottom, right })) if (row !== previous) yield (previous = row);
}

// The sheet with `zeroHeight` for them: then the rows above that nothing was said of must be named, for they show.
export function withHiddenRest(sheet: Sheet, { bottom, right }: Pick<CellRange, 'bottom' | 'right'> = WHOLE_SHEET): Sheet {
  const { grid, defaults } = sheet, last = grid.rowInfos.at(-1);
  if (!last || defaults?.zeroHeight || last.at > bottom || last.at + last.count <= bottom || !isOnlyHidden(last.info)) return sheet;
  // It is only worth naming the visible rows if that saves more rows than it adds.
  const rows: Stretch<RowInfo>[] = [], blank = blankRow(sheet);
  let next = 0, saved = bottom + 1 - last.at;
  for (const stretch of grid.rowInfos) {
    if (stretch.at > next) {
      saved -= stretch.at - next;
      if (saved <= 0) return sheet;
      if (blank !== VISIBLE) {
        for (const row of occupied(grid, next, stretch.at - 1, right)) {
          if (row > next) append(rows, { at: next, count: row - next, info: blank });
          append(rows, { at: row, count: 1, info: VISIBLE });
          next = row + 1;
        }
      }
      if (stretch.at > next) append(rows, { at: next, count: stretch.at - next, info: blank });
    }
    if (stretch === last) break;
    append(rows, stretch);
    next = stretch.at + stretch.count;
  }
  // A row with cells will be named anyway, so it has to say that it is hidden.
  for (const row of occupied(grid, last.at, bottom, right)) {
    if (--saved <= 0) return sheet;
    append(rows, { at: row, count: 1, info: last.info });
  }
  return { ...sheet, grid: gridFrom({ ...grid.lists, rows }), defaults: { ...defaults, zeroHeight: true } };
}

// Empty rows represented by zeroHeight cannot remember their own height or thick border flags when shown again.
const isOnlyHidden = ({ hidden, format, level, collapsed }: RowInfo): boolean => hidden === true && !format && !level && !collapsed;
