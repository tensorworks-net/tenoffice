// What a table finally looks like: its style, with the parts of it that hold for each cell (§17.7.6), its own properties and
// those of its rows and cells.
import { equal } from '../../core/equal.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableCondition, TableProps, TableRow, WordDocument } from '../model.ts';
import { shadingColor } from './color.ts';
import { mergeCell, mergeCharacter, mergeParagraph, mergeRow, mergeTable, NONE } from './merge.ts';
import type { Place } from './paragraph.ts';
import { retyped, withRows } from './retyped.ts';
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
  readonly conditions: readonly TableCondition[]; // the parts of the table's style that it takes
  readonly parted?: TableBorders;          // the lines above and below it where a page ends, if they are others than between rows
}

// A table with its rows to be resolved one by one.
export interface TableRows {
  readonly props: TableProps;
  readonly row: (index: number) => ResolvedRow; // the same object as long as neither the row nor what it is in the table has changed
}

export function resolveTable(document: WordDocument, table: Table, around: Place = NOWHERE): ResolvedTable {
  const { tables } = partOf(document, table.props, around);
  let result = tables.get(table);
  if (!result) {
    const { props, row } = tableRows(document, table, around), edit = retyped(table), old = edit && tables.get(edit.before);
    tables.set(table, (result = { props, rows: old ? withRows(old.rows, edit.rows, row) : table.rows.map((_, r) => row(r)) }));
  }
  return result;
}

const DEFAULT_MARGINS: Required<CellMargins> = { top: 0, bottom: 0, start: 5.4, end: 5.4 };
const NO_MARGINS: Required<CellMargins> = { top: 0, bottom: 0, start: 0, end: 0 };
// In a document without any style for tables Word has them like this, Writer has no such room.
const UNSTYLED: TableProps = { cellMargins: { top: 0, bottom: 0, start: 0.5, end: 0.5 }, indent: 0.5 };

// What tables with the same properties have in common, and what is remembered of them. So after an edit only the rows are
// resolved that it has changed.
interface Part {
  readonly id: string | undefined;         // of the style
  readonly style: TableStyle;
  readonly props: TableProps;
  readonly looks: Looks;
  readonly tables: WeakMap<Table, ResolvedTable>;
  readonly rows: WeakMap<TableRow, { readonly columns: number; readonly place: string; readonly resolved: ResolvedRow }>;
}
const NOWHERE: Place = Object.freeze({});
const known = new WeakMap<StyleSheet, WeakMap<Place, WeakMap<TableProps, Part>>>();

function partOf(document: WordDocument, own: TableProps, around: Place): Part {
  const sheet = styleSheet(document);
  let places = known.get(sheet);
  if (!places) known.set(sheet, (places = new WeakMap()));
  let parts = places.get(around);
  if (!parts) places.set(around, (parts = new WeakMap()));
  let part = parts.get(own);
  if (!part) parts.set(own, (part = findPart(sheet, own)));
  return part;
}

function findPart(sheet: StyleSheet, own: TableProps): Part {
  const id = own.style !== undefined && sheet.chain(own.style).length ? own.style : sheet.tableStyle;
  const known = sheet.table(id), style: TableStyle = known ?? { conditions: {} };
  // A style independent of Normal Table has no margins of its own (word-stops-tables.docx TS1 to TS5).
  const writer = sheet.document.settings.textRules === 'writer';
  const normal = writer || id === sheet.tableStyle || sheet.chain(id).some((base) => base.default);
  const defaults = known ? { cellMargins: normal ? DEFAULT_MARGINS : NO_MARGINS } : writer ? NONE : UNSTYLED;
  const base = mergeTable(defaults, mergeTable(style.table ?? NONE, style.conditions.whole?.table));
  const props = mergeTable(base, own);
  return { id, style, props, looks: looksOf(props, style), tables: new WeakMap(), rows: new WeakMap() };
}

