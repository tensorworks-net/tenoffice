// Tables, put together from rows that each say for themselves where their cells end. The grid has a column for every
// place where a cell of any row does.
import { equal } from '../../core/equal.ts';
import type { Revision } from '../../core/text/properties.ts';
import { thicknessOf } from '../../core/text/strokes.ts';
import { paragraph, type Block } from '../../core/text/text.ts';
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableCell, TableProps, TableRow } from '../model.ts';
import { withLastBorder } from '../table-rows.ts';
import type { Mutable } from './codec.ts';
import { characterOf, revisionOf, type RawCharacter } from './character.ts';
import type { ReadContext } from './context.ts';
import { pointsOf, widthOf, type RawCell, type RawRow } from './table-props.ts';
import { tidyLine, tidyShading } from './values.ts';

export interface ReadRow {
  readonly definition: RawRow;
  readonly cells: readonly (readonly Block[])[];
  readonly mark: RawCharacter;             // the formatting of the row's end, which says whether the row is new
}

interface Placed {
  readonly left: number;
  right: number;
  cell: RawCell;
  content: readonly Block[];
}
const LAST_EDGE = 31680, FIRST_EDGE = 360, REPAIRED_WIDTH = 495, UNDEFINED_WIDTH = 1440;

// Word leaves one point for a cell with an impossible requested width.
function preferredWidth(preferred: RawCell['preferred']): CellProps['width'] {
  const width = widthOf(preferred);
  if (typeof width !== 'number') return width;
  return width > LAST_EDGE / 20 ? 1 : Math.max(1, width);
}

export function buildTable(rows: readonly ReadRow[], context: ReadContext): Table {
  const placed = rows.map(placeCells);
  const edges = [...new Set(placed.flatMap((cells) => cells.flatMap(({ left, right }) => [left, right])))].sort((a, b) => a - b);
  const at = new Map(edges.map((edge, i) => [edge, i]));
  const first = rows[0]!.definition, props = tableProps(first, edges[0]!), last = edges.length - 1;
  const old = first.was && tableProps(first.was, first.was.left ?? edges[0]!), changed = old && different(props, old, first, context);

  const built = rows.map(({ definition, mark }, r): TableRow => {
    const cells = placed[r]!, before = at.get(cells[0]!.left)!, after = last - at.get(cells.at(-1)!.right)!;
    const own = tableProps(definition, edges[0]!), { inserted, deleted } = characterOf(mark, context);
    const widthBefore = widthOf(definition.before), widthAfter = widthOf(definition.after);
    const rowProps: RowProps = {
      ...ownRow(definition.row, props),
      ...(before && { columnsBefore: before, widthBefore: widthBefore || (cells[0]!.left - edges[0]!) / 20 }),
      ...(after && { columnsAfter: after, widthAfter: widthAfter || (edges[last]! - cells.at(-1)!.right) / 20 }),
      ...exceptions(props, own),
      ...(inserted && { inserted }), ...(deleted && { deleted }), ...(definition.was && different(ownRow(definition.row, props), ownRow(definition.was.row, old ?? {}), definition, context)),
    };
    const was = definition.was?.cells.length === cells.length ? definition.was.cells : [];
    return {
      props: rowProps,
      cells: cells.map(({ left, right, cell, content }, c): TableCell => {
        const [now, old] = [cell, was[c]].map((one) => one && cellProps(one, (right - left) / 20, at.get(right)! - at.get(left)!, context));
        return { props: { ...now, ...(old && different(now!, old, definition, context)) }, content: { blocks: content.length ? content : [paragraph()] } };
      }),
    };
  });
  return { type: 'table', block: true, props: { ...props, ...changed }, columns: edges.slice(1).map((edge, i) => (edge - edges[i]!) / 20), rows: joinMerged(built) };
}

// Where a table stands, each row says for itself.
const ownRow = ({ align = 'start', ...row }: RowProps, table: TableProps): RowProps => (align === (table.align ?? 'start') ? row : { ...row, align });

// A row tells what all of it was like before a change: that of the table, its own and that of its cells.
function different<P extends object>(now: P, before: P, { changedBy, changedAt }: RawRow, context: ReadContext): { readonly formatChange?: Revision & { readonly before: P } } {
  return equal(now, before) ? {} : { formatChange: { ...revisionOf(changedBy, changedAt, context), before } };
}

function placeCells({ definition, cells: given }: ReadRow): Placed[] {
  const result: Placed[] = [], count = definition.cells.length;
  // A missing row end can leave more cells than there are edges. Word continues the last cell with their paragraphs.
  const cells = count && given.length > count ? [...given.slice(0, count - 1), given.slice(count - 1).flat()] : given;
  let left = definition.left ?? 0;
  cells.forEach((content, i) => {
    const cell: RawCell = definition.cells[i] ?? {};
    // Word 2021 takes a missing or out-of-range first edge as 360 twips. A cell that would have no width
    // gets 495 twips on the grid, even when it asks for another width for layout.
    const edge = !definition.cells[i] ? left + UNDEFINED_WIDTH
      : cell.right !== undefined && Math.abs(cell.right) <= LAST_EDGE + 1 ? Math.min(cell.right, LAST_EDGE)
      : i === 0 ? FIRST_EDGE : left;
    const right = edge > left ? edge : left + REPAIRED_WIDTH;
    const before = result.at(-1);
    if (cell.across === 'continue' && before) {
      before.right = right;
      before.cell = withLastBorder(before.cell, cell);
      if (content.some((block) => block.type !== 'paragraph' || (block as { content: readonly unknown[] }).content.length)) before.content = [...before.content, ...content];
    } else result.push({ left, right, cell, content });
    left = right;
  });
  return result;
}

