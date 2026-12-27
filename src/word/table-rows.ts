import type { Table, TableBorders, TableRow } from './model.ts';

// Horizontal merges in the older formats (and w:hMerge) keep the sides of the first cell,
// except for the end. Word 2021 takes that from the last cell even when it has no border.
interface Bordered { borders?: TableBorders }
export function withLastBorder<P extends Bordered>(first: P, last: Bordered): P {
  const end = last.borders?.end;
  if (end === first.borders?.end) return first;
  const joined = { ...first }, borders = { ...first.borders };
  if (end) borders.end = end;
  else delete borders.end;
  if (Object.keys(borders).length) joined.borders = borders;
  else delete joined.borders;
  return joined;
}

// In both of Word's formats at most 63 cells can stand side by side. A damaged row can have
// many more (forcepoint92.doc). Keep the rest in reading order on the following rows.
export function withShortRows(table: Table): Table {
  const limit = 63;
  if (!table.rows.some(({ cells }) => cells.length > limit)) return table;
  const rows: TableRow[] = [];
  for (const row of table.rows) {
    const { cells, props } = row;
    if (cells.length <= limit) { rows.push(row); continue; }
    const { start, end } = props.controls ?? {};
    for (let i = 0; i < cells.length; i += limit) {
      const controls = { ...(start && !i && { start }), ...(end && i + limit >= cells.length && { end }) };
      rows.push({ props: props.controls ? { ...props, controls } : props, cells: cells.slice(i, i + limit) });
    }
  }
  return { ...table, rows };
}