// Which parts of its style a table takes. If it does not say, Word takes the first row, the first column and bands of rows.
// Bands are counted from the row below the header, or the column beside the first, but only if the style has something for
// that (both from word-table-formats2.docx CF14, and word-table-formats.docx CF2, as Word shows them).
interface Looks {
  readonly look: NonNullable<TableProps['look']>;
  readonly headers: boolean;
  readonly side: boolean;
  readonly rowBandSize?: number | undefined;
  readonly columnBandSize?: number | undefined;
}
const PLAIN_LOOK = { firstRow: true, firstColumn: true, bandedRows: true };
const looksOf = ({ look = PLAIN_LOOK, rowBandSize, columnBandSize }: TableProps, { conditions }: TableStyle): Looks =>
  ({ look, headers: !!(look.firstRow && conditions.firstRow), side: !!(look.firstColumn && conditions.firstColumn), rowBandSize, columnBandSize });

export function tableRows(document: WordDocument, table: Table, around: Place = NOWHERE): TableRows {
  const { id, style, props, looks, rows } = partOf(document, table.props, around), sheet = styleSheet(document), count = table.rows.length;
  const { columns, headers } = shapeOf(table), { rowBandSize = 1 } = props, bandFrom = looks.headers ? 1 : 0;
  // Word takes the height from a conditional style or the row itself, but only the
  // other row properties from the base style (TS1a, TS5a and word-stops-tables2.docx TS10a).
  let defaults = style.row ?? NONE;
  if (style.row?.height && document.settings.textRules !== 'writer') {
    const { height: _, ...rest } = style.row;
    defaults = rest;
  }
  const base = mergeRow(defaults, style.conditions.whole?.row);

  const resolve = (row: TableRow, r: number, inRow: readonly TableCondition[], spans: readonly number[]): ResolvedRow => {
    const own = mergeTable(props, row.props.exceptions);
    const rowProps = mergeRow(inRow.reduce<RowProps>((below, name) => mergeRow(below, style.conditions[name]!.row), base), row.props);
    const cells = row.cells.map((cell, c): ResolvedCell => {
      const { start, end } = spansOf(row)[c]!, span = spans[c]!;
      const names = conditions(looks, count, columns, r, start, end, inRow).filter((name) => style.conditions[name]);
      const edges: Edges = { top: r === 0, bottom: r + span >= count, start: start === 0, end: end >= columns };
      const { parted, ...props } = cellProps(style, names, inRow, own, cell.props, edges, conditionEdges(names, count, columns, r, r + span - 1, start, end, looks));
      return { props, conditions: names, place: placeOf(sheet, id, style, names, around, cell.props, own), ...(parted && { parted }) };
    });
    return { props: rowProps, table: own, cells };
  };
  return {
    props,
    row(r) {
      const row = table.rows[r]!, inRow = rowConditions(count, headers, r, looks).filter((name) => style.conditions[name]);
      const spans = row.cells.map(({ props: { merge } }, c) => (merge === 'start' ? mergedRows(table, r, spansOf(row)[c]!.start) : 1));
      // All that the place of a row in its table decides, in what is above: its conditions, and which edges it is at.
      const at = (index: number): string => `${index === 0} ${index >= count - 1} ${inBand(index, bandFrom, rowBandSize)}`;
      const place = `${inRow.join()} ${at(r)} ${spans.some((span) => span > 1) ? spans.map((span) => at(r + span - 1)).join() : ''}`;
      const found = rows.get(row);
      if (found && found.columns === columns && found.place === place) return found.resolved;
      const resolved = resolve(row, r, inRow, spans);
      rows.set(row, { columns, place, resolved });
      return resolved;
    },
  };
}

// ---- where cells are ----

interface Span { readonly start: number; readonly end: number }

// Which columns of the grid each cell takes.
const spansIn = new WeakMap<TableRow, readonly Span[]>();
function spansOf(row: TableRow): readonly Span[] {
  let spans = spansIn.get(row);
  if (!spans) {
    let at = row.props.columnsBefore ?? 0;
    spansIn.set(row, (spans = row.cells.map((cell) => ({ start: at, end: (at += cell.props.span ?? 1) }))));
  }
  return spans;
}

function mergedRows({ rows }: Table, row: number, start: number): number {
  let count = 1;
  for (let r = row + 1; r < rows.length; r++, count++) {
    const c = spansOf(rows[r]!).findIndex((cell) => cell.start === start);
    if (c < 0 || rows[r]!.cells[c]!.props.merge !== 'continue') break;
  }
  return count;
}