export function tableProps(row: RawRow, left: number): TableProps {
  const { table, borders, padding, spacing, preferred, indent, gap = 0 } = row;
  const margins: CellMargins = {
    start: pointsOf(padding?.start) ?? gap / 20, end: pointsOf(padding?.end) ?? gap / 20,
    ...(pointsOf(padding?.top) && { top: pointsOf(padding?.top) }), ...(pointsOf(padding?.bottom) && { bottom: pointsOf(padding?.bottom) }),
  };
  const width = widthOf(preferred), between = pointsOf(spacing?.start ?? spacing?.top), { align } = row.row;
  const { floating, look, layout, ...rest } = table;
  // trleft locates the edge. Word's indent measures to the text, which also clears half of the
  // first cell's border. An explicit tblind already measures to the text (tdf121623.rtf).
  const first = row.cells[0], pad = pointsOf(first?.padding?.start) ?? margins.start ?? 0;
  const said = (indent?.unit ?? 3) === 3 ? indent?.value : undefined;
  const inset = said === undefined ? left / 20 + Math.max(pad, thicknessOf(first?.borders?.start) / 2) : said / 20;
  return {
    ...rest,
    ...(width !== undefined && { width }),
    ...(align && align !== 'start' && { align }),
    indent: Math.round(inset * 20) / 20 || 0,
    ...(layout !== 'auto' && { layout: 'fixed' }),
    ...(borders && Object.keys(borders).length && { borders: tidyBorders(borders) }),
    cellMargins: margins,
    ...(between && { cellSpacing: between }),
    ...((look || rest.style !== undefined) && { look: { ...look, bandedRows: look?.bandedRows ?? true, bandedColumns: look?.bandedColumns ?? true } }),
    // Distances alone do not make it float.
    ...(floating && (floating.x || floating.y) && { floating }),
  };
}

const tidyBorders = (borders: TableBorders): TableBorders => Object.fromEntries(Object.entries(borders).map(([side, line]) => [side, tidyLine(line)]));

// What a row says of the table that is not what the first row says.
function exceptions(props: TableProps, own: TableProps): { readonly exceptions?: Partial<TableProps> } {
  const different: Mutable<Partial<TableProps>> = {};
  for (const key of ['borders', 'cellMargins', 'cellSpacing'] as const) {
    if (own[key] !== undefined && JSON.stringify(own[key]) !== JSON.stringify(props[key])) (different as Record<string, unknown>)[key] = own[key];
  }
  return Object.keys(different).length ? { exceptions: different } : {};
}

export function cellProps(cell: RawCell, width: number, span: number, context: ReadContext): CellProps {
  const { right: _, across: _1, preferred, padding, isInserted, insertedBy, insertedAt, isDeleted, deletedBy, deletedAt, borders, shading, direction, ...rest } = cell;
  const tidy = tidyShading(shading);
  const margins = Object.fromEntries(Object.entries(padding ?? {}).flatMap(([edge, measure]) => { const points = pointsOf(measure); return points === undefined ? [] : [[edge, points]]; }));
  return {
    ...rest,
    width: preferredWidth(preferred) ?? width,
    ...(span > 1 && { span }),
    ...(borders && Object.keys(borders).length && { borders: tidyBorders(borders) }),
    ...(tidy && { shading: tidy }),
    ...(direction && direction !== 'horizontal' && { direction }),
    ...(Object.keys(margins).length && { margins }),
    ...(isInserted && { inserted: revisionOf(insertedBy, insertedAt, context) }),
    ...(isDeleted && { deleted: revisionOf(deletedBy, deletedAt, context) }),
  };
}

// A cell that goes on from one above it that does not say so: some files only mark the lower ones. One with nothing above
// it to go on from is a cell of its own.
function joinMerged(rows: TableRow[]): TableRow[] {
  const starts = ({ props, cells }: TableRow): Map<number, number> => {
    let at = props.columnsBefore ?? 0;
    return new Map(cells.map((cell, i) => { const start = at; at += cell.props.span ?? 1; return [start, i]; }));
  };
  const grid = rows.map(starts);
  for (let r = 0; r < rows.length; r++) {
    for (const [start, i] of grid[r]!) {
      const cell = rows[r]!.cells[i]!;
      if (cell.props.merge !== 'continue') continue;
      const above = r ? grid[r - 1]!.get(start) : undefined, over = above === undefined ? undefined : rows[r - 1]!.cells[above]!;
      if (over?.props.merge) continue;
      if (over) rows[r - 1] = withCell(rows[r - 1]!, above!, { ...over, props: { ...over.props, merge: 'start' } });
      else {
        const { merge: _, ...props } = cell.props;
        rows[r] = withCell(rows[r]!, i, { ...cell, props });
      }
    }
  }
  return rows;
}
const withCell = (row: TableRow, at: number, cell: TableCell): TableRow => ({ ...row, cells: row.cells.with(at, cell) });
