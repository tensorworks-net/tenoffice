// Tables from the rows of the text: every row has its own description, with where its cells end. Rows that follow each
// other are one table if they are described alike, and the grid of the table is made of all the edges there are
// ([MS-DOC] 2.4.3, 2.4.4).
import { equal } from '../../core/equal.ts';
import type { Revision } from '../../core/text/properties.ts';
import { Flow } from '../docx/flow.ts';
import type { CellProps, RowProps, Table, TableCell, TableProps, TableRow } from '../model.ts';
import type { ReadContext } from './context.ts';
import { framePosition } from './paragraph.ts';
import type { Line, TextReader } from './read-text.ts';
import { insetOf, readRow, USUAL_MARGIN, type RawRow } from './row.ts';
import type { Mutable, Prl } from './sprm.ts';

export interface RowParts {
  readonly prls: readonly Prl[];
  readonly context: ReadContext;
  readonly inserted: Revision | undefined;
  readonly deleted: Revision | undefined;
}

interface Row {
  readonly raw: RawRow;
  readonly props: TableProps;              // what it says about the whole table
  readonly parts: RowParts;
  readonly cells: readonly (readonly Line[])[];
}

const rows = new WeakMap<readonly Prl[], RawRow>();
function rawRow({ prls, context }: RowParts): RawRow {
  let raw = rows.get(prls);
  if (!raw) rows.set(prls, (raw = readRow(prls, context)));
  return raw;
}

type Part = { readonly table: Table } | { readonly lines: readonly Line[] };

// Lines that are all in tables of a depth, or deeper: the tables they make, and those left over that make none.
export function* readTables(reader: TextReader, flow: Flow, lines: readonly Line[], depth: number): Generator<Part> {
  let collected: Row[] = [], cells: (readonly Line[])[] = [], cell: Line[] = [];
  function* finish(): Generator<Part> {
    if (collected.length) yield { table: makeTable(reader, flow, collected, depth) };
    collected = [];
  }
  for (const line of lines) {
    if (line.depth !== depth || !line.isRowEnd) {
      cell.push(line);
      if (line.depth === depth && line.isCellEnd) {
        cells.push(cell);
        cell = [];
      }
      continue;
    }
    if (cell.length) cells.push(cell);
    if (cells.length) {
      const parts = reader.row(line), raw = rawRow(parts), row: Row = { raw, props: tableProps(raw, parts.context), parts, cells }, before = collected.at(-1);
      if (before && !isSameTable(before, row)) yield* finish();
      collected.push(row);
    }
    cells = [];
    cell = [];
  }
  yield* finish();
  const loose = [...cells.flat(), ...cell];
  if (loose.length) yield { lines: loose };
}

const isSameTable = (a: Row, b: Row): boolean => a.raw.nesting === b.raw.nesting && a.props.style === b.props.style && (a.props.rtl ?? false) === (b.props.rtl ?? false)
  && equal(a.props.floating, b.props.floating);

export function tableProps({ table, anchors, x, y, gap, isLogical }: RawRow, { isBefore2000, hasTableStyles = false }: Pick<ReadContext, 'isBefore2000' | 'hasTableStyles'>): TableProps {
  const props: Mutable<TableProps> = { ...table }, { floating, align } = props;
  // Where nothing is said the format has these margins; the model has others for a document without styles for tables.
  const margin = isBefore2000 ? gap / 20 : hasTableStyles ? undefined : USUAL_MARGIN;
  props.layout ??= 'fixed';
  if (margin !== undefined) props.cellMargins = { start: margin, end: margin, ...props.cellMargins };
  if (align && !isLogical && props.rtl && align !== 'center') props.align = align === 'start' ? 'end' : 'start';
  if (align === 'start') delete props.align;
  if (props.width === undefined || props.width === 0) delete props.width;
  if (anchors !== undefined || x || y) {
    const [across, down] = framePosition(anchors ?? 0, x ?? 0, y ?? 0);
    props.floating = { ...floating, x: across, y: down };
  } else delete props.floating;
  return props;
}

// `edge`: where the leftmost of its rows begins. Older files say no more than that.
export function withIndent(props: TableProps, { cells: [cell], gap }: RawRow, edge: number, { hasTableStyles = false }: Pick<ReadContext, 'hasTableStyles'>, isInner = false): TableProps {
  if (props.indent !== undefined) return props;
  const inset = insetOf(props.style && !props.cellMargins ? { ...props, cellMargins: { start: gap / 20 } } : props, cell, isInner);
  const indent = props.align ? 0 : Math.round(edge + inset * 20) / 20;
  return indent || !hasTableStyles ? { ...props, indent } : props;
}

