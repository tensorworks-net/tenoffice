// Tables, which are the same in Pages, Numbers and Keynote. What is in the cells is in tiles of 256 rows, and refers to lists of texts,
// styles, formulas and formats. docs/checklist/iwork.md says which field is what.
import { DamagedError } from '../error.ts';
import type { IwaPackage } from './archive.ts';
import { cellsIn, readCell, type PackedCell } from './cell.ts';
import { FORMAT } from './format.ts';
import type { Message } from './message.ts';

export const TABLE_INFO = 6000, TABLE_MODEL = 6001;
const TILE = 6002, HEADERS = 6006, LIST = 6005, LIST_SEGMENT = 6011, MERGES = 6144, MENU = 6206, RICH_TEXT = 6218, STROKES = 6305, STROKE_LAYER = 6306;
const MOST_ROWS = 1_000_000, MOST_COLUMNS = 16_384; // Numbers has 1000 columns at most

export interface TableCell extends PackedCell {
  readonly row: number;
  readonly column: number;
}
export interface Span { readonly row: number; readonly column: number; readonly rows: number; readonly columns: number }
export interface Header { readonly size?: number; readonly hidden?: boolean }
// A line along the edge of cells: at the top or the left of row or column `at`, or for `after` at its bottom or right.
export interface Stroke { readonly at: number; readonly from: number; readonly count: number; readonly stroke: Message; readonly order: number }
export type StrokeSide = 'left' | 'right' | 'top' | 'bottom';

type ListName = 'string' | 'style' | 'formula' | 'oldFormat' | 'error' | 'rich' | 'condition' | 'comment' | 'control' | 'format' | 'menu';
const LISTS: Readonly<Record<ListName, number>> = { string: 4, style: 5, formula: 6, oldFormat: 11, error: 12, rich: 17, condition: 18, comment: 19, control: 21, format: 22, menu: 16 };

export class IwaTable {
  readonly model: Message;
  readonly name: string;
  readonly rows: number;
  readonly columns: number;
  readonly headerRows: number;
  readonly headerColumns: number;
  readonly footerRows: number;
  readonly #file: IwaPackage;
  readonly #store: Message | undefined;
  readonly #lists = new Map<ListName, ReadonlyMap<number, Message>>();

  constructor(file: IwaPackage, model: Message) {
    this.#file = file;
    this.model = model;
    this.#store = model.message(4);
    this.name = model.text(8) ?? '';
    this.rows = model.number(6) ?? 0;
    this.columns = model.number(7) ?? 0;
    if (this.rows > MOST_ROWS || this.columns > MOST_COLUMNS) throw new DamagedError(`A table with ${this.rows} rows and ${this.columns} columns`);
    this.headerRows = model.number(9) ?? 0;
    this.headerColumns = model.number(10) ?? 0;
    this.footerRows = model.number(11) ?? 0;
  }

