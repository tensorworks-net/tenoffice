// What a table looks like: its style says how each of its parts is, the headers, the footers and the body, and cells may have styles of
// their own. Lines come from the style too, unless somebody has drawn others along the edges of cells.
import type { PackedCell } from './cell.ts';
import type { Message } from './message.ts';
import type { Look, Styles } from './style.ts';
import type { IwaTable, StrokeSide } from './table.ts';

export type TablePart = 'body' | 'headerRow' | 'headerColumn' | 'footerRow';
type Edges = Readonly<Partial<Record<StrokeSide, Message>>>;

// Where the model has the styles of cells and of text for each part, and the style the lines: around the part, between its rows, between
// its columns, and towards the body.
const CELL_STYLES: Readonly<Record<TablePart, number>> = { body: 18, headerRow: 19, headerColumn: 20, footerRow: 21 };
const TEXT_STYLES: Readonly<Record<TablePart, number>> = { body: 24, headerRow: 25, headerColumn: 26, footerRow: 27 };
const LINES: Readonly<Record<TablePart, { readonly border: number; readonly rows: number; readonly columns: number; readonly separator?: number }>> = {
  headerRow: { separator: 46, border: 47, rows: 48, columns: 49 }, headerColumn: { border: 50, separator: 51, rows: 52, columns: 53 },
  footerRow: { separator: 54, border: 55, rows: 56, columns: 57 }, body: { border: 58, rows: 60, columns: 61 },
};
// Whether they are to be seen.
const SHOWS = { bodyColumns: 33, bodyRows: 34, headerRow: 35, headerColumn: 36, footerRow: 37, border: 38, headerColumnRows: 42, headerRowColumns: 43, footerRowColumns: 44 } as const;
const BANDED = 1, BAND = 2;
// The properties of a cell's style.
export const CELL = { fill: 1, wrap: 3, anchor: 8, padding: 9 } as const;

export class TableLook {
  readonly #table: IwaTable;
  readonly #styles: Styles;
  readonly #look: Look;
  readonly #drawn: Readonly<Record<'across' | 'down', ReadonlyMap<string, Message>>>; // by the row and the column that a line is above or to the left of
  readonly #isBanded: boolean;

  constructor(table: IwaTable, styles: Styles) {
    [this.#table, this.#styles, this.#look] = [table, styles, styles.look(table.model.reference(3), 11)];
    this.#isBanded = this.#look.flag(BANDED) ?? false;
    this.#drawn = { across: drawn(table, ['top', 'bottom']), down: drawn(table, ['left', 'right']) };
  }

  partOf(row: number, column: number): TablePart {
    const { headerRows, headerColumns, footerRows, rows } = this.#table;
    return row < headerRows ? 'headerRow' : row >= rows - footerRows ? 'footerRow' : column < headerColumns ? 'headerColumn' : 'body';
  }
  cellStyle(cell: PackedCell | undefined, part: TablePart): Look { return this.#styles.look(this.#table.styleOf(cell?.cellStyle) ?? this.#table.model.reference(CELL_STYLES[part]), 11); }
  textStyle(cell: PackedCell | undefined, part: TablePart): number | undefined { return this.#table.styleOf(cell?.textStyle) ?? this.#table.model.reference(TEXT_STYLES[part]); }

  // Every second row of the body has a color of its own, where the cells have none.
  fill(cell: PackedCell | undefined, row: number, part: TablePart): Message | undefined {
    const own = this.cellStyle(cell, part).message(CELL.fill), isNothing = !own || [...own.fields].length === 0;
    return isNothing && part === 'body' && this.#isBanded && (row - this.#table.headerRows) % 2 === 1 ? this.#look.message(BAND) : own;
  }

  // The lines around a cell, or around cells that are one.
  edges(row: number, column: number, rows = 1, columns = 1): Edges {
    const [top, bottom, left, right] = [this.#across(row, column), this.#across(row + rows, column), this.#down(row, column), this.#down(row, column + columns)];
    return { ...(top && { top }), ...(bottom && { bottom }), ...(left && { left }), ...(right && { right }) };
  }

  #line(field: number | undefined, isSeen: number | undefined): Message | undefined {
    return field === undefined || (isSeen !== undefined && this.#look.flag(isSeen) === false) ? undefined : this.#look.message(field);
  }
  #across(row: number, column: number): Message | undefined {
    const own = this.#drawn.across.get(`${row} ${column}`), { rows, headerRows, footerRows, headerColumns } = this.#table;
    if (own) return own;
    if (row === 0 || row === rows) return this.#line(LINES[this.partOf(row ? row - 1 : 0, column)].border, SHOWS.border);
    if (row === headerRows) return this.#line(LINES.headerRow.separator, SHOWS.headerRow);
    if (row === rows - footerRows) return this.#line(LINES.footerRow.separator, SHOWS.footerRow);
    const part = this.partOf(row, column);
    return this.#line(LINES[part].rows, part === 'body' ? SHOWS.bodyRows : part === 'headerColumn' && column < headerColumns ? SHOWS.headerColumnRows : undefined);
  }
  #down(row: number, column: number): Message | undefined {
    const own = this.#drawn.down.get(`${row} ${column}`), { columns, headerColumns } = this.#table, part = this.partOf(row, column);
    if (own) return own;
    if (column === 0 || column === columns) return this.#line(LINES[this.partOf(row, column ? column - 1 : 0)].border, SHOWS.border);
    if (column === headerColumns && part !== 'headerRow') return this.#line(LINES.headerColumn.separator, SHOWS.headerColumn);
    return this.#line(LINES[part].columns, part === 'headerRow' ? SHOWS.headerRowColumns : part === 'footerRow' ? SHOWS.footerRowColumns : part === 'body' ? SHOWS.bodyColumns : undefined);
  }
}

const MOST_DRAWN = 1_000_000;

// The last one that was drawn at a place is the one that is there.
function drawn(table: IwaTable, sides: readonly StrokeSide[]): ReadonlyMap<string, Message> {
  const isDown = sides.includes('left'), lines = sides.flatMap((side) => table.strokes(side).map((stroke) => ({ ...stroke, at: stroke.at + (side === 'bottom' || side === 'right' ? 1 : 0) }))).sort((a, b) => a.order - b.order);
  const found = new Map<string, Message>(), most = isDown ? table.rows : table.columns;
  for (const { at, from, count, stroke } of lines) {
    for (let i = from, end = Math.min(from + count, most); i < end && found.size < MOST_DRAWN; i++) found.set(isDown ? `${i} ${at}` : `${at} ${i}`, stroke);
  }
  return found;
}
