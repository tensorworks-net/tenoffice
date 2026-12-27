// Writes tables: the counterpart of read-table.ts and row.ts. A cell is paragraphs, of which the last ends in a mark of its
// own; a row ends in a paragraph with nothing in it that says how the row and all its cells look ([MS-DOC] 2.4.3).
import { equal } from '../../core/equal.ts';
import type { BorderLine, Shading } from '../../core/text/properties.ts';
import type { CellMargins, CellProps, RowProps, Table, TableProps, TableRow, TableWidth } from '../model.ts';
import { resolveTable, type Place as Around, type ResolvedTable } from '../resolve/index.ts';
import { mergeTable } from '../resolve/merge.ts';
import { withShortRows } from '../table-rows.ts';
import { Bytes } from './bytes.ts';
import type { WriteContext } from './context.ts';
import type { Story as StoryName } from './fib.ts';
import { frameNumbers } from './paragraph.ts';
import { insetOf, newRow, ROW, TABLE_CHANGE, TABLE_WALL, USUAL_MARGIN, writeWidth, type RawRow } from './row.ts';
import { TEXT_FLOWS } from './section.ts';
import { i16, LONGEST, u16, writePrl, writeProps } from './sprm.ts';
import { writeBorder, writeBorder80, writeChange, writeShading } from './values.ts';
import type { TextWriter } from './write-text.ts';

// In a cell zeros say nothing, so this is how there is no line.
const NO_LINE = Array<number>(8).fill(255);
const MOST_COLUMNS = 1000, TWIPS = 20, LEAST_WIDTH = 10;
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const SIDES = [['top', 1], ['start', 2], ['bottom', 4], ['end', 8], ['diagonalDown', 16], ['diagonalUp', 32]] as const;
const MERGES = { continue: 1, start: 3 } as const, ALIGNS = { top: 0, center: 1, bottom: 2, justify: 0 } as const;
const FIT_TEXT = 0x1000, NO_WRAP = 0x2000, HIDE_MARK = 0x4000;
// Shading stands in three parts of 22 cells each.
const SHADINGS = [0xd612, 0xd616, 0xd60c], OWN_SHADINGS = [0xd670, 0xd671, 0xd672], CELLS_OF_SHADING = 22;
const NO_SHADING = [...Array<number>(8).fill(255), 0, 0]; // it is as the style has it

export function writeTable(writer: TextWriter, name: StoryName, given: Table, depth: number, around?: Around): void {
  const source = withShortRows(given);
  if (source !== given) writer.context.lost('More than 63 cells on one row');
  const { document } = writer, isInner = depth > 1, resolved = resolveTable(document, source, around);
  // Since Word 2013 a table is placed by its edge, and here by the text in its first cell.
  const inset = insetOf(resolved.props, resolved.rows[0]?.cells[0]?.props, isInner), isByEdge = !isInner && Number(document.settings.compatibility.compatibilityMode ?? 12) >= 15;
  const indent = (resolved.props.indent ?? 0) + (isByEdge ? inset : 0);
  // Word has margins of its own for documents that know no style for tables.
  const cellMargins = Object.values(document.styles).some(({ type }) => type === 'table') ? undefined : resolved.props.cellMargins;
  const { room } = writer, columns = widthsOf(source, room);
  const table: Table = { ...source, columns, props: { ...(cellMargins && { cellMargins }), ...source.props, ...(indent && { indent }) } };
  table.rows.forEach((row, r) => {
    const { cells } = row, story = writer.stories[name];
    if (!cells.length) return;
    let column = row.props.columnsBefore ?? 0;
    cells.forEach(({ props: { span = 1 }, content }, c) => {
      writer.room = sum(columns.slice(column, column += span));
      writer.write(name, content, depth, () => (isInner ? { mark: '\r', more: { isInnerCell: true } } : { mark: '\x07', more: {} }), resolved.rows[r]!.cells[c]!.place);
    });
    writer.room = room;
    const { inserted, deleted } = row.props, prls = rowPrls(writer, table, row, resolved, r, indent - inset);
    story.put(isInner ? '\r' : '\x07', writer.look({ ...(inserted && { inserted }), ...(deleted && { deleted }) }));
    writer.endParagraph(story, {}, { inTable: true, depth, ...(isInner ? { isInnerCell: true, isInnerRowEnd: true } : { isRowEnd: true }) }, prls.plain, prls.styled);
  });
}

// Rows of a table with a style are there twice, as in Word's files: once with all that the style gives them, for programs
// that know no such styles, and once with what they say themselves, which stands in the Data stream.
interface RowPrls { readonly plain: Uint8Array; readonly styled?: Uint8Array }

