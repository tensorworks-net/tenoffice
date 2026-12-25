// What a table finally looks like: its style, with the parts of it that hold for each cell (§17.7.6), its own properties and
// those of its rows and cells.
import type { BorderLine } from '../../core/text/properties.ts';
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableCondition, TableProps, WordDocument } from '../model.ts';
import { shadingColor } from './color.ts';
import { mergeCell, mergeCharacter, mergeParagraph, mergeRow, mergeTable, NONE } from './merge.ts';
import type { Place } from './paragraph.ts';
import { styleSheet, type StyleSheet, type TableStyle } from './styles.ts';

export interface ResolvedTable {
  readonly props: TableProps;
  readonly rows: readonly ResolvedRow[];
}
export interface ResolvedRow {
  readonly props: RowProps;                // `exceptions` are in `table` already
  readonly table: TableProps;              // the table's, with what the row has else
  readonly cells: readonly ResolvedCell[];
}
export interface ResolvedCell {
  readonly props: CellProps;               // complete: the borders are those of its four sides, `margins` has all four
  readonly place: Place;                   // for the paragraphs in it
}

const known = new WeakMap<StyleSheet, WeakMap<Place, WeakMap<Table, ResolvedTable>>>();
const NOWHERE: Place = Object.freeze({});

export function resolveTable(document: WordDocument, table: Table, around: Place = NOWHERE): ResolvedTable {
  const sheet = styleSheet(document);
  let places = known.get(sheet);
  if (!places) known.set(sheet, (places = new WeakMap()));
  let tables = places.get(around);
  if (!tables) places.set(around, (tables = new WeakMap()));
  let result = tables.get(table);
  if (!result) tables.set(table, (result = resolve(sheet, table, around)));
  return result;
}

const DEFAULT_MARGINS: Required<CellMargins> = { top: 0, bottom: 0, start: 5.4, end: 5.4 };
// In a document without any style for tables Word has them like this.
const UNSTYLED: TableProps = { cellMargins: { top: 0, bottom: 0, start: 0.5, end: 0.5 }, indent: 0.5 };

function resolve(sheet: StyleSheet, table: Table, around: Place): ResolvedTable {
  const id = table.props.style !== undefined && sheet.chain(table.props.style).length ? table.props.style : sheet.tableStyle;
  const known = sheet.table(id), style: TableStyle = known ?? { conditions: {} };
  const { conditions: _, ...whole } = style;
  const base = mergeTable(known ? { cellMargins: DEFAULT_MARGINS } : UNSTYLED, mergeTable(whole.table ?? NONE, style.conditions.whole?.table));
  const props = mergeTable(base, table.props);
  const grid = positions(table);
  const columns = Math.max(table.columns.length, ...grid.map((cells) => cells.at(-1)?.end ?? 0));

  const rows = table.rows.map((row, r): ResolvedRow => {
    const own = mergeTable(props, row.props.exceptions);
    const inRow = rowConditions(table, r, props).filter((name) => style.conditions[name]);
    const rowProps = mergeRow(inRow.reduce<RowProps>((below, name) => mergeRow(below, style.conditions[name]!.row), mergeRow(whole.row ?? NONE, style.conditions.whole?.row)), row.props);
    const cells = row.cells.map((cell, c): ResolvedCell => {
      const { start, end } = grid[r]![c]!;
      const names = conditions(props, table.rows.length, columns, r, start, end, inRow).filter((name) => style.conditions[name]);
      const span = cell.props.merge === 'start' ? mergedRows(table, grid, r, start) : 1;
      const edges: Edges = { top: r === 0, bottom: r + span >= table.rows.length, start: start === 0, end: end >= columns };
      return {
        props: cellProps(style, names, inRow, own, cell.props, edges, conditionEdges(names, table.rows.length, columns, r, r + span - 1, start, end, props)),
        place: placeOf(sheet, id, style, names, around, cell.props, own),
      };
    });
    return { props: rowProps, table: own, cells };
  });
  return { props, rows };
}