function makeTable(reader: TextReader, flow: Flow, list: readonly Row[], depth: number): Table {
  const edges = list.map(({ raw, cells }) => edgesOf(raw, cells.length));
  // Positions in the grid of all edges, in twips from the left.
  const grid = [...new Set(edges.flat())].sort((a, b) => a - b), column = new Map(grid.map((edge, i) => [edge, i]));
  const first = withIndent(list[0]!.props, list[0]!.raw, grid[0]!, list[0]!.parts.context, depth > 1);
  const waiting = new Flow();
  const rowsOfTable = list.map(({ raw, props, parts, cells }, i): TableRow => {
    const own = edges[i]!, made: TableCell[] = [], left = column.get(own[0]!)!, right = grid.length - 1 - column.get(own.at(-1)!)!;
    cells.forEach((lines, k) => {
      const { joined, ...cell } = raw.cells[k] ?? {}, span = Math.max(1, column.get(own[k + 1]!)! - column.get(own[k]!)!), last = made.at(-1);
      const width = (own[k + 1]! - own[k]!) / 20;
      if (joined && last) {
        // One cell here. What is in the others does not show.
        reader.skip(waiting, lines[0]!.start, lines.at(-1)!.end);
        const { props: before } = last, end = cell.borders?.end;
        made[made.length - 1] = {
          ...last, props: {
            ...before, span: (before.span ?? 1) + span, width: typeof before.width === 'number' ? before.width + width : before.width ?? width,
            ...(end && { borders: { ...before.borders, end } }),
          },
        };
        return;
      }
      const inner = new Flow(waiting.take());
      reader.column(k);
      reader.blocks(inner, lines, depth);
      made.push({ props: { ...cell, width: cell.width ?? width, ...(span > 1 && { span }) } as CellProps, content: inner.finish() });
    });
    return { props: rowProps(raw, parts, props, first, i, { left, right, grid }), cells: made };
  });
  reader.column();
  for (const { embed, props } of waiting.take()) flow.marker(embed!, props);
  return { type: 'table', block: true, props: first, columns: grid.slice(1).map((edge, i) => (edge - grid[i]!) / 20), rows: rowsOfTable };
}

// Rows say where their first cell begins, tables where the text in it does.
export const firstEdge = ({ edges, left, gap }: Pick<RawRow, 'edges' | 'left' | 'gap'>): number => (left === undefined ? edges[0]! : left - gap);

// Where the cells of a row begin and end. There may be more cells, or fewer, than the row says.
function edgesOf(raw: RawRow, count: number): number[] {
  const { edges } = raw, own = [firstEdge(raw)], shift = own[0]! - edges[0]!;
  for (let i = 1; i <= count; i++) {
    const edge = edges[i], before = own[i - 1]!;
    own.push(edge === undefined ? before + (i > 1 ? before - own[i - 2]! : 1440) : Math.max(before, edge + shift));
  }
  return own;
}

// The table's properties are those of its first row. What others have different is said with them.
const OF_ROWS = ['borders', 'cellMargins', 'shading', 'layout', 'look', 'width'] as const;

const NO_LINE = { style: 'none', width: 0 } as const;
const NO_BORDERS: TableProps['borders'] = { top: NO_LINE, bottom: NO_LINE, start: NO_LINE, end: NO_LINE, insideHorizontal: NO_LINE, insideVertical: NO_LINE };

function rowProps(raw: RawRow, { inserted, deleted }: RowParts, props: TableProps, table: TableProps, index: number, { left, right, grid }: { readonly left: number; readonly right: number; readonly grid: readonly number[] }): RowProps {
  const own = table.borders && !props.style ? { ...props, borders: props.borders ?? NO_BORDERS } : props;
  const exceptions = index === 0 ? [] : OF_ROWS.filter((key) => own[key] !== undefined && !equal(own[key], table[key]));
  const { widthBefore: _0, widthAfter: _1, ...row } = raw.row;
  return {
    ...row,
    ...(left && { columnsBefore: left, widthBefore: (grid[left]! - grid[0]!) / 20 }),
    ...(right && { columnsAfter: right, widthAfter: (grid.at(-1)! - grid[grid.length - 1 - right]!) / 20 }),
    ...(index && props.align !== table.align && { align: props.align ?? 'start' }),
    ...(index && props.cellSpacing !== table.cellSpacing && { cellSpacing: props.cellSpacing ?? 0 }),
    ...(exceptions.length && { exceptions: Object.fromEntries(exceptions.map((key) => [key, own[key]])) }),
    ...(inserted && { inserted }), ...(deleted && { deleted }),
  };
}
