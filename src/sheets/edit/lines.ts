// Rows and columns, for commands that treat both alike.
import type { Op } from '../../core/document/op.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange, type Grid, type GridEdit } from '../grid.ts';
import type { ColumnInfo, RowInfo } from '../model.ts';

export type Axis = 'rows' | 'columns';
export type Lines = readonly [first: number, last: number];

export const linesOf = (axis: Axis, { top, left, bottom, right }: CellRange): Lines => (axis === 'rows' ? [top, bottom] : [left, right]);
export const limitOf = (axis: Axis): number => (axis === 'rows' ? MAX_ROWS : MAX_COLUMNS);
export const wholeLines = (axis: Axis, first: number, last: number): CellRange =>
  (axis === 'rows'
    ? { top: first, bottom: last, left: 0, right: MAX_COLUMNS - 1 }
    : { left: first, right: last, top: 0, bottom: MAX_ROWS - 1 });

// The rows or columns that some ranges reach over, each once, from the first on.
export function linesIn(axis: Axis, ranges: readonly CellRange[]): Lines[] {
  const result: [number, number][] = [];
  for (const [first, last] of ranges.map((range) => linesOf(axis, range)).sort((a, b) => a[0] - b[0])) {
    const before = result.at(-1);
    if (before && first <= before[1] + 1) before[1] = Math.max(before[1], last);
    else result.push([first, last]);
  }
  return result;
}

export const infoAt = (grid: Grid, axis: Axis, at: number): RowInfo & ColumnInfo | undefined =>
  (axis === 'rows' ? grid.row(at) : grid.column(at));

// The stretches from one line to another that have the same properties, also those that have none.
export function* stretches(
  grid: Grid, axis: Axis, [first, last]: Lines,
): Generator<{ readonly from: number; readonly to: number; readonly info: RowInfo & ColumnInfo }> {
  let from = first;
  for (const { at, count, info } of axis === 'rows' ? grid.rowInfos : grid.columnInfos) {
    if (at + count <= from) continue;
    if (at > last) break;
    if (at > from) yield { from, to: at - 1, info: {} };
    yield { from: Math.max(at, from), to: Math.min(at + count - 1, last), info };
    from = at + count;
  }
  if (from <= last) yield { from, to: last, info: {} };
}

type Change = { readonly [K in keyof (RowInfo & ColumnInfo)]?: (RowInfo & ColumnInfo)[K] | null };

// Gives lines other properties, each as `change` says. Those that have them already are left out, and neighbors that get
// the same go together.
export function changeLines(
  index: number, grid: Grid, axis: Axis, lines: Lines, change: (info: RowInfo & ColumnInfo, from: number) => Change,
): Op[] {
  const edits: { at: number; count: number; change: Change }[] = [];
  for (const { from, to, info } of stretches(grid, axis, lines)) {
    const isNew = ([key, value]: [string, unknown]): boolean => (value ?? undefined) !== info[key as keyof typeof info];
    const wanted = Object.fromEntries(Object.entries(change(info, from)).filter(isNew));
    const last = edits.at(-1);
    if (!Object.keys(wanted).length) continue;
    if (last && last.at + last.count === from && JSON.stringify(last.change) === JSON.stringify(wanted)) last.count += to - from + 1;
    else edits.push({ at: from, count: to - from + 1, change: wanted });
  }
  return edits.map(({ at, count, change }) => ({
    path: ['sheets', index, 'grid'],
    edit: (axis === 'rows' ? { rows: change, at, count } : { columns: change, at, count }) as GridEdit,
  }));
}