// ---- where cells are ----

interface Span { readonly start: number; readonly end: number }

// Which columns of the grid each cell takes.
function positions(table: Table): readonly (readonly Span[])[] {
  return table.rows.map((row) => {
    let at = row.props.columnsBefore ?? 0;
    return row.cells.map((cell) => ({ start: at, end: (at += cell.props.span ?? 1) }));
  });
}

function mergedRows(table: Table, grid: readonly (readonly Span[])[], row: number, start: number): number {
  let count = 1;
  for (let r = row + 1; r < table.rows.length; r++, count++) {
    const c = grid[r]!.findIndex((cell) => cell.start === start);
    if (c < 0 || table.rows[r]!.cells[c]!.props.merge !== 'continue') break;
  }
  return count;
}

// ---- conditions ----

const headerRows = (table: Table): number => {
  const count = table.rows.findIndex((row) => !row.props.header);
  return Math.max(1, count);
};

// Those of the row, in the order in which each goes over the one before ([MS-OI29500] 2.1.252). Bands are counted from below
// the header; without a size there are none.
function rowConditions(table: Table, row: number, { look = {}, rowBandSize = 0 }: TableProps): TableCondition[] {
  const last = look.lastRow && row === table.rows.length - 1 && table.rows.length > 1;
  const headers = look.firstRow ? headerRows(table) : 0;
  if (look.firstRow && row < headers) return ['firstRow'];
  if (last) return ['lastRow'];
  if (!look.bandedRows || rowBandSize <= 0) return [];
  return [Math.floor((row - headers) / rowBandSize) % 2 ? 'evenRows' : 'oddRows'];
}

function conditions(props: TableProps, rows: number, columns: number, row: number, start: number, end: number, inRow: readonly TableCondition[]): TableCondition[] {
  const { look = {}, columnBandSize = 0 } = props;
  const first = look.firstColumn && start === 0, last = look.lastColumn && end >= columns && !first;
  const result: TableCondition[] = [];
  const band = inRow.find((name) => name === 'oddRows' || name === 'evenRows');
  if (band) result.push(band);
  if (look.bandedColumns && columnBandSize > 0 && !first && !last) {
    result.push(Math.floor((start - (look.firstColumn ? 1 : 0)) / columnBandSize) % 2 ? 'evenColumns' : 'oddColumns');
  }
  if (first) result.push('firstColumn');
  if (last) result.push('lastColumn');
  const top = inRow.includes('firstRow') || (look.firstRow && row === 0), bottom = look.lastRow && row === rows - 1 && !top;
  if (top) result.push('firstRow');
  if (bottom) result.push('lastRow');
  if (top && first) result.push('northWest');
  if (top && last) result.push('northEast');
  if (bottom && first) result.push('southWest');
  if (bottom && last) result.push('southEast');
  return result;
}

// Whether a cell is at the edge of the part of the table that a condition covers: the borders of a header are around it as
// a whole, and between its cells are its inside ones.
interface Edges { readonly top: boolean; readonly bottom: boolean; readonly start: boolean; readonly end: boolean }

function conditionEdges(names: readonly TableCondition[], rows: number, columns: number, row: number, lastRow: number, start: number, end: number, props: TableProps): ReadonlyMap<TableCondition, Edges> {
  const result = new Map<TableCondition, Edges>();
  const { look = {}, rowBandSize = 1, columnBandSize = 1 } = props;
  const header = look.firstRow ? 1 : 0, side = look.firstColumn ? 1 : 0;
  for (const name of names) {
    const inBand = (at: number, from: number, size: number): number => (((at - from) % size) + size) % size;
    const across = { start: start === 0, end: end >= columns }, down = { top: row === 0, bottom: lastRow >= rows - 1 };
    const all = { top: true, bottom: true, start: true, end: true };
    switch (name) {
      case 'firstRow': case 'lastRow': result.set(name, { ...all, ...across }); break;
      case 'firstColumn': case 'lastColumn': result.set(name, { ...all, ...down }); break;
      case 'oddRows': case 'evenRows':
        result.set(name, { ...across, top: inBand(row, header, rowBandSize) === 0, bottom: inBand(lastRow, header, rowBandSize) === rowBandSize - 1 || lastRow >= rows - 1 });
        break;
      case 'oddColumns': case 'evenColumns':
        result.set(name, { ...down, start: inBand(start, side, columnBandSize) === 0, end: inBand(end - 1, side, columnBandSize) === columnBandSize - 1 || end >= columns });
        break;
      default: result.set(name, all);
    }
  }
  return result;
}

