// Tables that are a cell of another one (`table:is-sub-table`), as OpenOffice 1 and 2 wrote cells that were divided. Their
// cells are cells of the table around them, whose rows and columns are divided by theirs.
import { round } from '../../core/odf/values.ts';
import { elements, type XmlElement } from '../../core/package/xml.ts';
import { richText } from '../../core/text/text.ts';
import type { RowProps, Table, TableCell, TableRow } from '../model.ts';

const NEAR = 0.5;                          // points: edges that are nearer than this are one

export function isDivided(cell: XmlElement): boolean {
  const [only, ...others] = elements(cell);
  return only?.name === 'table:table' && only.attributes['table:is-sub-table'] === 'true' && !others.length;
}

// `parts` are the tables in the cells of `table`. If there would be too many columns nothing changes.
export function joinParts(table: Table, parts: ReadonlyMap<TableCell, Table>, most: number): Table {
  const edges = edgesOf(table, parts);
  if (edges.length - 1 > most) return table;
  const at = (x: number): number => edges.findIndex((edge) => x < edge + NEAR);
  const placed = (cells: readonly TableCell[], columns: readonly number[], left: number): readonly PlacedCell[] => {
    let column = 0, x = left;
    return cells.map((cell) => {
      const from = x, first = column;
      column += cell.props.span ?? 1;
      x += sum(columns.slice(first, column));
      return { cell, from, to: x };
    });
  };
  const sized = ({ cell, from, to }: PlacedCell): TableCell => {
    const { span: _, ...props } = cell.props, first = at(from), last = at(to), span = last - first;
    return { ...cell, props: { ...props, width: round(edges[last]! - edges[first]!), ...(span > 1 && { span }) } };
  };
  const rows = table.rows.flatMap((row): readonly TableRow[] => {
    const own = placed(row.cells, table.columns, 0), count = Math.max(1, ...row.cells.map((cell) => parts.get(cell)?.rows.length ?? 1));
    return Array.from({ length: count }, (_, i): TableRow => {
      const cells = own.flatMap(({ cell, from, to }): readonly PlacedCell[] => {
        const part = parts.get(cell);
        if (!part) return [{ cell: over(cell, i, count), from, to }];
        const last = part.rows.length - 1, inner = part.rows[Math.min(i, last)]!;
        return placed(inner.cells, part.columns, from).map((one) => ({ ...one, cell: i < last ? one.cell : over(one.cell, i - last, count - last) }));
      });
      return { ...row, props: count > 1 ? rowProps(row, row.cells.flatMap((cell) => parts.get(cell)?.rows[i] ?? [])) : row.props, cells: cells.map(sized) };
    });
  });
  return { ...table, columns: edges.slice(1).map((edge, i) => round(edge - edges[i]!)), rows };
}

interface PlacedCell { readonly cell: TableCell; readonly from: number; readonly to: number }

const sum = (of: readonly number[]): number => of.reduce((all, one) => all + one, 0);

function edgesOf(table: Table, parts: ReadonlyMap<TableCell, Table>): readonly number[] {
  const all = [0], add = (columns: readonly number[], left: number): void => { columns.reduce((x, width) => { all.push(x + width); return x + width; }, left); };
  add(table.columns, 0);
  for (const { cells } of table.rows) {
    let column = 0;
    for (const cell of cells) {
      const part = parts.get(cell);
      if (part) add(part.columns, sum(table.columns.slice(0, column)));
      column += cell.props.span ?? 1;
    }
  }
  return all.toSorted((a, b) => a - b).filter((edge, i, sorted) => i === 0 || edge - sorted[i - 1]! > NEAR);
}

// The cell in one of the rows that it goes over.
function over(cell: TableCell, row: number, count: number): TableCell {
  if (row > 0) return { props: { ...cell.props, merge: 'continue' }, content: richText() };
  return count > 1 && !cell.props.merge ? { ...cell, props: { ...cell.props, merge: 'start' } } : cell;
}

function rowProps({ props: { height: _, ...props } }: TableRow, inner: readonly TableRow[]): RowProps {
  const highest = inner.flatMap(({ props: { height } }) => height ?? []).toSorted((a, b) => b.points - a.points)[0];
  return { ...props, ...(highest && { height: highest }), ...(inner.some(({ props: { cantSplit } }) => cantSplit) && { cantSplit: true }) };
}