function rowPrls({ context }: TextWriter, table: Table, { props, cells }: TableRow, { rows }: ResolvedTable, r: number, left: number): RowPrls {
  const { formatChange, ...now } = table.props, looks = cells.map((cell) => cell.props);
  const rowTable = (base: TableProps, { align, cellSpacing }: RowProps): TableProps => ({ layout: 'auto', ...base, ...(align && { align }), ...(cellSpacing !== undefined && { cellSpacing }) });
  const own = rowTable(mergeTable(now, props.exceptions), props), edges = edgesOf(table.columns, props, looks, left);
  const change = (to: Bytes, write: () => void): Uint8Array => {
    if (formatChange) {
      writeProps(to, rawRow(formatChange.before, {}), ROW, context);
      writePrl(to, TABLE_WALL, [1]);
    }
    write();
    if (formatChange) writePrl(to, TABLE_CHANGE, writeChange(formatChange, context));
    return to.take();
  }, plain = new Bytes();
  if (own.style === undefined || context.style(own.style, 'table') === undefined) return { plain: change(plain, () => writePlain(plain, own, props, edges, looks, context)) };

  const resolved = rows[r]!, { style: _, formatChange: __, ...shown } = rowTable({ ...resolved.table, ...(now.indent !== undefined && { indent: now.indent }) }, resolved.props), styled = new Bytes();
  // Lines are said of all sides at once, also those that only the style has.
  const raw = rawRow({ ...own, ...(own.borders && { borders: { ...shown.borders, ...own.borders } }) }, props);
  const shownCells = resolved.cells.slice(0, cells.length).map((cell, c) => onlyOwn(cell.props, shown, { top: r === 0, bottom: r === rows.length - 1, start: c === 0, end: c === cells.length - 1 }));
  writePlain(plain, shown, resolved.props, edges, shownCells, context);
  return {
    plain: plain.take(),
    styled: change(styled, () => {
      insertCells(styled, edges, raw.gap);
      writeProps(styled, raw, ROW, context);
      writeMargins(styled, 0xd634, 0, own.cellMargins);
      looks.forEach((cell, i) => writeCell(styled, cell, i));
      writeLooks(styled, looks, context);
      if (hasShading(looks) || hasShading(shownCells)) {
        writeOwnShadings(styled, looks, context);
        writeShadings(styled, SHADINGS, shownCells, (shading = {}) => writeShading(shading, context));
      }
    }),
  };
}

function writePlain(to: Bytes, table: TableProps, row: RowProps, edges: readonly number[], cells: readonly CellProps[], context: WriteContext): void {
  const raw = rawRow(table, row);
  writeProps(to, { ...raw, left: edges[0]! + raw.gap }, ROW, context);
  writeMargins(to, 0xd634, 0, table.cellMargins);
  writePrl(to, 0xd608, cellsOf(edges, cells, context));
  writeLooks(to, cells, context);
  // That of the whole table is not known to all: the cells that have none show it as well, and say that it is not their own.
  if (table.shading) writeOwnShadings(to, cells, context);
  if (table.shading || hasShading(cells)) writeShadings(to, SHADINGS, cells, (shading = table.shading ?? {}) => writeShading(shading, context));
}

// Lines and margins of cells in the newer form, which has all their colors and widths.
function writeLooks(to: Bytes, cells: readonly CellProps[], context: WriteContext): void {
  cells.forEach((cell, i) => {
    for (const [side, bit] of SIDES) {
      const line = cell.borders?.[side];
      if (line) writePrl(to, 0xd62f, [i, i + 1, bit, ...(line.style === 'none' ? NO_LINE : writeBorder(line, context))]);
    }
    writeMargins(to, 0xd632, i, cell.margins);
  });
}

// A resolved cell without what the table says of all cells. `at`: which edges of the table it is at.
function onlyOwn({ borders = {}, margins, ...props }: CellProps, { borders: around = {}, cellMargins }: TableProps, at: Readonly<Record<'top' | 'bottom' | 'start' | 'end', boolean>>): CellProps {
  const isSame = (one: BorderLine | undefined, other: BorderLine | undefined): boolean => equal(isLine(one) ? one : undefined, isLine(other) ? other : undefined);
  const own = SIDES.flatMap(([side]) => {
    const others = side === 'diagonalDown' || side === 'diagonalUp' ? undefined : around[at[side] ? side : side === 'top' || side === 'bottom' ? 'insideHorizontal' : 'insideVertical'];
    return isSame(borders[side], others) ? [] : [[side, borders[side] ?? { style: 'none', width: 0 }]];
  });
  return { ...props, ...(own.length && { borders: Object.fromEntries(own) as CellProps['borders'] }), ...(margins && !equal(margins, cellMargins) && { margins }) };
}
const isLine = (line: BorderLine | undefined): boolean => line !== undefined && line.style !== 'none';

function rawRow(table: TableProps, row: RowProps): RawRow {
  const { cellMargins, floating } = table, { left: _, ...plain } = newRow(), place = floating && frameNumbers(floating.x, floating.y);
  return {
    ...plain, table, row, gap: Math.max(0, Math.round((((cellMargins?.start ?? USUAL_MARGIN) + (cellMargins?.end ?? USUAL_MARGIN)) / 2) * TWIPS)),
    ...(place && { anchors: place.anchors, x: place.x, y: place.y }),
  };
}

