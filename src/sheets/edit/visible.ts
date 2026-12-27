// What can be seen of a selection. A command never changes what a filter hides, for nobody would notice: `seen` stands for
// `selected` in all that writes into every selected cell. What somebody hid is changed like the rest.
import type { Op } from '../../core/document/op.ts';
import type { CellRange } from '../grid.ts';
import { memoize } from '../layout/memo.ts';
import type { AutoFilter, Sheet, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { isSubtotal } from './formulas.ts';
import { LineEdits, linesIn, seenAs } from './lines.ts';
import { isIn, select, selected, type Selected, type SheetSelection } from './selection.ts';

export type Lines = readonly [first: number, last: number];

// Alt+; needs a selection even when nothing is left. Commands that write must then use no cells at all.
export function visibleCells(workbook: Workbook, selection: SheetSelection, onlyFiltered = false): SheetSelection {
  const { index, ranges, active } = remaining(selected(workbook, selection), onlyFiltered);
  return ranges.length ? select(index, ranges, active) : selection;
}

export function seen(workbook: Workbook, selection: SheetSelection): Selected {
  const all = selected(workbook, selection);
  return filteredRows(all.sheet).length ? remaining(all, true) : all;
}

function remaining(all: Selected, onlyFiltered: boolean): Selected {
  const { sheet, ranges, active } = all, { grid } = sheet;
  const gaps = (infos: typeof grid.rowInfos | typeof grid.columnInfos, hideMissing = false): Lines[] => {
    const hidden: Lines[] = [];
    let next = 0;
    for (const { at, count, info } of infos) {
      if (hideMissing && next < at) hidden.push([next, at - 1]);
      next = at + count;
      if (info.hidden) hidden.push([at, next - 1]);
    }
    if (hideMissing) hidden.push([next, Infinity]);
    return hidden;
  };
  const hiddenRows = onlyFiltered ? filteredRows(sheet) : gaps(grid.rowInfos, sheet.defaults?.zeroHeight);
  const hiddenColumns = onlyFiltered ? [] : gaps(grid.columnInfos);
  const left = ranges.flatMap((range) => {
    const rows = cut([range.top, range.bottom], hiddenRows);
    const columns = cut([range.left, range.right], hiddenColumns);
    return rows.flatMap(([top, bottom]) => columns.map(([left, right]) => ({ top, left, bottom, right })));
  });
  const first = left[0];
  return { ...all, ranges: left, active: first && !left.some((range) => isIn(range, active.row, active.column))
    ? { row: first.top, column: first.left } : active };
}

// The rows that a filter leaves.
export const visible = (sheet: Sheet, lines: Lines): Lines[] => cut(lines, filteredRows(sheet));

// A selection of visible cells can be thousands of pieces. Intersect the filters with hidden rows just once.
const filteredRows = memoize((sheet: Sheet): Lines[] => {
  const filters = [sheet.filter, ...(sheet.tables ?? []).map((table) => table.filter)];
  const lines = linesIn('rows', filters.flatMap((filter) => {
    const range = rangeOf(sheet, filter);
    return range && range.top < range.bottom ? [{ ...range, top: range.top + 1 }] : [];
  }));
  const gaps: Lines[] = [];
  let first = 0;
  for (const { at, count, info } of sheet.grid.rowInfos) {
    if (first === lines.length) break;
    if (!info.hidden) continue;
    while (first < lines.length && lines[first]![1] < at) first++;
    for (let i = first; i < lines.length; i++) {
      const [from, to] = lines[i]!;
      if (from >= at + count) break;
      gaps.push([Math.max(at, from), Math.min(at + count - 1, to)]);
    }
  }
  return gaps;
});

// A hidden dropdown button alone says nothing about which rows are filtered out.
export const hasCriteria = ({ columns }: AutoFilter): boolean => Object.values(columns ?? {}).some(({ type }) => type !== 'none');
function rangeOf(sheet: Sheet, filter: AutoFilter | undefined): CellRange | undefined {
  const range = filter && hasCriteria(filter) && parseRange(filter.range);
  return range ? filterData(sheet, filter, range) : undefined;
}

// A final SUBTOTAL is part of the worksheet filter's address but outside its data. Tables already exclude their totals.
export function filterData(sheet: Sheet, filter: AutoFilter, range: CellRange): CellRange {
  if (filter !== sheet.filter || range.bottom === range.top) return range;
  for (const [, , { formula }] of sheet.grid.cells({ ...range, top: range.bottom })) {
    if (isSubtotal(formula)) return { ...range, bottom: range.bottom - 1 };
  }
  return range;
}

// Whether a row is hidden by a filter.
export function isFiltered(sheet: Sheet): (row: number) => boolean {
  const gaps = filteredRows(sheet);
  return (row) => (gaps[firstGap(gaps, row)]?.[0] ?? Infinity) <= row;
}

function firstGap(gaps: readonly Lines[], line: number): number {
  let low = 0, high = gaps.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (gaps[mid]![1] < line) low = mid + 1;
    else high = mid;
  }
  return low;
}

// What is left of some lines without others, which are in order.
function cut([first, last]: Lines, gaps: readonly Lines[]): Lines[] {
  const left: Lines[] = [];
  let next = first;
  for (let i = firstGap(gaps, first); i < gaps.length; i++) {
    const [from, to] = gaps[i]!;
    if (from > last) break;
    if (from > next) left.push([next, from - 1]);
    next = Math.max(next, to + 1);
  }
  if (next <= last) left.push([next, last]);
  return left;
}

// The rows that a filter hides, for when it goes: nothing would be left to show them again.
export function unfiltered(index: number, sheet: Sheet, filter: AutoFilter | undefined): Op[] {
  const range = rangeOf(sheet, filter);
  return range ? showRows(index, sheet, range, () => true) : [];
}

// Shows the rows of a filtered list, below its header, that are to be seen, and hides the others.
export function showRows(
  index: number, sheet: Sheet, { top, bottom }: CellRange, isShown: (row: number) => boolean,
): Op[] {
  const { grid } = sheet;
  const { at, count } = grid.rowInfos.at(-1) ?? { at: 0, count: 1 };
  const edits = new LineEdits('rows'), last = Math.min(bottom, Math.max(grid.used?.bottom ?? 0, at + count - 1));
  let start = top + 1, change: boolean | undefined; // what the rows from `start` on are to be
  const end = (row: number): void => {
    if (change !== undefined) edits.add(start, row - start, { hidden: change || seenAs(sheet, 'rows') });
  };
  for (let row = top + 1; row <= last; row++) {
    const hidden = !isShown(row), next = hidden === (grid.row(row)?.hidden === true) ? undefined : hidden;
    if (next === change) continue;
    end(row);
    [start, change] = [row, next];
  }
  end(last + 1);
  return edits.ops(index);
}
