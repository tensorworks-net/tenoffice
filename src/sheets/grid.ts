// The cells of a sheet, with its rows' and columns' sizes. Sparse, and immutable: an edit gives a new grid that shares
// all it did not touch.
//
// How the cells are kept is in chunks.ts, the properties of rows and columns in stretches.ts.
import type { Editable } from '../core/document/op.ts';
import type { Allowance } from '../core/limits.ts';
import { equal } from '../core/equal.ts';
import { isEmpty } from '../core/text/text.ts';
import { type CellEdits, CHUNK, type Chunk, chunkBefore, chunksBefore, chunksOf, Column, columnFor, type ColumnLists, cutChunks, endOf, followedChunks, type Following, isBlank, joinChunks, place, withCells, withColumnsMoved } from './chunks.ts';
import type { Cell, CellFormat, CellValue, ColumnInfo, RowInfo } from './model.ts';
import { append, changed, cut, infoAt, join, type Stretch, type Stretches } from './stretches.ts';

export const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384;

export type GridEdit =
  // Cells to replace; null empties one. `follows`: they are only what comes of the rows or columns that came or went just before, in
  // formulas. A shared workbook finds that by itself. `carried`: where what is in them was before, as after sorting. So many cells
  // come to a range as go from it. In a shared workbook what others are entering there meanwhile goes along.
  | { readonly cells: CellEdits; readonly follows?: true; readonly [HOW]?: How; readonly carried?: readonly Carried[] }
  // Rows or columns come in before the one at `at` or go, and those after them move. What is moved past the last one is gone.
  // `back`: they were deleted, and this is how the sheet was with them.
  | { readonly insert: 'rows' | 'columns'; readonly back?: Grid } & Where
  | { readonly delete: 'rows' | 'columns' } & Where
  // Properties for `count` of them from `at`; a property that is null is taken away.
  | { readonly rows: { readonly [K in keyof RowInfo]?: RowInfo[K] | null } } & Where
  | { readonly columns: { readonly [K in keyof ColumnInfo]?: ColumnInfo[K] | null } } & Where;
// How cells follow, for those who need not see a million of them: by the same change to every formula, or by being what they were
// before that. It goes with an edit in this program only: a copy of the edit has just the cells.
export const HOW: unique symbol = Symbol('how');
export type How = Following | { readonly before: Grid };
export interface Carried {
  readonly from: CellRange;
  readonly to: { readonly row: number; readonly column: number };
}
// At one place or at several, from the first to the last, counted before anything comes or goes: a filter hides thousands of
// stretches, and those between them are deleted.
type Where = { readonly at: number; readonly count: number } | { readonly stretches: Places };
export type Places = readonly (readonly [at: number, count: number])[];

export const placesOf = (where: Where): Places => ('stretches' in where ? where.stretches : [[where.at, where.count]]);
export const whereOf = (stretches: Places): Where => {
  const [[at, count] = [0, 0]] = stretches;
  return stretches.length > 1 ? { stretches } : { at, count };
};

export interface CellRange {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;                 // inclusive, as `right`
  readonly right: number;
}

export const WHOLE_SHEET: CellRange = { top: 0, left: 0, bottom: MAX_ROWS - 1, right: MAX_COLUMNS - 1 };

// A grid as plain data, for JSON or to make one: `grid.toJSON()` one way, `gridOf(data)` the other.
export interface GridData {
  readonly cells?: Iterable<readonly [row: number, column: number, cell: Cell]>;
  readonly rows?: Iterable<readonly [index: number, count: number, info: RowInfo]>;
  readonly columns?: Iterable<readonly [index: number, count: number, info: ColumnInfo]>;
}

// And as it is kept, for a worker: these lists are copied much quicker than cells. `grid.lists` and `gridFrom(lists)`.
export interface GridLists {
  readonly chunks: readonly (Omit<Chunk, 'cells'> & { readonly cells: readonly ColumnLists[] })[];
  readonly rows: Stretches<RowInfo>;
  readonly columns: Stretches<ColumnInfo>;
}

interface Parts {
  readonly chunks: readonly Chunk[];
  readonly rows: Stretches<RowInfo>;
  readonly columns: Stretches<ColumnInfo>;
}

export class Grid implements Editable<GridEdit> {
  readonly #parts: Parts;
  #used: CellRange | undefined;            // once it was asked for: a grid does not change, and a million rows are thousands of chunks

  constructor(parts: Parts) { // to make one: EMPTY_GRID, gridOf or GridBuilder
    this.#parts = parts;
  }

  cell(row: number, column: number): Cell | undefined {
    const { chunks } = this.#parts, chunk = chunks[chunkBefore(chunks, row)];
    if (!chunk || row >= endOf(chunk)) return undefined;
    const at = place(chunk.columns, column);
    return chunk.columns[at] === column ? chunk.cells[at]!.cell(row - chunk.at) : undefined;
  }