// How many columns a table has, and header rows as its style sees them.
interface Shape { readonly columns: number; readonly headers: number }
const shapes = new WeakMap<Table, Shape>();
function shapeOf(table: Table): Shape {
  let shape = shapes.get(table);
  if (!shape) {
    const edit = retyped(table);
    shape = (edit && shapes.get(edit.before)) ?? { headers: Math.max(1, table.rows.findIndex((row) => !row.props.header)),
      columns: table.rows.reduce((most, row) => Math.max(most, spansOf(row).at(-1)?.end ?? 0), table.columns.length) };
    shapes.set(table, shape);
  }
  return shape;
}

// ---- conditions ----

// Those of the row, in the order in which each goes over the one before ([MS-OI29500] 2.1.252). Without a size there are no
// bands.
function rowConditions(rows: number, headerRows: number, row: number, { look, headers: hasHeaders, rowBandSize = 0 }: Looks): TableCondition[] {
  const last = look.lastRow && row === rows - 1 && rows > 1;
  const headers = hasHeaders ? headerRows : 0;
  if (row < headers) return ['firstRow'];
  if (last) return ['lastRow'];
  if (!look.bandedRows || rowBandSize <= 0) return [];
  return [Math.floor((row - headers) / rowBandSize) % 2 ? 'evenRows' : 'oddRows'];
}

function conditions({ look, side, columnBandSize = 0 }: Looks, rows: number, columns: number, row: number, start: number, end: number, inRow: readonly TableCondition[]): TableCondition[] {
  const first = look.firstColumn && start === 0, last = look.lastColumn && end >= columns && !first;
  const result: TableCondition[] = [];
  const band = inRow.find((name) => name === 'oddRows' || name === 'evenRows');
  if (band) result.push(band);
  if (look.bandedColumns && columnBandSize > 0 && !(first && side) && !last) {
    result.push(Math.floor((start - (side ? 1 : 0)) / columnBandSize) % 2 ? 'evenColumns' : 'oddColumns');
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

const inBand = (at: number, from: number, size: number): number => (((at - from) % size) + size) % size;

function conditionEdges(names: readonly TableCondition[], rows: number, columns: number, row: number, lastRow: number, start: number, end: number, { headers, side: beside, rowBandSize = 1, columnBandSize = 1 }: Looks): ReadonlyMap<TableCondition, Edges> {
  const result = new Map<TableCondition, Edges>(), header = headers ? 1 : 0, side = beside ? 1 : 0;
  for (const name of names) {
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
): CellProps & Pick<ResolvedCell, 'parted'> {
  let props = mergeCell(style.cell ?? NONE, style.conditions.whole?.cell);
  // Where a page ends in the table, its outer lines are above and below what is on each (word-nested-tables.docx N1).
  const outer = { ...edges, top: true, bottom: true };
  let borders = own(table.borders, edges), parted = own(table.borders, outer);
  if (props.borders) [borders, parted] = [{ ...borders, ...own(props.borders, edges) }, { ...parted, ...own(props.borders, outer) }];
  for (const name of names) {
    const above = style.conditions[name]!;
    const lines = { ...above.table?.borders, ...above.cell?.borders };
    const those = own(lines, parts.get(name)!);
    [borders, parted] = [{ ...borders, ...those }, { ...parted, ...those }];
    if (!above.cell) continue;
    // These three go by the row: a column's do not count ([MS-OI29500] 2.1.254).
    const { noWrap, margins, verticalAlign, ...rest } = above.cell;
    props = mergeCell(props, inRow.includes(name) ? { ...rest, ...(noWrap !== undefined && { noWrap }), ...(margins && { margins }), ...(verticalAlign && { verticalAlign }) } : rest);
  }
  const shading = props.shading ?? table.shading;
  props = mergeCell({ ...props, ...(shading && { shading }) }, cell);
  const { top, bottom } = { ...parted, ...cell.borders };
  borders = { ...borders, ...cell.borders };
  return {
    ...props, borders,
    ...((!equal(top, borders.top) || !equal(bottom, borders.bottom)) && { parted: { ...(top && { top }), ...(bottom && { bottom }) } }),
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