// How wide the columns are. Those that the document does not tell have the width that a cell asks for, or share what is left.
function widthsOf({ columns, rows, props }: Table, room: number): readonly number[] {
  const asked: (number | undefined)[] = [], points = (width: TableWidth | undefined, whole: number): number | undefined => (typeof width === 'object' ? width.percent * whole : width === 'auto' ? undefined : width);
  const whole = points(props.width, room) || room;
  for (const { props: { columnsBefore = 0 }, cells } of rows) {
    let column = columnsBefore;
    for (const { props: { span = 1, width } } of cells) {
      if (span === 1) asked[column] = Math.max(asked[column] ?? 0, points(width, whole) ?? 0);
      column += span;
    }
    asked.length = Math.max(asked.length, column);
  }
  const known = Array.from({ length: Math.min(MOST_COLUMNS, Math.max(columns.length, asked.length)) }, (_, i) => columns[i] || asked[i] || 0), open = known.filter((width) => !width).length;
  return open ? known.map((width) => width || Math.max(LEAST_WIDTH, (whole - sum(known)) / open)) : known;
}

// Where the cells begin, and the last one ends, from where text begins that is in no table. `left`: the first column.
function edgesOf(columns: readonly number[], { columnsBefore = 0 }: RowProps, cells: readonly CellProps[], left: number): number[] {
  let column = columnsBefore;
  const edges = [sum(columns.slice(0, column))];
  for (const { span = 1 } of cells) edges.push(edges.at(-1)! + sum(columns.slice(column, column += span)));
  return edges.map((edge) => Math.max(-LONGEST, Math.min(LONGEST, Math.round((edge + left) * TWIPS))));
}

// ---- cells ----

function cellsOf(edges: readonly number[], cells: readonly CellProps[], context: WriteContext): Uint8Array {
  const to = new Bytes().u8(cells.length).u16(...edges.map((edge) => edge & 0xffff));
  for (const { merge, verticalAlign = 'top', direction = 'horizontal', borders, width, fitText, noWrap, hideMark } of cells) {
    const [unit, ...size] = writeWidth(width);
    to.u16(((TEXT_FLOWS.write(direction) ?? 0) << 2) | ((merge ? MERGES[merge] : 0) << 5) | (ALIGNS[verticalAlign] << 7) | (unit! << 9)
      | (fitText ? FIT_TEXT : 0) | (noWrap ? NO_WRAP : 0) | (hideMark ? HIDE_MARK : 0)).bytes(size);
    // Nothing: as the table has it. None at all is another thing.
    for (const [side] of SIDES.slice(0, 4)) to.bytes(!borders?.[side] ? [0, 0, 0, 0] : borders[side].style === 'none' ? NO_LINE.slice(4) : writeBorder80(borders[side], context));
  }
  return to.take();
}

// So many cells of the same width, and then those that have another one.
function insertCells(to: Bytes, edges: readonly number[], gap: number): void {
  const widths = edges.slice(1).map((edge, i) => edge - edges[i]!), [first = 0] = widths;
  writePrl(to, 0x9601, i16(edges[0]! + gap));
  writePrl(to, 0x7621, [0, widths.length, ...i16(first)]);
  widths.forEach((width, i) => { if (width !== first) writePrl(to, 0x7623, [i, i + 1, ...i16(width)]); });
}

function writeCell(to: Bytes, { merge, verticalAlign, direction, width, fitText, noWrap, hideMark }: CellProps, i: number): void {
  const put = (code: number, ...value: readonly number[]): void => writePrl(to, code, [i, i + 1, ...value]);
  if (width !== undefined) put(0xd635, ...writeWidth(width));
  if (merge) writePrl(to, 0xd62b, [i, MERGES[merge]]);
  if (direction && direction !== 'horizontal') put(0x7629, ...u16(TEXT_FLOWS.write(direction) ?? 0));
  if (verticalAlign) put(0xd62c, ALIGNS[verticalAlign]);
  if (fitText !== undefined) put(0xf636, fitText ? 1 : 0);
  if (noWrap !== undefined) put(0xd639, noWrap ? 1 : 0);
  if (hideMark !== undefined) put(0xd642, hideMark ? 1 : 0);
}

const hasShading = (cells: readonly CellProps[]): boolean => cells.some(({ shading }) => shading);
function writeShadings(to: Bytes, codes: readonly number[], cells: readonly CellProps[], write: (shading: Shading | undefined) => readonly number[]): void {
  codes.forEach((code, part) => {
    const own = cells.slice(part * CELLS_OF_SHADING, (part + 1) * CELLS_OF_SHADING);
    if (own.length) writePrl(to, code, own.flatMap(({ shading }) => write(shading)));
  });
}

const writeOwnShadings = (to: Bytes, cells: readonly CellProps[], context: WriteContext): void =>
  writeShadings(to, OWN_SHADINGS, cells, (shading) => (shading ? writeShading(shading, context) : NO_SHADING));

function writeMargins(to: Bytes, code: number, cell: number, margins: CellMargins | undefined): void {
  if (!margins) return;
  for (const [side, bit] of SIDES.slice(0, 4)) {
    const margin = margins[side as keyof CellMargins];
    if (margin !== undefined) writePrl(to, code, [cell, cell + 1, bit, ...writeWidth(margin)]);
  }
}