  row(index: number): RowInfo | undefined {
    return infoAt(this.#parts.rows, index);
  }

  column(index: number): ColumnInfo | undefined {
    return infoAt(this.#parts.columns, index);
  }

  // The smallest range with all cells that have a value, a formula or a format.
  get used(): CellRange | undefined {
    const { chunks } = this.#parts;
    if (this.#used || !chunks.length) return this.#used;
    let left = MAX_COLUMNS, right = 0;
    for (const { columns } of chunks) {
      left = Math.min(left, columns[0]!);
      right = Math.max(right, columns.at(-1)!);
    }
    return (this.#used = { top: chunks[0]!.at, left, bottom: endOf(chunks.at(-1)!) - 1, right });
  }

  // Row by row, from left to right.
  *cells(range: CellRange = WHOLE_SHEET): Generator<readonly [row: number, column: number, cell: Cell]> {
    const { chunks } = this.#parts;
    for (let i = Math.max(0, chunkBefore(chunks, range.top)); i < chunks.length; i++) {
      const { at, height, columns, cells } = chunks[i]!, first = place(columns, range.left), last = place(columns, range.right + 1);
      if (at > range.bottom) return;
      if (first === last) continue;
      const end = Math.min(height, range.bottom - at + 1);
      for (let r = Math.max(0, range.top - at); r < end; r++) {
        for (let c = first; c < last; c++) {
          const cell = cells[c]!.cell(r);
          if (cell) yield [at + r, columns[c]!, cell];
        }
      }
    }
  }

  // The same for all of them, several times as quick, for no cell becomes an object.
  scan(visit: (row: number, column: number, value: CellValue | undefined, format: CellFormat | undefined, formula: string | undefined) => void): void {
    for (const { at, height, columns, cells } of this.#parts.chunks) {
      for (let r = 0; r < height; r++) {
        for (let c = 0; c < cells.length; c++) {
          const column = cells[c]!;
          if (column.has(r)) visit(at + r, columns[c]!, column.value(r), column.format(r), column.formula(r));
        }
      }
    }
  }

  // Whether there are formulas, and whether some may be about other sheets.
  get hasFormulas(): boolean {
    return this.#parts.chunks.some(({ cells }) => cells.some((column) => column.hasFormulas));
  }
  get leadsElsewhere(): boolean {
    return this.#parts.chunks.some(({ cells }) => cells.some((column) => column.leadsElsewhere));
  }

  // Goes through the cells that have a formula, or that one of them fills. Other columns cost nothing.
  eachFormula(visit: (row: number, column: number, cell: Cell) => void): void {
    for (const { at, height, columns, cells } of this.#parts.chunks) {
      const which = [...cells.keys()].filter((c) => cells[c]!.hasFormulas);
      if (which.length) for (let r = 0; r < height; r++) for (const c of which) if (cells[c]!.hasFormula(r)) visit(at + r, columns[c]!, cells[c]!.cell(r)!);
    }
  }

  // Of those the ones that say which cells they fill. Quick, also where there are a hundred thousand others.
  eachFilling(visit: (row: number, column: number, cell: Cell) => void): void {
    for (const { at, columns, cells } of this.#parts.chunks) {
      for (const [c, column] of cells.entries()) for (const r of column.filling) visit(at + r, columns[c]!, column.cell(r)!);
    }
  }

  // Stretches of rows with the same properties. Rows without any are left out.
  *rows(): Generator<readonly [index: number, count: number, info: RowInfo]> {
    for (const { at, count, info } of this.#parts.rows) yield [at, count, info];
  }

  *columns(): Generator<readonly [index: number, count: number, info: ColumnInfo]> {
    for (const { at, count, info } of this.#parts.columns) yield [at, count, info];
  }

  // The same as a list, which stays the same object for as long as no properties change: something to remember things by.
  get rowInfos(): Stretches<RowInfo> {
    return this.#parts.rows;
  }
  get columnInfos(): Stretches<ColumnInfo> {
    return this.#parts.columns;
  }

  // The column of the next cell in a row, to the left or the right of a column.
  nearest(row: number, column: number, step: 1 | -1): number | undefined {
    const { chunks } = this.#parts;
    const chunk = chunks[chunkBefore(chunks, row)];
    if (!chunk) return undefined;
    const { at, columns, cells } = chunk, near = place(columns, column);
    for (let c = step < 0 ? near - 1 : columns[near] === column ? near + 1 : near; c >= 0 && c < columns.length; c += step) if (cells[c]!.has(row - at)) return columns[c];
    return undefined;
  }

  edited(edit: GridEdit): Grid {
    const parts = this.#parts;
    if ('cells' in edit && edit[HOW]) {
      const how = edit[HOW];
      return new Grid({ ...parts, chunks: 'before' in how ? chunksBefore(parts.chunks, how.before.#parts.chunks, MAX_ROWS) : followedChunks(parts.chunks, how) });
    }
    if ('cells' in edit) return edit.cells.length ? new Grid({ ...parts, chunks: withCells(parts.chunks, inRows(edit.cells), MAX_ROWS) }) : this;
    const where = placesOf(edit).filter(([, count]) => count > 0);
    if (!where.length) return this;
    if ('rows' in edit) return new Grid({ ...parts, rows: changed(parts.rows, where, (info) => merged(info, edit.rows)) });
    if ('columns' in edit) return new Grid({ ...parts, columns: changed(parts.columns, where, (info) => merged(info, edit.columns)) });
    if ('insert' in edit && edit.back) return edit.back;
    // The last place first, so that each is still where it was.
    return where.reduceRight<Grid>((grid, [at, count]) =>
      ('insert' in edit ? grid.#moved(edit.insert, at, at, count) : grid.#moved(edit.delete, at, at + count, -count)), this);
  }

  // For cells and for lines, unless some of these are pushed off the sheet, or only their properties change.
  inverse(edit: GridEdit): GridEdit | undefined {
    if ('cells' in edit) {
      const back = (): CellEdits => edit.cells.map(([row, column]) => [row, column, this.cell(row, column) ?? null]);
      return edit[HOW] ? followingEdit({ before: this }, back) : { cells: back() };
    }
    let before = 0;                        // so many lines went or came at the places before each
    if ('delete' in edit) return { insert: edit.delete, ...whereOf(placesOf(edit).map(([at, count]) => [at - (before += count) + count, count])), back: this };
    if (!('insert' in edit)) return undefined;
    const places = placesOf(edit), isRows = edit.insert === 'rows', { rows, columns } = this.#parts, last = (isRows ? rows : columns).at(-1);
    const end = Math.max(((isRows ? this.used?.bottom : this.used?.right) ?? -1) + 1, last ? last.at + last.count : 0);
    if (end + places.reduce((sum, [, count]) => sum + count, 0) > (isRows ? MAX_ROWS : MAX_COLUMNS)) return undefined;
    return { delete: edit.insert, ...whereOf(places.map(([at, count]) => [at + (before += count) - count, count])) };
  }

  // What is before `at` stays, and what is from `from` on moves.
  #moved(what: 'rows' | 'columns', at: number, from: number, by: number): Grid {
    const parts = this.#parts;
    if (what === 'rows') {
      const to = MAX_ROWS - Math.max(by, 0);
      return new Grid({
        ...parts,
        chunks: joinChunks(cutChunks(parts.chunks, 0, at), cutChunks(parts.chunks, from, to, by)),
        rows: join(cut(parts.rows, 0, at), cut(parts.rows, from, to, by)),
      });
    }
    const to = MAX_COLUMNS - Math.max(by, 0);
    return new Grid({
      ...parts,
      chunks: withColumnsMoved(parts.chunks, at, from, to, by),
      columns: join(cut(parts.columns, 0, at), cut(parts.columns, from, to, by)),
    });
  }

  equals(other: unknown): boolean {
    if (this === other) return true;
    if (!(other instanceof Grid) || !equal(this.#parts.rows, other.#parts.rows) || !equal(this.#parts.columns, other.#parts.columns)) return false;
    const { chunks } = this.#parts, others = other.#parts.chunks;
    let same = 0;                          // at the beginning, which need not be looked at
    while (same < chunks.length && chunks[same] === others[same]) same++;
    const rest = { ...WHOLE_SHEET, top: Math.min(chunks[same]?.at ?? MAX_ROWS, others[same]?.at ?? MAX_ROWS) }, theirs = other.cells(rest);
    for (const [row, column, cell] of this.cells(rest)) {
      const { value, done } = theirs.next();
      if (done || value[0] !== row || value[1] !== column || !equal(value[2], cell)) return false;
    }
    return theirs.next().done === true;
  }

  get lists(): GridLists {
    const { chunks, rows, columns } = this.#parts;
    return { chunks: chunks.map((chunk) => ({ ...chunk, cells: chunk.cells.map((column) => column.lists) })), rows, columns };
  }

  toJSON(): GridData {
    return { cells: [...this.cells()], rows: [...this.rows()], columns: [...this.columns()] };
  }
}

// `find` gives the cells, if somebody asks for them after all.
export function followingEdit(how: How, find: () => CellEdits): GridEdit {
  let cells: CellEdits | undefined;
  return { follows: true, [HOW]: how, get cells() { return (cells ??= find()); } };
}

export const EMPTY_GRID: Grid = new Grid({ chunks: [], rows: [], columns: [] });

export const gridFrom = ({ chunks, ...rest }: GridLists): Grid => new Grid({ ...rest, chunks: chunks.map((chunk) => ({ ...chunk, cells: chunk.cells.map(Column.of) })) });

export function gridOf({ cells = [], rows = [], columns = [] }: GridData): Grid {
  const builder = new GridBuilder();
  for (const [row, column, cell] of cells) builder.cell(row, column, cell);
  for (const [at, count, info] of rows) builder.rows(at, count, info);
  for (const [at, count, info] of columns) builder.columns(at, count, info);
  return builder.build();
}

// Makes a grid from what a file says. Things may come in any order; in order is quickest.
// A reader gives it the `room` that its file has for cells in all sheets. A formula counts as four, as it takes that much once it is
// calculated, and so do 32 places in a list that are empty above a cell, if it stands alone. A row that has a height counts as one.
export class GridBuilder {
  readonly #room: Allowance | undefined;
  readonly #chunks = new Map<number, { readonly columns: number[]; readonly cells: Column[] }>();
  #last = { key: -1, columns: [] as number[], cells: [] as Column[] }; // the chunk that was asked for before
  #rows: Stretch<RowInfo>[] = [];
  #columns: Stretch<ColumnInfo>[] = [];

  constructor(room?: Allowance) { this.#room = room; }

  cell(row: number, column: number, cell: Cell): void {
    if (row >= MAX_ROWS || column >= MAX_COLUMNS || isBlank(cell) || this.#room?.take(cell.formula === undefined ? 1 : 4) === false) return;
    const key = Math.floor(row / CHUNK);
    if (key !== this.#last.key) {
      this.#last = { key, ...(this.#chunks.get(key) ?? { columns: [], cells: [] }) };
      this.#chunks.set(key, this.#last);
    }
    const { columns, cells } = this.#last, at = row % CHUNK, list = cells[columnFor(columns, cells, column)]!;
    if (at > list.height + 7 && this.#room?.take((at - list.height) >> 3) === false) return;
    list.put(at, cell);
  }

  has(row: number, column: number): boolean {
    const chunk = this.#chunks.get(Math.floor(row / CHUNK));
    if (!chunk) return false;
    const at = place(chunk.columns, column);
    return chunk.columns[at] === column && chunk.cells[at]!.has(row % CHUNK);
  }

  rows(at: number, count: number, info: RowInfo): void {
    if (this.#room?.take() === false) return;
    // A row present in a file can differ in height or visibility from an absent one. Give it a property
    // even when it has none, so undo can tell the two apart after a resize or deletion.
    this.#rows = withStretch(this.#rows, at, Math.min(count, MAX_ROWS - at), isEmpty(info) ? { hidden: false } : info);
  }

  columns(at: number, count: number, info: ColumnInfo): void {
    this.#columns = withStretch(this.#columns, at, Math.min(count, MAX_COLUMNS - at), info);
  }

  build(): Grid {
    const chunks: Chunk[] = [];
    let shared: readonly number[] = [];    // the columns of tables are the same in every chunk
    for (const key of [...this.#chunks.keys()].sort((a, b) => a - b)) {
      const { columns, cells } = this.#chunks.get(key)!;
      if (!sameNumbers(shared, columns)) shared = columns;
      chunks.push(...chunksOf(key * CHUNK, shared, cells.map((column) => column.slice()))); // lists that grew have room to spare
    }
    return new Grid({ chunks, rows: this.#rows, columns: this.#columns });
  }
}

const sameNumbers = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

function withStretch<T extends object>(list: Stretch<T>[], at: number, count: number, info: T): Stretch<T>[] {
  const last = list.at(-1);
  if (count <= 0) return list;
  if (last && last.at + last.count > at) return changed(list, [[at, count]], () => info) as Stretch<T>[];
  append(list, { at, count, info });
  return list;
}

function merged<T extends object>(info: T | undefined, change: { readonly [K in keyof T]?: T[K] | null }): T | undefined {
  const result = { ...info, ...change } as T;
  for (const key in result) if (result[key] === null || result[key] === undefined) delete result[key];
  for (const _ in result) return result;
  return undefined;
}

// From the first row to the last, as they mostly come. Those of one row stay in order.
function inRows(cells: CellEdits): CellEdits {
  let last = 0;
  for (const cell of cells) {
    if (cell[0] < last || cell[0] >= MAX_ROWS || cell[1] >= MAX_COLUMNS) return cells.filter(([row, column]) => row < MAX_ROWS && column < MAX_COLUMNS).sort(([a], [b]) => a - b);
    last = cell[0];
  }
  return cells;
}