// ---- cells ----

const own = (borders: TableBorders | undefined, edges: Edges): TableBorders => {
  if (!borders) return NONE;
  const pick = (outer: BorderLine | undefined, inner: BorderLine | undefined, edge: boolean): BorderLine | undefined => (edge ? outer : inner);
  const sides = {
    top: pick(borders.top, borders.insideHorizontal, edges.top), bottom: pick(borders.bottom, borders.insideHorizontal, edges.bottom),
    start: pick(borders.start, borders.insideVertical, edges.start), end: pick(borders.end, borders.insideVertical, edges.end),
    diagonalDown: borders.diagonalDown, diagonalUp: borders.diagonalUp,
  };
  return Object.fromEntries(Object.entries(sides).filter(([, line]) => line)) as TableBorders;
};

function cellProps(
  style: TableStyle, names: readonly TableCondition[], inRow: readonly TableCondition[], table: TableProps, cell: CellProps,
  edges: Edges, parts: ReadonlyMap<TableCondition, Edges>,
): CellProps {
  let props = mergeCell(style.cell ?? NONE, style.conditions.whole?.cell);
  let borders = own(table.borders, edges);
  if (props.borders) borders = { ...borders, ...own(props.borders, edges) };
  for (const name of names) {
    const above = style.conditions[name]!;
    const lines = { ...above.table?.borders, ...above.cell?.borders };
    borders = { ...borders, ...own(lines, parts.get(name)!) };
    if (!above.cell) continue;
    // These three go by the row: a column's do not count ([MS-OI29500] 2.1.254).
    const { noWrap, margins, verticalAlign, ...rest } = above.cell;
    props = mergeCell(props, inRow.includes(name) ? { ...rest, ...(noWrap !== undefined && { noWrap }), ...(margins && { margins }), ...(verticalAlign && { verticalAlign }) } : rest);
  }
  const shading = props.shading ?? table.shading;
  props = mergeCell({ ...props, ...(shading && { shading }) }, cell);
  return {
    ...props,
    borders: { ...borders, ...cell.borders },
    margins: { ...DEFAULT_MARGINS, ...table.cellMargins, ...props.margins },
  };
}

// What the paragraphs of a cell have from the table. Cells that are formatted alike share one, as what is resolved for
// their paragraphs is remembered by it.
function placeOf(sheet: StyleSheet, id: string | undefined, style: TableStyle, names: readonly TableCondition[], around: Place, cell: CellProps, table: TableProps): Place {
  let shading = style.conditions.whole?.cell?.shading ?? style.cell?.shading ?? table.shading;
  for (const name of names) shading = style.conditions[name]!.cell?.shading ?? shading;
  const background = shadingColor(cell.shading ?? shading, sheet.colors) ?? around.background;
  const key = `table ${id ?? ''} ${names.join()} ${background?.join() ?? ''}`;
  let place = sheet.memo.get(key) as Place | undefined;
  if (!place) {
    const parts = [style, style.conditions.whole, ...names.map((name) => style.conditions[name])];
    place = {
      table: true,
      paragraph: parts.reduce((below, part) => mergeParagraph(below, part?.paragraph), NONE as NonNullable<Place['paragraph']>),
      character: parts.reduce((below, part) => mergeCharacter(below, part?.character), NONE as NonNullable<Place['character']>),
      ...(background && { background }),
    };
    sheet.memo.set(key, place);
  }
  return place;
}
