// Writes tables: the counterpart of read-table.ts and row.ts. A cell is paragraphs, of which the last ends in a mark of its
// own; a row ends in a paragraph with nothing in it that says how the row and all its cells look ([MS-DOC] 2.4.3).
import type { Shading } from '../../core/text/properties.ts';
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableProps, TableRow } from '../model.ts';
import { resolveTable, type ResolvedRow } from '../resolve/index.ts';
import { Bytes } from './bytes.ts';
import type { WriteContext } from './context.ts';
import type { Story as StoryName } from './fib.ts';
import { frameNumbers } from './paragraph.ts';
import { newRow, ROW, TABLE_CHANGE, TABLE_WALL, USUAL_MARGIN, writeWidth, type RawRow } from './row.ts';
import { TEXT_FLOWS } from './section.ts';
import { i16, u16, writePrl, writeProps } from './sprm.ts';
import { writeBorder, writeBorder80, writeChange, writeShading } from './values.ts';
import type { TextWriter } from './write-text.ts';

// In a cell zeros say nothing, so this is how there is no line.
const NO_LINE = Array<number>(8).fill(255);
const MOST_CELLS = 63, TWIPS = 20;
const SIDES = [['top', 1], ['start', 2], ['bottom', 4], ['end', 8], ['diagonalDown', 16], ['diagonalUp', 32]] as const;
const MERGES = { continue: 1, start: 3 } as const, ALIGNS = { top: 0, center: 1, bottom: 2, justify: 0 } as const;
const FIT_TEXT = 0x1000, NO_WRAP = 0x2000, HIDE_MARK = 0x4000;
// Shading stands in three parts of 22 cells each.
const SHADINGS = [0xd612, 0xd616, 0xd60c], OWN_SHADINGS = [0xd670, 0xd671, 0xd672], CELLS_OF_SHADING = 22;
const NO_SHADING = [...Array<number>(8).fill(255), 0, 0]; // it is as the style has it

export function writeTable(writer: TextWriter, name: StoryName, table: Table, depth: number): void {
  const resolved = resolveTable(writer.document, table);
  table.rows.forEach((row, r) => {
    const cells = row.cells.slice(0, MOST_CELLS), story = writer.stories[name], isInner = depth > 1;
    if (!cells.length) return;
    if (cells.length < row.cells.length) writer.context.lost(`Cells after the ${MOST_CELLS}rd of a row`);
    for (const { content } of cells) writer.write(name, content, depth, () => (isInner ? { mark: '\r', more: { isInnerCell: true } } : { mark: '\x07', more: {} }));
    const { inserted, deleted } = row.props;
    story.put(isInner ? '\r' : '\x07', writer.look({ ...(inserted && { inserted }), ...(deleted && { deleted }) }));
    writer.endParagraph(story, {}, { inTable: true, isRowEnd: true, depth, ...(isInner && { isInnerCell: true, isInnerRowEnd: true }) }, rowPrls(writer, table, { ...row, cells }, resolved.rows[r]!));
  });
}

function rowPrls({ context }: TextWriter, table: Table, { props, cells }: TableRow, resolved: ResolvedRow): Uint8Array {
  const to = new Bytes(), { formatChange, ...now } = table.props;
  const own: TableProps = {
    layout: 'auto', ...now, ...props.exceptions, ...(props.align && { align: props.align }), ...(props.cellSpacing !== undefined && { cellSpacing: props.cellSpacing }),
  };
  if (formatChange) {
    writeProps(to, rawRow(formatChange.before, {}), ROW, context);
    writePrl(to, TABLE_WALL, [1]);
  }
  const raw = rawRow(own, props), edges = edgesOf(table, props, cells.map((cell) => cell.props)), looks = cells.map((cell) => cell.props);
  // What TDefTable says is said about lines and shading as well, so that Word has it only in tables without a style.
  const isStyled = own.style !== undefined && context.style(own.style) !== undefined, { gap } = raw;
  if (isStyled) insertCells(to, edges, gap);
  writeProps(to, isStyled ? raw : { ...raw, left: edges[0]! + gap }, ROW, context);
  writeMargins(to, 0xd634, 0, own.cellMargins);
  if (isStyled) looks.forEach((cell, i) => writeCell(to, cell, i));
  else writePrl(to, 0xd608, cellsOf(edges, looks, context));

  looks.forEach((cell, i) => {
    for (const [side, bit] of SIDES) {
      const line = cell.borders?.[side as keyof TableBorders];
      if (line) writePrl(to, 0xd62f, [i, i + 1, bit, ...(line.style === 'none' ? NO_LINE : writeBorder(line, context))]);
    }
    writeMargins(to, 0xd632, i, cell.margins);
  });
  // What the cells look like in the end is for those that know nothing of styles for tables.
  const shown = isStyled ? resolved.cells.slice(0, cells.length).map((cell) => cell.props) : looks;
  if (isStyled && (hasShading(looks) || hasShading(shown))) writeShadings(to, OWN_SHADINGS, looks, (shading) => (shading ? writeShading(shading, context) : NO_SHADING));
  if (hasShading(shown)) writeShadings(to, SHADINGS, shown, (shading = {}) => writeShading(shading, context));
  if (formatChange) writePrl(to, TABLE_CHANGE, writeChange(formatChange, context));
  return to.take();
}

function rawRow(table: TableProps, row: RowProps): RawRow {
  const { cellMargins, floating } = table, { left: _, ...plain } = newRow(), place = floating && frameNumbers(floating.x, floating.y);
  return {
    ...plain, table, row, gap: Math.round((((cellMargins?.start ?? USUAL_MARGIN) + (cellMargins?.end ?? USUAL_MARGIN)) / 2) * TWIPS),
    ...(place && { anchors: place.anchors, x: place.x, y: place.y }),
  };
}

// Where the cells begin, and the last one ends, from where text begins that is in no table. The indent of a table is that of
// the text in it, with the margins of the whole table, though a row can have others.
function edgesOf({ columns, props: { indent = 0, cellMargins } }: Table, { columnsBefore = 0 }: RowProps, cells: readonly CellProps[]): number[] {
  const grid = [0];
  for (const width of columns) grid.push(grid.at(-1)! + width);
  let column = columnsBefore, at = grid[Math.min(column, columns.length)]!;
  const edges = [at], isWhole = columnsBefore + cells.reduce((sum, { span = 1 }) => sum + span, 0) <= columns.length;
  for (const { span = 1, width } of cells) {
    column += span;
    at = isWhole ? grid[column]! : at + (typeof width === 'number' ? width : 72 * span);
    edges.push(at);
  }
  const left = indent - (cellMargins?.start ?? USUAL_MARGIN);
  return edges.map((edge) => Math.max(-0x8000, Math.min(0x7fff, Math.round((edge + left) * TWIPS))));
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
  if (direction) put(0x7629, ...u16(TEXT_FLOWS.write(direction) ?? 0));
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

function writeMargins(to: Bytes, code: number, cell: number, margins: CellMargins | undefined): void {
  if (!margins) return;
  for (const [side, bit] of SIDES.slice(0, 4)) {
    const margin = margins[side as keyof CellMargins];
    if (margin !== undefined) writePrl(to, code, [cell, cell + 1, bit, ...writeWidth(margin)]);
  }
}
