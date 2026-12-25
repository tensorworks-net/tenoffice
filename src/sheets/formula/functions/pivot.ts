// GETPIVOTDATA. Pivot tables are kept as their cells were last written, so the answer is looked for in those: the column
// and the row whose heads name all that was asked for.
import type { At } from '../signature.ts';
import { sameText, toText } from '../coerce.ts';
import { intersect, Matrix, REF, type Reference, type Value } from '../values.ts';
import { parseRange } from '../../refs.ts';

export function pivotData(at: At, field: Value, { areas: [place] }: Reference, pairs: readonly Value[]): Value {
  const sheet = place && at.book.workbook.sheets[place.sheet];
  const pivot = sheet?.pivots?.find(({ range }) => {
    const area = parseRange(range);
    return area && intersect({ sheet: place!.sheet, ...area }, place!);
  });
  const area = pivot && parseRange(pivot.range);
  if (!area || pairs.length % 2) return REF;
  const cells = at.book.matrix({ sheet: place!.sheet, ...area });
  const items = pairs.filter((_, i) => i % 2 === 1).map(textOf);
  const wanted = textOf(field);
  const data = pivot.dataFields ?? [];
  const names = data.map((one) => one.name ?? '').filter((name) => sameText(name, wanted) || name.toLowerCase().endsWith(` ${wanted.toLowerCase()}`));
  return find(cells, items, data.length > 1 ? names : []) ?? REF;
}

const textOf = (value: Value | undefined): string => String(toText(value ?? null));

// A label counts for the cells under it, or right of it, until the next one at its level.
function find(cells: Matrix, items: readonly string[], fields: readonly string[]): Value | undefined {
  const firstRow = firstNumberRow(cells), firstColumn = firstNumberColumn(cells, firstRow);
  if (firstRow < 0 || firstColumn < 0) return undefined;
  let best: { readonly value: Value; readonly extra: number } | undefined;
  const rowLabels: string[] = [];
  for (let row = firstRow; row < cells.rows; row++) {
    for (let column = 0; column < firstColumn; column++) {
      const label = textOf(cells.at(row, column));
      if (label) rowLabels.splice(column, rowLabels.length, label);
    }
    const columnLabels: string[] = [];
    for (let column = firstColumn; column < cells.columns; column++) {
      for (let head = 0; head < firstRow; head++) {
        const label = textOf(cells.at(head, column));
        if (label) columnLabels.splice(head, columnLabels.length, label);
      }
      const labels = [...rowLabels, ...columnLabels].filter(Boolean);
      const matches = items.every((item) => labels.some((label) => sameText(label, item)))
        && (!fields.length || fields.some((name) => labels.some((label) => label.toLowerCase().includes(name.toLowerCase()))));
      const extra = labels.filter((label) => !items.some((item) => sameText(item, label)) && !/total/i.test(label)).length;
      const value = cells.at(row, column);
      if (matches && value !== null && (!best || extra < best.extra)) best = { value, extra };
    }
  }
  return best?.value;
}
const firstNumberRow = (cells: Matrix): number => {
  for (let row = 0; row < cells.rows; row++) if (typeof cells.at(row, cells.columns - 1) === 'number') return row;
  return -1;
};
const firstNumberColumn = (cells: Matrix, row: number): number => {
  for (let column = 1; column < cells.columns; column++) if (typeof cells.at(row, column) === 'number') return column;
  return -1;
};
