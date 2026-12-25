// What is copied: the workbook as it was at that moment, which costs nothing as it never changes, and which of its cells.
import type { Scalar, Sheet, Workbook } from '../model.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import { contains, intersection, parseRange } from '../refs.ts';
import { cellRange, isIn, select, selected, valuesOf, type EditContext, type SheetSelection } from './selection.ts';

type Lines = readonly [first: number, last: number];

export interface CellClip {
  readonly workbook: Workbook;
  readonly sheet: number;
  readonly rows: readonly Lines[];         // those copied, in order: selected ones next to each other, without what a filter hides
  readonly columns: readonly Lines[];
  readonly results: ReadonlyMap<number, Scalar>; // of formulas, by `keyOf`
  readonly filled: readonly Filled[];
}

// Cells that one formula fills. If it is not copied with them, they are values.
export interface Filled {
  readonly range: CellRange;
  readonly isWhole: boolean;
}

export const keyOf = (row: number, column: number): number => row * MAX_COLUMNS + column;

// Undefined if the ranges do not fit together: several must have the same rows or the same columns.
export function copy(workbook: Workbook, selection: SheetSelection, context: EditContext = {}): CellClip | undefined {
  const { index, sheet, ranges } = selected(workbook, selection), first = ranges[0]!;
  const sameColumns = ranges.every(({ left, right }) => left === first.left && right === first.right);
  const sameRows = ranges.every(({ top, bottom }) => top === first.top && bottom === first.bottom);
  if (!sameColumns && !sameRows) return undefined;
  const inOrder = (lines: Lines[]): Lines[] => lines.sort((a, b) => a[0] - b[0]);
  const rows = sameColumns ? inOrder(ranges.map(({ top, bottom }) => [top, bottom])) : [[first.top, first.bottom] as const];
  const columns = sameColumns ? [[first.left, first.right] as const] : inOrder(ranges.map(({ left, right }) => [left, right]));
  const results = new Map<number, Scalar>(), filled: Filled[] = [], values = valuesOf(workbook, context);
  sheet.grid.eachFormula((row, column, { array, table, dynamic }) => {
    const area = dynamic ? context.calculation?.spill(index, row, column) : parseRange(array ?? table?.range ?? '');
    const own = cellRange({ row, column });
    if (area) filled.push({ range: area, isWhole: !table && ranges.some((range) => contains(range, dynamic ? own : area)) });
    for (const range of ranges) {
      const part = intersection(range, area ?? own);
      if (!part) continue;
      for (let r = part.top; r <= part.bottom; r++) {
        for (let c = part.left; c <= part.right; c++) {
          const value = values.value(index, r, c);
          if (value !== undefined) results.set(keyOf(r, c), value);
        }
      }
    }
  });
  return {
    workbook, sheet: index, rows: rows.flatMap((lines) => visible(sheet, lines)), columns, results,
    filled: filled.filter(({ range }) => ranges.some((one) => intersection(one, range))),
  };
}

// The rows that a filter leaves. Rows that someone hid are copied like others.
function visible(sheet: Sheet, [first, last]: Lines): Lines[] {
  const filters = filtersOf(sheet);
  let left: Lines[] = [[first, last]];
  if (!filters.length) return left;
  for (const { at, count, info } of sheet.grid.rowInfos) {
    if (!info.hidden) continue;
    for (const filter of filters) {
      const from = Math.max(at, filter.top + 1), to = Math.min(at + count - 1, filter.bottom);
      if (from <= to) left = left.flatMap((lines) => cut(lines, [[from, to]]));
    }
  }
  return left.length ? left : [[first, last]];
}

const filtersOf = ({ filter, tables = [] }: Sheet): CellRange[] => [filter, ...tables.map((table) => table.filter)].flatMap((one) => {
  const range = one?.columns && Object.keys(one.columns).length ? parseRange(one.range) : undefined;
  return range ? [range] : [];
});

// Whether a row is hidden by a filter.
export function isFiltered(sheet: Sheet): (row: number) => boolean {
  const filters = filtersOf(sheet);
  return (row) => filters.some(({ top, bottom }) => row > top && row <= bottom) && sheet.grid.row(row)?.hidden === true;
}

// The selection without what cannot be seen, for commands that are to leave that alone: all that is hidden (Alt+;), or
// only what a filter hides, which clearing, formatting and deleting never touch.
export function visibleCells(workbook: Workbook, selection: SheetSelection, onlyFiltered = false): SheetSelection {
  const { index, sheet, ranges, active } = selected(workbook, selection), { grid } = sheet;
  const gaps = (infos: typeof grid.rowInfos | typeof grid.columnInfos): Lines[] =>
    infos.flatMap(({ at, count, info }): Lines[] => (info.hidden ? [[at, at + count - 1]] : []));
  const seen = ranges.flatMap((range) => {
    const rows = onlyFiltered ? visible(sheet, [range.top, range.bottom]) : cut([range.top, range.bottom], gaps(grid.rowInfos));
    const columns = onlyFiltered ? [[range.left, range.right] as const] : cut([range.left, range.right], gaps(grid.columnInfos));
    return rows.flatMap(([top, bottom]) => columns.map(([left, right]) => ({ top, left, bottom, right })));
  });
  return seen.length ? select(index, seen, seen.some((range) => isIn(range, active.row, active.column)) ? active : undefined) : selection;
}

// What is left of some lines without others.
function cut(lines: Lines, gaps: readonly Lines[]): Lines[] {
  return gaps.reduce<readonly Lines[]>((left, [from, to]) => left.flatMap(([a, b]): Lines[] => {
    if (b < from || a > to) return [[a, b]];
    return [...(a < from ? [[a, from - 1] as const] : []), ...(b > to ? [[to + 1, b] as const] : [])];
  }), [lines]) as Lines[];
}

export const countOf = (lines: readonly Lines[]): number => lines.reduce((sum, [first, last]) => sum + last - first + 1, 0);

// The pieces of the source that hang together, and where each is in what is copied.
export interface Piece {
  readonly range: CellRange;
  readonly row: number;
  readonly column: number;
}
export function piecesOf({ rows, columns }: Pick<CellClip, 'rows' | 'columns'>): Piece[] {
  const pieces: Piece[] = [];
  let row = 0;
  for (const [top, bottom] of rows) {
    let column = 0;
    for (const [left, right] of columns) {
      pieces.push({ range: { top, left, bottom, right }, row, column });
      column += right - left + 1;
    }
    row += bottom - top + 1;
  }
  return pieces;
}

export const wholeOf = ({ rows, columns }: Pick<CellClip, 'rows' | 'columns'>): 'rows' | 'columns' | undefined =>
  (rows[0]![0] === 0 && rows[0]![1] === MAX_ROWS - 1 ? 'columns'
    : columns[0]![0] === 0 && columns[0]![1] === MAX_COLUMNS - 1 ? 'rows'
    : undefined);

// A range of the source where it is in the copy that begins at a place: in several parts, if rows between were not copied.
export function translated(
  clip: CellClip, range: CellRange, to: { readonly row: number; readonly column: number }, transpose = false,
): CellRange[] {
  return piecesOf(clip).flatMap((piece): CellRange[] => {
    const part = intersection(range, piece.range);
    if (!part) return [];
    const top = piece.row + part.top - piece.range.top, left = piece.column + part.left - piece.range.left;
    const height = part.bottom - part.top, width = part.right - part.left;
    return [transpose
      ? { top: to.row + left, left: to.column + top, bottom: to.row + left + width, right: to.column + top + height }
      : { top: to.row + top, left: to.column + left, bottom: to.row + top + height, right: to.column + left + width }];
  });
}
