// Which pages of a long table are still good after an edit in it. A page goes by the rows that are on it and the first that did
// not fit, with their heights, by the header rows, and by the columns. If those are the same, so is the page.
import { copied } from '../../core/paint/tags.ts';
import type { Context } from './context.ts';
import { isDynamic } from './formatter.ts';
import { sameEdges, type MeasuredTable } from './measure-table.ts';
import type { Cursor, LaidPage } from './types.ts';

export interface EditedTable {
  readonly endsBefore: (page: LaidPage) => boolean; // all that the page goes by is above what was edited,
  readonly beginsAfter: (page: LaidPage) => boolean; // or below it
  readonly kept: (page: LaidPage) => LaidPage;       // such a page as one of the table as it is now
}

// `index`: the block, which is the only one that is another than before.
export function editedTable(before: Context, after: Context, index: number): EditedTable | undefined {
  if (before.document.body.blocks[index]!.type !== 'table' || after.document.body.blocks[index]!.type !== 'table') return undefined;
  const old = before.source.body.format(index), now = after.source.body.format(index);
  if (old.kind !== 'table' || now.kind !== 'table' || old.props !== now.props || old.props.floating) return undefined;
  const known = before.memory.tables.get(old);
  if (!known || isDynamic(now)) return undefined;
  const a = known.measured, b = after.table(now, known.available, after.anywhere), most = Math.min(old.rows.length, now.rows.length);
  if (a.x !== b.x || a.headerRows !== b.headerRows || !sameEdges(a.grid.edges, b.grid.edges)) return undefined;

  const same = (i: number, j: number): boolean => a.format.rows[i] === b.format.rows[j] && a.rows[i] === b.rows[j]
    && a.edges[i] === b.edges[j] && a.grid.cells[i] === b.grid.cells[j];
  let head = 0, tail = 0;
  while (head < most && same(head, head)) head++;
  while (tail < most - head && same(a.rows.length - 1 - tail, b.rows.length - 1 - tail)) tail++;
  if (head < a.headerRows) return undefined;

  copied(now.table, old.table);
  const isSameLength = old.rows.length === now.rows.length, rest = isSameLength && a.edges.at(-1) === b.edges.at(-1) ? old.rows.length - tail : Infinity;
  const isIn = (at: Cursor | undefined): at is Cursor & { readonly row: number } => at?.block === index && at.row !== undefined;
  const firstOf = ({ row = 0, cells = [] }: Cursor): number => Math.min(row, ...cells.map((cell) => cell.row));
  return {
    endsBefore: ({ start, next }) => !start.tables && !next?.tables && isIn(next?.at) && next.at.row < head,
    beginsAfter: ({ start }) => !start.tables && isIn(start.at) && firstOf(start.at) >= rest,
    kept: (page) => (isSameLength || page.start.at.block > index || (page.next?.at.block ?? index) < index ? page : withTable(page, index, b)),
  };
}

// Only the number of its rows is another, which is said to those who have it read to them.
function withTable(page: LaidPage, index: number, { format, grid }: MeasuredTable): LaidPage {
  const bands = page.bands.map((band) => ({ ...band, columns: band.columns.map((column) => ({ ...column,
    blocks: column.blocks.map((block, i) => (block.type === 'table' && column.from.block + i === index ? { ...block, format, grid } : block)) })) }));
  return { ...page, bands };
}
