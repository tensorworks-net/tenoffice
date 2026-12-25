// GETPIVOTDATA. Pivot tables are kept as their cells were last written, so the answer is looked for in those: the column
// and the row whose heads name all that was asked for.
import type { At } from '../signature.ts';
import { toText } from '../coerce.ts';
import type { CellRange } from '../../grid.ts';
import type { PivotTable, Workbook } from '../../model.ts';
import { type Area, intersect, Matrix, REF, type Reference, type Value } from '../values.ts';
import { parseRange } from '../../refs.ts';

function pivotAt(place: Area, { sheets }: Workbook): { readonly pivot?: PivotTable; readonly area: Area } | undefined {
  for (const pivot of sheets[place.sheet]?.pivots ?? []) {
    const range = parseRange(pivot.range), area = range && { sheet: place.sheet, ...range };
    if (area && intersect(area, place)) return { pivot, area };
  }
  return undefined;
}
export const wholePivot = (args: readonly (readonly Area[])[], workbook: Workbook): Area[] => args.flat().flatMap((place) => pivotAt(place, workbook)?.area ?? []);

export function pivotData(at: At, field: Value, { areas: [place] }: Reference, pairs: readonly Value[]): Value {
  if (!place || pairs.length % 2) return REF;
  const { pivot, area: whole } = pivotAt(place, at.book.workbook) ?? { area: { sheet: place.sheet, ...regionAround(at, place) } };
  const table = at.book.remember(whole, 'pivot', () => labelled(at.book.matrix(whole)));
  if (!table) return REF;
  const items = pairs.filter((_, i) => i % 2 === 1).map(textOf), wanted = textOf(field);
  const data = pivot?.dataFields ?? [];
  const names = data.map((one) => (one.name ?? '').toLowerCase()).filter((name) => name === wanted || name.endsWith(` ${wanted}`));
  const isNamed = data.length > 1 || (!pivot && wanted !== '' && table.texts.has(wanted));
  return find(table, items, !isNamed ? [] : names.length ? names : [wanted]) ?? REF;
}

// Not every reader knows of pivot tables. What stands together with the cell will be the one that is meant, as far as it
// has no formulas.
function regionAround(at: At, { sheet, top, left, bottom, right }: Area): CellRange {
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

// The older way to ask: GETPIVOTDATA(A3,"Sum of Sales North 'New York'"), or 'Region[North]' as LibreOffice does.
export function pivotDataByText(at: At, where: Reference, text: Value): Value {
  const items = [...textOf(text).matchAll(/'((?:[^']|'')*)'|[^\s'[\]]*\[([^\]]*)\]|([^\s'[\]]+)/g)].map(([, quoted, item, word]) => quoted?.replaceAll("''", "'") ?? item ?? word!);
  return pivotData(at, null, where, items.flatMap((item) => [null, item]));
}

// Texts are compared without regard to case.
const textOf = (value: Value | undefined): string => String(toText(value ?? null)).toLowerCase();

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
  const firstRow = firstNumberRow(cells), firstColumn = firstNumberColumn(cells, firstRow);
  if (firstRow < 0 || firstColumn < 0) return undefined;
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
const firstNumberRow = (cells: Matrix): number => {
  for (let row = 0; row < cells.rows; row++) if (firstNumberColumn(cells, row) > 0) return row;
  return -1;
};
const firstNumberColumn = (cells: Matrix, row: number): number => {
  for (let column = 1; column < cells.columns; column++) if (typeof cells.at(row, column) === 'number') return column;
  return -1;
};
