// What can be seen of a selection. A command never changes what a filter hides, for nobody would notice: `seen` stands for
// `selected` in all that writes into every selected cell. What somebody hid is changed like the rest.
import type { Op } from '../../core/document/op.ts';
import type { CellRange, GridEdit } from '../grid.ts';
import type { AutoFilter, Sheet, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { isIn, select, selected, type SheetSelection } from './selection.ts';

export type Lines = readonly [first: number, last: number];

// The selection without all that is hidden (Alt+;), or only without what a filter hides. If nothing is left, all of it.
export function visibleCells(workbook: Workbook, selection: SheetSelection, onlyFiltered = false): SheetSelection {
  const { index, sheet, ranges, active } = selected(workbook, selection), { grid } = sheet;
  const gaps = (infos: typeof grid.rowInfos | typeof grid.columnInfos): Lines[] =>
    infos.flatMap(({ at, count, info }): Lines[] => (info.hidden ? [[at, at + count - 1]] : []));
  const left = ranges.flatMap((range) => {
    const rows = onlyFiltered ? visible(sheet, [range.top, range.bottom]) : cut([range.top, range.bottom], gaps(grid.rowInfos));
    const columns = onlyFiltered ? [[range.left, range.right] as const] : cut([range.left, range.right], gaps(grid.columnInfos));
    return rows.flatMap(([top, bottom]) => columns.map(([left, right]) => ({ top, left, bottom, right })));
  });
  return left.length ? select(index, left, left.some((range) => isIn(range, active.row, active.column)) ? active : undefined) : selection;
}

export const seen = (workbook: Workbook, selection: SheetSelection): ReturnType<typeof selected> =>
  selected(workbook, filtersOf(selected(workbook, selection).sheet).length ? visibleCells(workbook, selection, true) : selection);

// The rows that a filter leaves.
export function visible(sheet: Sheet, [first, last]: Lines): Lines[] {
  const filters = filtersOf(sheet).sort((a, b) => a.top - b.top), gaps: Lines[] = [];
  for (const { at, count, info } of filters.length ? sheet.grid.rowInfos : []) {
    if (!info.hidden) continue;
    for (const { top, bottom } of filters) {
      const from = Math.max(at, top + 1), to = Math.min(at + count - 1, bottom);
      if (from <= to) gaps.push([from, to]);
    }
  }
  const left = cut([first, last], gaps);
  return left.length ? left : [[first, last]];
}

const filtersOf = ({ filter, tables = [] }: Sheet): CellRange[] =>
  [filter, ...tables.map((table) => table.filter)].flatMap((one) => rangeOf(one) ?? []);
const rangeOf = (filter: AutoFilter | undefined): CellRange | undefined =>
  (Object.keys(filter?.columns ?? {}).length ? parseRange(filter!.range) : undefined);

// Whether a row is hidden by a filter.
export function isFiltered(sheet: Sheet): (row: number) => boolean {
  const filters = filtersOf(sheet);
  return (row) => filters.some(({ top, bottom }) => row > top && row <= bottom) && sheet.grid.row(row)?.hidden === true;
}

// What is left of some lines without others, which are in order.
function cut([first, last]: Lines, gaps: readonly Lines[]): Lines[] {
  const left: Lines[] = [];
  let next = first;
  for (const [from, to] of gaps) {
    if (from > last) break;
    if (from > next) left.push([next, from - 1]);
    next = Math.max(next, to + 1);
  }
  if (next <= last) left.push([next, last]);
  return left;
}

// The rows that a filter hides, for when it goes: nothing would be left to show them again.
export function unfiltered(index: number, sheet: Sheet, filter: AutoFilter | undefined): Op[] {
  const range = rangeOf(filter);
  return range ? showRows(index, sheet, range, () => true) : [];
}

// Shows the rows of a filtered list, below its header, that are to be seen, and hides the others.
export function showRows(
  index: number, { grid }: Pick<Sheet, 'grid'>, { top, bottom }: CellRange, isShown: (row: number) => boolean,
): Op[] {
  const { at, count } = grid.rowInfos.at(-1) ?? { at: 0, count: 1 };
  const ops: Op[] = [], last = Math.min(bottom, Math.max(grid.used?.bottom ?? 0, at + count - 1));
  let start = top + 1, change: boolean | undefined; // what the rows from `start` on are to be
  const end = (row: number): void => {
    if (change === undefined) return;
    const edit: GridEdit = { rows: { hidden: change || null }, at: start, count: row - start };
    ops.push({ path: ['sheets', index, 'grid'], edit });
  };
  for (let row = top + 1; row <= last; row++) {
    const hidden = !isShown(row), next = hidden === (grid.row(row)?.hidden === true) ? undefined : hidden;
    if (next === change) continue;
    end(row);
    [start, change] = [row, next];
  }
  end(last + 1);
  return ops;
}
