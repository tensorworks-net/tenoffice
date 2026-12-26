// GETPIVOTDATA where nobody knows what the lines of a pivot table stand for: only its cells are there. The answer is in the
// column and the row whose heads name all that was asked for.
import { minOf } from '../../../core/lists.ts';
import type { CellRange } from '../../grid.ts';
import { toText } from '../coerce.ts';
import type { At } from '../signature.ts';
import type { Area, Matrix, Value } from '../values.ts';

// `names`: how the measure may be called, none if that does not matter. Undefined: there is no such number.
export function numberIn(at: At, place: Area, items: readonly string[], names: (texts: ReadonlySet<string>) => readonly string[]): Value | undefined {
  const table = at.book.remember(place, 'pivot', () => labelled(at.book.matrix(place)));
  return table && find(table, items, names(table.texts));
}

// Texts are compared without regard to case.
export const textOf = (value: Value | undefined): string => String(toText(value ?? null)).toLowerCase();

// Not every reader knows of pivot tables. What stands together with the cell will be the one that is meant, as far as it
// has no formulas.
export function regionAround(at: At, { sheet, top, left, ...end }: Area): CellRange {
  // Of a whole column or row what is in use, or a million empty cells would be looked at for each step
  const { rows = 0, columns = 0 } = at.book.sheets[sheet] ?? {};
  let bottom = Math.max(top, Math.min(end.bottom, rows - 1)), right = Math.max(left, Math.min(end.right, columns - 1));
  const isEmpty = (t: number, l: number, b: number, r: number): boolean => {
    for (let row = t; row <= b; row++) {
      for (let column = l; column <= r; column++) if (at.book.formulaAt(sheet, row, column) === undefined && (at.book.read(sheet, row, column) ?? '') !== '') return false;
    }
    return true;
  };
  for (;;) {
    if (!isEmpty(bottom + 1, Math.max(0, left - 1), bottom + 1, right + 1)) bottom++;
    else if (!isEmpty(Math.max(0, top - 1), right + 1, bottom + 1, right + 1)) right++;
    else if (top > 0 && !isEmpty(top - 1, Math.max(0, left - 1), top - 1, right + 1)) top--;
    else if (left > 0 && !isEmpty(Math.max(0, top - 1), left - 1, bottom + 1, left - 1)) left--;
    else return { top, left, bottom, right };
  }
}

// The cells of a pivot table, with the labels that count for each row and column of its numbers.
interface Labelled {
  readonly cells: Matrix;
  readonly firstRow: number;
  readonly firstColumn: number;
  readonly rows: readonly (readonly string[])[];
  readonly columns: readonly (readonly string[])[];
  readonly texts: ReadonlySet<string>;     // all there are
}

function labelled(cells: Matrix): Labelled | undefined {
  const starts = Array.from({ length: cells.rows }, (_, row) => firstNumberColumn(cells, row)), firstRow = starts.findIndex((column) => column > 0);
  if (firstRow < 0) return undefined;
  const firstColumn = minOf(starts.filter((column) => column > 0)); // the first row may have no number there
  // A label counts for the cells under it, or right of it, until the next one at its level.
  const labels = (lines: number, levels: number, at: (line: number, level: number) => Value): string[][] => {
    const known: string[] = [];
    return Array.from({ length: lines }, (_, line) => {
      for (let level = 0; level < levels; level++) {
        const label = textOf(at(line, level));
        if (label) known.splice(level, known.length, label);
      }
      return known.filter(Boolean);
    });
  };
  return {
    cells, firstRow, firstColumn,
    rows: labels(cells.rows - firstRow, firstColumn, (line, level) => cells.at(firstRow + line, level)),
    columns: labels(cells.columns - firstColumn, firstRow, (line, level) => cells.at(level, firstColumn + line)),
    texts: new Set(cells.values.filter((value) => typeof value === 'string').map(textOf)),
  };
}

// The number whose labels have all the items and the field, and the fewest others.
function find({ cells, firstRow, firstColumn, rows, columns }: Labelled, items: readonly string[], fields: readonly string[]): Value | undefined {
  const judge = (labels: readonly string[]) => ({
    labels, missing: items.filter((item) => !labels.includes(item)),
    isNamed: !fields.length || fields.some((name) => labels.some((label) => label.includes(name))),
    extra: labels.filter((label) => !items.includes(label) && !label.includes('total')).length,
  });
  const across = columns.map(judge);
  let best: Value | undefined, fewest = Infinity;
  for (const [row, labels] of rows.entries()) {
    const down = judge(labels);
    for (const [column, one] of across.entries()) {
      const extra = down.extra + one.extra;
      if (extra >= fewest || !(down.isNamed || one.isNamed) || !down.missing.every((item) => one.labels.includes(item))) continue;
      const value = cells.at(firstRow + row, firstColumn + column);
      if (value !== null) [best, fewest] = [value, extra];
    }
  }
  return best;
}
const firstNumberColumn = (cells: Matrix, row: number): number => {
  for (let column = 1; column < cells.columns; column++) if (typeof cells.at(row, column) === 'number') return column;
  return -1;
};
