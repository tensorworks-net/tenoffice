// The values that a chart or a sparkline shows. They are remembered for as long as they stay the same, and so are those
// of the rows and columns that are not hidden.
import type { Area } from '../formula/values.ts';
import type { Scalar, Sheet } from '../model.ts';
import type { CellSource } from './environment.ts';
import { memoize } from './memo.ts';

export interface AreaValues {
  readonly rows: readonly number[];
  readonly columns: readonly number[];
  readonly values: readonly (readonly (Scalar | undefined)[])[]; // by row, then column
}

// What says which rows and columns are hidden: a `SheetGeometry`, in which these have no size.
export interface Shown {
  readonly rows: { readonly size: (row: number) => number };
  readonly columns: { readonly size: (column: number) => number };
}

const MOST_ROWS = 100_000, MAX_ROW = 1_048_575;

const visibleOf = memoize(({ rows, columns, values }: AreaValues, geometry: Shown): AreaValues => {
  const r = rows.flatMap((row, i) => (geometry.rows.size(row) ? [i] : []));
  const c = columns.flatMap((column, i) => (geometry.columns.size(column) ? [i] : []));
  if (r.length === rows.length && c.length === columns.length) return { rows, columns, values };
  return { rows: r.map((i) => rows[i]!), columns: c.map((i) => columns[i]!), values: r.map((i) => c.map((j) => values[i]![j])) };
});

const upTo = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

// With `geometry` only those that can be seen. Of whole columns only the part that is used counts.
export function valuesIn(cells: CellSource, sheet: Sheet | undefined, area: Area, geometry?: Shown): AreaValues {
  const { top, left, right } = area;
  const bottom = Math.min(area.bottom === MAX_ROW ? sheet?.grid.used?.bottom ?? top : area.bottom, top + MOST_ROWS - 1);
  const all = cells.remember({ ...area, bottom }, 'values', (): AreaValues => {
    const rows = upTo(top, bottom), columns = upTo(left, right);
    return { rows, columns, values: rows.map((row) => columns.map((column) => cells.value(area.sheet, row, column))) };
  });
  return geometry ? visibleOf(all, geometry) : all;
}