  get defaultHeight(): number { return this.model.float(16) ?? 20; }
  get defaultWidth(): number { return this.model.float(17) ?? 98; }
  get rowHeaders(): ReadonlyMap<number, Header> { return this.#headers((this.#store?.message(1)?.references(2) ?? [])); }
  get columnHeaders(): ReadonlyMap<number, Header> { return this.#headers(this.#store?.references(2) ?? []); }

  // Those that are of the usual size are not in it.
  #headers(ids: readonly number[]): ReadonlyMap<number, Header> {
    const headers = new Map<number, Header>();
    for (const id of ids) for (const entry of this.#file.get(id, HEADERS)?.messages(2) ?? []) {
      const size = entry.float(2), hidden = !!entry.number(3);
      if (size || hidden) headers.set(entry.number(1) ?? 0, { ...(size ? { size } : {}), ...(hidden ? { hidden } : {}) });
    }
    return headers;
  }

  // An entry of a list, by the key that a cell has for it.
  entry(name: ListName, key: number | undefined): Message | undefined {
    if (key === undefined) return undefined;
    let list = this.#lists.get(name);
    if (!list) {
      const found = this.#file.get(this.#store?.reference(LISTS[name]), LIST), entries = [found, ...(found?.references(4) ?? []).map((id) => this.#file.get(id, LIST_SEGMENT))].flatMap((part) => part?.messages(3) ?? []);
      list = new Map(entries.map((entry) => [entry.number(1) ?? 0, entry]));
      this.#lists.set(name, list);
    }
    return list.get(key);
  }
  textOf(cell: PackedCell): string | undefined { return this.entry('string', cell.string)?.text(3); }
  // What can be chosen in a cell. The first item is mostly that there is nothing.
  choices(cell: PackedCell): (string | undefined)[] | undefined {
    const menu = this.entry('control', cell.control)?.message(12)?.reference(6) ?? this.entry('menu', this.formatOf(cell)?.number(38))?.reference(4);
    return this.#file.get(menu, MENU)?.messages(2).map((item) => item.message(5)?.text(1) ?? item.message(4)?.float(1)?.toString());
  }
  // Files of 2013 have only the number of the item that is chosen.
  chosen(cell: PackedCell): string | undefined { return cell.number !== undefined && this.formatOf(cell)?.number(1) === FORMAT.menu ? this.choices(cell)?.[cell.number] ?? '' : undefined; }
  // The message of the text of a cell with more than one format in it.
  storageOf(cell: PackedCell): Message | undefined { return this.#file.get(this.#file.get(this.entry('rich', cell.rich)?.reference(9), RICH_TEXT)?.reference(1)); }
  formatOf(cell: PackedCell): Message | undefined { return (this.entry('format', cell.format) ?? this.entry('oldFormat', cell.format))?.message(6); }
  styleOf(key: number | undefined): number | undefined { return this.entry('style', key)?.reference(4); }

  *cells(): Generator<TableCell> {
    const tiles = this.#store?.message(3), size = tiles?.number(2) || 256;
    for (const tile of tiles?.messages(1) ?? []) {
      const first = (tile.number(1) ?? 0) * size;
      for (const row of this.#file.get(tile.reference(2), TILE)?.messages(5) ?? []) {
        const at = first + (row.number(1) ?? 0), now = row.bytes(6), data = now?.length ? now : row.bytes(3), offsets = now?.length ? row.bytes(7) : row.bytes(4);
        if (at >= this.rows || !data || !offsets) continue;
        for (const [column, cell] of cellsIn(data, offsets, row.flag(8) ?? false)) if (column < this.columns) yield { row: at, column, ...readCell(cell) };
      }
    }
  }

  // Cells that are one. Newer files have each as a formula that is a range, older ones as two packed numbers.
  get merges(): Span[] {
    const spans: Span[] = [];
    for (const entry of this.model.message(47)?.message(2)?.messages(3) ?? []) {
      for (const node of entry.message(2)?.message(1)?.messages(1) ?? []) {
        const range = node.message(40), [columns, rows] = [range?.message(3), range?.message(4)];
        if (!columns || !rows) continue;
        const [left, top] = [columns.number(1) ?? 0, rows.number(1) ?? 0];
        spans.push({ row: top, column: left, rows: (rows.number(2) ?? top) - top + 1, columns: (columns.number(2) ?? left) - left + 1 });
      }
    }
    if (!spans.length) for (const range of this.#file.get(this.#store?.reference(13), MERGES)?.messages(1) ?? []) {
      const at = range.message(1)?.fixed(1), size = range.message(2)?.fixed(1);
      if (at !== undefined && size !== undefined) spans.push({ row: at & 0xffff, column: at >>> 16, rows: size & 0xffff, columns: size >>> 16 });
    }
    return spans.filter(({ row, column, rows, columns }) => rows > 0 && columns > 0 && rows * columns > 1 && row + rows <= this.rows && column + columns <= this.columns);
  }

  // The lines that somebody has drawn along edges, in the order they were drawn in; the others come from the table's style.
  strokes(side: StrokeSide): Stroke[] {
    const field = { left: 4, right: 5, top: 6, bottom: 7 }[side], found: Stroke[] = [];
    for (const id of this.#file.get(this.model.reference(49), STROKES)?.references(field) ?? []) {
      const layer = this.#file.get(id, STROKE_LAYER);
      for (const run of layer?.messages(2) ?? []) {
        const stroke = run.message(3);
        if (stroke) found.push({ at: layer?.number(1) ?? 0, from: run.number(1) ?? 0, count: run.number(2) ?? 0, stroke, order: run.number(4) ?? 0 });
      }
    }
    return found.sort((a, b) => a.order - b.order);
  }
}
