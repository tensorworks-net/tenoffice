// Writes tables: the counterpart of read-table.ts and row.ts. A cell is paragraphs, of which the last ends in a mark of its
// own; a row ends in a paragraph with nothing in it that says how the row and all its cells look ([MS-DOC] 2.4.3).
import type { CellMargins, CellProps, RowProps, Table, TableBorders, TableProps, TableRow } from '../model.ts';
import { Bytes } from './bytes.ts';
import type { Story as StoryName } from './fib.ts';
import { frameNumbers } from './paragraph.ts';
import { newRow, ROW, TABLE_CHANGE, TABLE_WALL, USUAL_MARGIN, writeWidth, type RawRow } from './row.ts';
import { TEXT_FLOWS } from './section.ts';
import { writePrl, writeProps } from './sprm.ts';
import { writeBorder, writeBorder80, writeChange, writeShading } from './values.ts';
import type { TextWriter } from './write-text.ts';

// In a cell zeros say nothing, so this is how there is no line.
const NO_LINE = Array<number>(8).fill(255);
const MOST_CELLS = 63, TWIPS = 20;
const SIDES = [['top', 1], ['start', 2], ['bottom', 4], ['end', 8], ['diagonalDown', 16], ['diagonalUp', 32]] as const;
const MERGES = { continue: 1, start: 3 } as const, ALIGNS = { top: 0, center: 1, bottom: 2, justify: 0 } as const;
const FIT_TEXT = 0x1000, NO_WRAP = 0x2000, HIDE_MARK = 0x4000;
// Shading stands in three parts of 22 cells each.
const SHADINGS = [0xd612, 0xd616, 0xd60c], CELLS_OF_SHADING = 22;

export function writeTable(writer: TextWriter, name: StoryName, table: Table, depth: number): void {
  for (const row of table.rows) {
    const cells = row.cells.slice(0, MOST_CELLS), story = writer.stories[name], isInner = depth > 1;
    if (!cells.length) continue;
    if (cells.length < row.cells.length) writer.context.lost(`Cells after the ${MOST_CELLS}rd of a row`);
    for (const { content } of cells) writer.write(name, content, depth, () => (isInner ? { mark: '\r', more: { isInnerCell: true } } : { mark: '\x07', more: {} }));
    const { inserted, deleted } = row.props;
    story.put(isInner ? '\r' : '\x07', writer.look({ ...(inserted && { inserted }), ...(deleted && { deleted }) }));
    writer.endParagraph(story, {}, { inTable: true, isRowEnd: true, depth, ...(isInner && { isInnerCell: true, isInnerRowEnd: true }) }, rowPrls(writer, table, { ...row, cells }));
  }
}

function rowPrls({ context }: TextWriter, table: Table, { props, cells }: TableRow): Uint8Array {
  const to = new Bytes(), { formatChange, ...now } = table.props;
  const own: TableProps = {
    layout: 'auto', ...now, ...props.exceptions, ...(props.align && { align: props.align }), ...(props.cellSpacing !== undefined && { cellSpacing: props.cellSpacing }),
  };
  if (formatChange) {
    writeProps(to, rawRow(formatChange.before, {}, formatChange.before.cellMargins), ROW, context);
    writePrl(to, TABLE_WALL, [1]);
  }
  const raw = rawRow(own, props, table.props.cellMargins), edges = edgesOf(table, props, cells.map((cell) => cell.props), raw);
  writeProps(to, raw, ROW, context);
  writeMargins(to, 0xd634, 0, own.cellMargins);

  const cellBytes = new Bytes().u8(cells.length).u16(...edges);
  for (const { props: cell } of cells) {
    const { merge, verticalAlign = 'top', direction = 'horizontal', borders } = cell, [unit, ...width] = writeWidth(cell.width);
    cellBytes.u16(((TEXT_FLOWS.write(direction) ?? 0) << 2) | ((merge ? MERGES[merge] : 0) << 5) | (ALIGNS[verticalAlign] << 7) | (unit! << 9)
      | (cell.fitText ? FIT_TEXT : 0) | (cell.noWrap ? NO_WRAP : 0) | (cell.hideMark ? HIDE_MARK : 0)).bytes(width);
    // Nothing: as the table has it. None at all is another thing.
    for (const [side] of SIDES.slice(0, 4)) cellBytes.bytes(!borders?.[side] ? [0, 0, 0, 0] : borders[side].style === 'none' ? NO_LINE.slice(4) : writeBorder80(borders[side], context));
  }
  writePrl(to, 0xd608, cellBytes.take());

  cells.forEach(({ props: cell }, i) => {
    for (const [side, bit] of SIDES) {
      const line = cell.borders?.[side as keyof TableBorders];
      if (line) writePrl(to, 0xd62f, [i, i + 1, bit, ...(line.style === 'none' ? NO_LINE : writeBorder(line, context))]);
    }
    writeMargins(to, 0xd632, i, cell.margins);
  });
  SHADINGS.forEach((code, part) => {
    const own = cells.slice(part * CELLS_OF_SHADING, (part + 1) * CELLS_OF_SHADING);
    if (own.some(({ props: { shading } }) => shading)) writePrl(to, code, own.flatMap(({ props: { shading } }) => writeShading(shading ?? {}, context)));
  });
  if (formatChange) writePrl(to, TABLE_CHANGE, writeChange(formatChange, context));
  return to.take();
}

// `margins`: those of the whole table, which its indent is reckoned with. A row can have others.
function rawRow(table: TableProps, row: RowProps, margins: CellMargins | undefined): RawRow {
  const { cellMargins, floating } = table, gap = Math.round((((cellMargins?.start ?? USUAL_MARGIN) + (cellMargins?.end ?? USUAL_MARGIN)) / 2) * TWIPS);
  const place = floating && frameNumbers(floating.x, floating.y);
  return {
    ...newRow(), table, row, gap, left: Math.round(((table.indent ?? 0) - (margins?.start ?? USUAL_MARGIN)) * TWIPS) + gap,
    ...(place && { anchors: place.anchors, x: place.x, y: place.y }),
  };
}

// Where the cells begin, and the last one ends, from where text begins that is in no table.
function edgesOf({ columns }: Table, { columnsBefore = 0 }: RowProps, cells: readonly CellProps[], { left = 0, gap }: RawRow): number[] {
  const grid = [0];
  for (const width of columns) grid.push(grid.at(-1)! + width);
  let column = columnsBefore, at = grid[Math.min(column, columns.length)]!;
  const edges = [at], isWhole = columnsBefore + cells.reduce((sum, { span = 1 }) => sum + span, 0) <= columns.length;
  for (const { span = 1, width } of cells) {
    column += span;
    at = isWhole ? grid[column]! : at + (typeof width === 'number' ? width : 72 * span);
    edges.push(at);
  }
  return edges.map((edge) => Math.max(-0x8000, Math.min(0x7fff, Math.round(edge * TWIPS) + left - gap)) & 0xffff);
}

function writeMargins(to: Bytes, code: number, cell: number, margins: CellMargins | undefined): void {
  if (!margins) return;
  for (const [side, bit] of SIDES.slice(0, 4)) {
    const margin = margins[side as keyof CellMargins];
    if (margin !== undefined) writePrl(to, code, [cell, cell + 1, bit, ...writeWidth(margin)]);
  }
}
