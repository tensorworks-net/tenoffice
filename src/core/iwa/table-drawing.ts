// Tables on slides and in the text of Pages: values are shown as text, the way their formats say.
import type { CellBorders, DrawingTable, DrawingTableCell, TableFrame } from '../drawing/model.ts';
import type { ParagraphProps } from '../text/properties.ts';
import { paragraph, run, type RichText } from '../text/text.ts';
import type { Base } from './drawing.ts';
import { shownValue } from './format.ts';
import type { Message } from './message.ts';
import type { Reading } from './reading.ts';
import { bodyOf } from './drawing.ts';
import { storyText, textLook, visible } from './shape-text.ts';
import { fillOf, lineOf } from './style.ts';
import { IwaTable, TABLE_MODEL, type StrokeSide, type TableCell } from './table.ts';
import { TableLook } from './table-look.ts';

const MOST_CELLS = 200_000, ERROR = '\u26a0';

export interface ShownCell {
  readonly row: number;
  readonly column: number;
  readonly text: RichText;
  readonly rows: number;                   // more than one if cells are one
  readonly columns: number;
  readonly fill?: Message;
  readonly look: ReturnType<TableLook['cellStyle']>;
  readonly edges: Readonly<Partial<Record<StrokeSide, Message>>>;
  readonly isCovered?: 'across' | 'down' | 'both';
}
export interface ShownTable { readonly table: IwaTable; readonly widths: readonly number[]; readonly heights: readonly number[]; readonly cells: readonly (readonly ShownCell[])[] }

export function shownTable(reading: Reading, info: Message): ShownTable | undefined {
  const model = reading.file.get(info.reference(2), TABLE_MODEL);
  if (!model) return undefined;
  const table = new IwaTable(reading.file, model), look = new TableLook(table, reading.styles), columns = Math.min(table.columns, 1000), rows = Math.min(table.rows, Math.floor(MOST_CELLS / Math.max(1, columns)));
  if (rows < table.rows || columns < table.columns) reading.missing.add('The rest of a very large table');
  const values = new Map<number, TableCell>(), covered = new Map<number, 'across' | 'down' | 'both'>(), spans = new Map<number, readonly [rows: number, columns: number]>(), place = (row: number, column: number): number => row * columns + column;
  for (const cell of table.cells()) if (cell.row < rows && cell.column < columns) values.set(place(cell.row, cell.column), cell);
  for (const { row, column, rows: down, columns: across } of table.merges) {
    if (row + down > rows || column + across > columns) continue;
    spans.set(place(row, column), [down, across]);
    for (let r = row; r < row + down; r++) for (let c = column; c < column + across; c++) if (r > row || c > column) covered.set(place(r, c), r === row ? 'across' : c === column ? 'down' : 'both');
  }
  const { rowHeaders, columnHeaders } = table, widths = Array.from({ length: columns }, (_, i) => columnHeaders.get(i)?.size ?? table.defaultWidth), heights = Array.from({ length: rows }, (_, i) => rowHeaders.get(i)?.size ?? table.defaultHeight);
  const cells = heights.map((_, row) => widths.map((_, column): ShownCell => {
    const cell = values.get(place(row, column)), part = look.partOf(row, column), [down, across] = spans.get(place(row, column)) ?? [1, 1], fill = look.fill(cell, row, part), isCovered = covered.get(place(row, column));
    return {
      row, column, rows: down, columns: across, text: textOf(reading, table, cell, look.textStyle(cell, part)), look: look.cellStyle(cell, part), edges: look.edges(row, column, down, across),
      ...(fill && { fill }), ...(isCovered && { isCovered }),
    };
  }));
  return { table, widths, heights, cells };
}

const RIGHT: ReadonlySet<TableCell['kind']> = new Set(['number', 'currency', 'date', 'duration']);

function textOf(reading: Reading, table: IwaTable, cell: TableCell | undefined, style: number | undefined): RichText {
  const storage = cell?.kind === 'rich' ? table.storageOf(cell) : undefined;
  if (storage) return storyText(reading, storage, style);
  const { character, paragraph: look } = textLook(reading, style), text = !cell ? '' : cell.kind === 'text' ? table.textOf(cell) ?? '' : cell.kind === 'error' ? ERROR : shownValue(cell, reading.formatOf(table.formatOf(cell)));
  // What is a number stands at the right if nobody has said where.
  const props: ParagraphProps = cell && RIGHT.has(cell.kind) && (look.align ?? 'start') === 'start' ? { ...look, align: 'right' } : look;
  return { blocks: visible(text).split('\n').map((line) => paragraph(line ? [run(line, character)] : [], props, character)) };
}

export function tableFrameOf(reading: Reading, info: Message, base: Base): TableFrame | undefined {
  const shown = shownTable(reading, info);
  if (!shown) return undefined;
  const { widths, heights, cells } = shown;
  const rows = cells.map((row, i) => ({ id: String(i + 1), height: heights[i]!, cells: row.map((cell) => drawnCell(reading, cell, heights[i]!)) }));
  const table: DrawingTable = { columns: widths.map((width, i) => ({ id: String(i + 1), width })), rows };
  return { ...base, type: 'table', frame: { ...base.frame, width: total(widths), height: total(heights) }, table };
}
export const total = (sizes: readonly number[]): number => sizes.reduce((sum, size) => sum + size, 0);

function drawnCell({ pictureOf }: Reading, { text, look, fill: colors, edges, rows, columns, isCovered }: ShownCell, height: number): DrawingTableCell {
  const fill = fillOf(colors, pictureOf), borders: CellBorders = Object.fromEntries((['left', 'right', 'top', 'bottom'] as const).flatMap((side) => { const line = lineOf(edges[side]); return line ? [[side, line]] : []; }));
  const { insetLeft, insetRight, insetTop, insetBottom, anchor } = bodyOf(cellLook(look), false, { x: 0, y: 0, width: 0, height });
  return {
    text: isCovered ? { blocks: [paragraph()] } : text, body: { insetLeft, insetRight, insetTop, insetBottom, anchor: anchor === 'justify' ? 'top' : anchor } as DrawingTableCell['body'] & object,
    fill: fill ?? { type: 'none' }, borders, ...(rows > 1 && { rowSpan: rows }), ...(columns > 1 && { columnSpan: columns }), ...(isCovered && { merged: isCovered }),
  };
}
