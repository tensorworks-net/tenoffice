// The cells of a sheet, with its rows' and columns' sizes. Sparse, and immutable: an edit gives a new grid that shares
// all it did not touch.
//
// Rows are held in chunks of some hundred. An edit of a cell copies its row and the list of its chunk; rows that come or
// go split a chunk and renumber the ones after it. A row is a list of columns and a list of cells, and rows with cells in
// the same columns, as in any table, share the first.
import type { Editable } from '../core/document/op.ts';
import { equal } from '../core/equal.ts';
import type { Cell, ColumnInfo, RowInfo } from './model.ts';
import { append, changed, cut, infoAt, join, type Stretch, type Stretches } from './stretches.ts';

export const MAX_ROWS = 1_048_576, MAX_COLUMNS = 16_384;

export type GridEdit =
  // Cells to replace; null empties one.
  | { readonly cells: readonly (readonly [row: number, column: number, cell: Cell | null])[] }
  // Rows or columns come in or go, and those after them move. What is moved past the last one is gone.
  | { readonly insert: 'rows' | 'columns'; readonly at: number; readonly count: number }
  | { readonly delete: 'rows' | 'columns'; readonly at: number; readonly count: number }
  // Properties for `count` of them from `at`; a property that is null is taken away.
  | { readonly rows: { readonly [K in keyof RowInfo]?: RowInfo[K] | null }; readonly at: number; readonly count: number }
  | { readonly columns: { readonly [K in keyof ColumnInfo]?: ColumnInfo[K] | null }; readonly at: number; readonly count: number };

export interface CellRange {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;                 // inclusive, as `right`
  readonly right: number;
}

export const WHOLE_SHEET: CellRange = { top: 0, left: 0, bottom: MAX_ROWS - 1, right: MAX_COLUMNS - 1 };

// A grid as plain data, for JSON or a worker: `grid.toJSON()` one way, `gridOf(data)` the other.
export interface GridData {
  readonly cells?: Iterable<readonly [row: number, column: number, cell: Cell]>;
  readonly rows?: Iterable<readonly [index: number, count: number, info: RowInfo]>;
  readonly columns?: Iterable<readonly [index: number, count: number, info: ColumnInfo]>;
}

interface Row {
  readonly columns: readonly number[];     // ascending
  readonly cells: readonly Cell[];
}
interface Chunk {
  readonly at: number;                     // the first row; it has cells, and so has the last
  readonly rows: readonly (Row | undefined)[];
  readonly left: number;                   // the outermost columns in use
  readonly right: number;
}
interface Parts {
  readonly chunks: readonly Chunk[];
  readonly rows: Stretches<RowInfo>;
  readonly columns: Stretches<ColumnInfo>;
}

export class Grid implements Editable<GridEdit> {
  readonly #parts: Parts;

  constructor(parts: Parts) { // to make one: EMPTY_GRID, gridOf or GridBuilder
    this.#parts = parts;
  }

  cell(row: number, column: number): Cell | undefined {
    const { chunks } = this.#parts;
    const chunk = chunks[chunkBefore(chunks, row)];
    const line = chunk?.rows[row - chunk.at];
    if (!line) return undefined;
    const at = place(line.columns, column);
    return line.columns[at] === column ? line.cells[at] : undefined;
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
    if (!chunks.length) return undefined;
    let left = MAX_COLUMNS, right = 0;
    for (const chunk of chunks) {
      if (chunk.left < left) left = chunk.left;
      if (chunk.right > right) right = chunk.right;
    }
    return { top: chunks[0]!.at, left, bottom: endOf(chunks.at(-1)!) - 1, right };
  }

  // Row by row, from left to right.
  *cells(range: CellRange = WHOLE_SHEET): Generator<readonly [row: number, column: number, cell: Cell]> {
    const { chunks } = this.#parts;
    for (let i = Math.max(0, chunkBefore(chunks, range.top)); i < chunks.length; i++) {
      const { at, rows, left, right } = chunks[i]!;
      if (at > range.bottom) return;
      if (left > range.right || right < range.left) continue;
      const end = Math.min(rows.length, range.bottom - at + 1);
      for (let r = Math.max(0, range.top - at); r < end; r++) {
        const row = rows[r];
        if (!row) continue;
        const { columns, cells } = row;
        for (let c = place(columns, range.left); c < columns.length && columns[c]! <= range.right; c++) yield [at + r, columns[c]!, cells[c]!];
      }
    }
  }

  // Goes through the cells that have a formula, or that one of them fills. Other cells cost nothing after the first time.
  eachFormula(visit: (row: number, column: number, cell: Cell) => void): void {
    for (const { at, rows } of this.#parts.chunks) {
      const places = formulasIn(rows);
      for (let i = 0; i < places.length; i += 2) {
        const row = rows[places[i]!]!, c = places[i + 1]!;
        visit(at + places[i]!, row.columns[c]!, row.cells[c]!);
      }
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
    const columns = chunk?.rows[row - chunk.at]?.columns;
    if (!columns) return undefined;
    const at = place(columns, column);
    return step < 0 ? columns[at - 1] : columns[columns[at] === column ? at + 1 : at];
  }

  edited(edit: GridEdit): Grid {
    const parts = this.#parts;
    if ('cells' in edit) return edit.cells.length ? new Grid({ ...parts, chunks: withCells(parts.chunks, edit.cells) }) : this;
    const { at, count } = edit;
    if (count <= 0) return this;
    if ('rows' in edit) return new Grid({ ...parts, rows: changed(parts.rows, at, count, (info) => merged(info, edit.rows)) });
    if ('columns' in edit) return new Grid({ ...parts, columns: changed(parts.columns, at, count, (info) => merged(info, edit.columns)) });
    // What is before `at` stays, and what is from `from` on moves.
    const [what, from, by] = 'insert' in edit ? [edit.insert, at, count] : [edit.delete, at + count, -count];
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
    const theirs = other.cells();
    for (const [row, column, cell] of this.cells()) {
      const { value, done } = theirs.next();
      if (done || value[0] !== row || value[1] !== column || !equal(value[2], cell)) return false;
    }
    return theirs.next().done === true;
  }

  toJSON(): GridData {
    return { cells: [...this.cells()], rows: [...this.rows()], columns: [...this.columns()] };
  }
}

export const EMPTY_GRID: Grid = new Grid({ chunks: [], rows: [], columns: [] });

export function gridOf({ cells = [], rows = [], columns = [] }: GridData): Grid {
  const builder = new GridBuilder();
  for (const [row, column, cell] of cells) builder.cell(row, column, cell);
  for (const [at, count, info] of rows) builder.rows(at, count, info);
  for (const [at, count, info] of columns) builder.columns(at, count, info);
  return builder.build();
}

// Makes a grid from what a file says. Things may come in any order; in order is quickest.
export class GridBuilder {
  readonly #chunks = new Map<number, ({ columns: number[]; cells: Cell[] } | undefined)[]>();
  #rows: Stretch<RowInfo>[] = [];
  #columns: Stretch<ColumnInfo>[] = [];

  cell(row: number, column: number, cell: Cell): void {
    if (row >= MAX_ROWS || column >= MAX_COLUMNS || isBlank(cell)) return;
    const key = Math.floor(row / CHUNK);
    let rows = this.#chunks.get(key);
    if (!rows) this.#chunks.set(key, (rows = []));
    const line = (rows[row % CHUNK] ??= { columns: [], cells: [] });
    if (line.columns.length && line.columns.at(-1)! >= column) putInRow(line, column, cell);
    else {
      line.columns.push(column);
      line.cells.push(cell);
    }
  }

  has(row: number, column: number): boolean {
    const columns = this.#chunks.get(Math.floor(row / CHUNK))?.[row % CHUNK]?.columns;
    return columns !== undefined && columns.at(-1)! >= column && columns.includes(column);
  }

  rows(at: number, count: number, info: RowInfo): void {
    this.#rows = withStretch(this.#rows, at, Math.min(count, MAX_ROWS - at), info);
  }

  columns(at: number, count: number, info: ColumnInfo): void {
    this.#columns = withStretch(this.#columns, at, Math.min(count, MAX_COLUMNS - at), info);
  }

  build(): Grid {
    const chunks: Chunk[] = [];
    let shared: readonly number[] = [];
    for (const key of [...this.#chunks.keys()].sort((a, b) => a - b)) {
      const rows = Array.from(this.#chunks.get(key)!, (row) => {
        if (row && !sameNumbers(shared, row.columns)) shared = row.columns;
        return row && { columns: shared, cells: row.cells };
      });
      chunks.push(...chunkOf(key * CHUNK, rows));
    }
    return new Grid({ chunks, rows: this.#rows, columns: this.#columns });
  }
}

const isBlank = (cell: Cell): boolean => {
  for (const key in cell) if (cell[key as keyof Cell] !== undefined) return false;
  return true;
};

const sameNumbers = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

function withStretch<T extends object>(list: Stretch<T>[], at: number, count: number, info: T): Stretch<T>[] {
  const last = list.at(-1);
  if (count <= 0) return list;
  if (last && last.at + last.count > at) return changed(list, at, count, () => info) as Stretch<T>[];
  append(list, { at, count, info });
  return list;
}

function merged<T extends object>(info: T | undefined, change: { readonly [K in keyof T]?: T[K] | null }): T | undefined {
  const result = { ...info, ...change } as T;
  for (const key in result) if (result[key] === null || result[key] === undefined) delete result[key];
  for (const _ in result) return result;
  return undefined;
}

// ---- rows ----

// Where a column is in a row's list, or would be.
function place(columns: readonly number[], column: number): number {
  let low = 0, high = columns.length;
  const guess = column - (columns[0] ?? 0); // right if there are no gaps before it
  if (columns[guess] === column) return guess;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (columns[middle]! < column) low = middle + 1;
    else high = middle;
  }
  return low;
}

function putInRow(row: { columns: number[]; cells: Cell[] }, column: number, cell: Cell | null): void {
  const at = place(row.columns, column), replace = row.columns[at] === column ? 1 : 0;
  if (cell && replace) row.cells[at] = cell;
  else if (cell) {
    row.columns.splice(at, 0, column);
    row.cells.splice(at, 0, cell);
  } else if (replace) {
    row.columns.splice(at, 1);
    row.cells.splice(at, 1);
  }
}

function editedRow(row: Row | undefined, changes: CellEdits): Row | undefined {
  if (row && changes.every(([, column, cell]) => cell && !isBlank(cell) && row.columns[place(row.columns, column)] === column)) {
    const cells = [...row.cells];
    for (const [, column, cell] of changes) cells[place(row.columns, column)] = cell!;
    return { columns: row.columns, cells };
  }
  const result = { columns: row ? [...row.columns] : [], cells: row ? [...row.cells] : [] };
  for (const [, column, cell] of changes) if (column < MAX_COLUMNS) putInRow(result, column, cell && isBlank(cell) ? null : cell);
  if (!result.columns.length) return undefined;
  return row && sameNumbers(row.columns, result.columns) ? { columns: row.columns, cells: result.cells } : result;
}

// ---- chunks ----

const CHUNK = 256;                         // rows, as they are made. Edits let one grow to twice that

const endOf = (chunk: Chunk): number => chunk.at + chunk.rows.length;

// The last chunk that begins at or before a row, or -1.
function chunkBefore(chunks: readonly Chunk[], row: number): number {
  let low = -1, high = chunks.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (chunks[middle]!.at <= row) low = middle;
    else high = middle - 1;
  }
  return low;
}

// A chunk of these rows, without the empty ones at its ends; none if all are empty.
function chunkOf(at: number, rows: readonly (Row | undefined)[]): Chunk[] {
  const first = rows.findIndex(Boolean);
  if (first < 0) return [];
  const last = rows.findLastIndex(Boolean);
  let left = MAX_COLUMNS, right = 0;
  for (const row of rows) {
    if (!row) continue;
    left = Math.min(left, row.columns[0]!);
    right = Math.max(right, row.columns.at(-1)!);
  }
  return [{ at: at + first, rows: first || last < rows.length - 1 ? rows.slice(first, last + 1) : rows, left, right }];
}

// The chunks from one row up to another, moved by so many rows.
function cutChunks(chunks: readonly Chunk[], from: number, to: number, by = 0): Chunk[] {
  const out: Chunk[] = [];
  for (let i = Math.max(0, chunkBefore(chunks, from)); i < chunks.length && chunks[i]!.at < to; i++) {
    const chunk = chunks[i]!, end = endOf(chunk);
    if (chunk.at >= from && end <= to) out.push(by ? { ...chunk, at: chunk.at + by } : chunk);
    else if (end > from) {
      const start = Math.max(chunk.at, from);
      out.push(...chunkOf(start + by, chunk.rows.slice(start - chunk.at, to - chunk.at)));
    }
  }
  return out;
}

// Two lists after each other, with the chunks where they meet made one if that is not too large.
function joinChunks(before: readonly Chunk[], after: readonly Chunk[]): readonly Chunk[] {
  const last = before.at(-1), first = after[0];
  if (!last || !first || endOf(first) - last.at > 2 * CHUNK) return [...before, ...after];
  const rows = [...last.rows, ...Array<undefined>(first.at - endOf(last)).fill(undefined), ...first.rows];
  return [...before.slice(0, -1), ...chunkOf(last.at, rows), ...after.slice(1)];
}

type CellEdits = readonly (readonly [row: number, column: number, cell: Cell | null])[];

const formulas = new WeakMap<Chunk['rows'], readonly number[]>();

// Where in a chunk the cells with formulas are: the row, and which of its cells, by turns.
function formulasIn(rows: Chunk['rows']): readonly number[] {
  let found = formulas.get(rows);
  if (found) return found;
  const places: number[] = [];
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r]?.cells;
    if (cells) for (let c = 0; c < cells.length; c++) if (cells[c]!.formula !== undefined || cells[c]!.array !== undefined || cells[c]!.table !== undefined) places.push(r, c);
  }
  formulas.set(rows, (found = places));
  return found;
}

function withCells(chunks: readonly Chunk[], cells: CellEdits): readonly Chunk[] {
  const lines = byRow(cells), out = [...chunks];
  for (let i = 0; i < lines.length; ) {
    // The chunk around the row, or one near enough to grow to it, or a new one.
    const line = lines[i]![0]![0];
    const near = (chunk: Chunk | undefined): boolean => chunk !== undefined && Math.max(endOf(chunk), line + 1) - Math.min(chunk.at, line) <= 2 * CHUNK;
    let index = chunkBefore(out, line);
    if (!near(out[index])) index++;
    const old = near(out[index]) ? out[index] : undefined;
    const at = Math.min(old?.at ?? line, line);
    const until = Math.min(at + 2 * CHUNK, out[old ? index + 1 : index]?.at ?? MAX_ROWS);
    const rows = old ? [...Array<undefined>(old.at - at).fill(undefined), ...old.rows] : [];
    for (; i < lines.length && lines[i]![0]![0] < until; i++) {
      const row = lines[i]![0]![0] - at;
      while (rows.length <= row) rows.push(undefined);
      rows[row] = editedRow(rows[row], lines[i]!);
    }
    out.splice(index, old ? 1 : 0, ...chunkOf(at, rows));
  }
  return out;
}

// The cells of each row together, from the first row on. They mostly come like that.
function byRow(cells: CellEdits): CellEdits[] {
  const lines: CellEdits[number][][] = [];
  let last = -1;
  for (const cell of cells) {
    const [row] = cell;
    if (row < last) return [...Map.groupBy(cells, ([at]) => at)].filter(([at]) => at < MAX_ROWS).sort(([a], [b]) => a - b).map(([, line]) => line);
    if (row >= MAX_ROWS) continue;
    if (row > last) lines.push([cell]);
    else lines.at(-1)!.push(cell);
    last = row;
  }
  return lines;
}

// Columns from `from` up to `to` move, and those between `at` and `from` go.
function withColumnsMoved(chunks: readonly Chunk[], at: number, from: number, to: number, by: number): readonly Chunk[] {
  const moved = new Map<readonly number[], { columns: readonly number[]; start: number; resume: number; end: number }>();
  const move = (row: Row): Row | undefined => {
    if (row.columns.at(-1)! < at) return row;
    let plan = moved.get(row.columns);
    if (!plan) {
      const start = place(row.columns, at), resume = place(row.columns, from), end = place(row.columns, to);
      plan = { columns: [...row.columns.slice(0, start), ...row.columns.slice(resume, end).map((column) => column + by)], start, resume, end };
      moved.set(row.columns, plan);
    }
    const { columns, start, resume, end } = plan;
    if (!columns.length) return undefined;
    return { columns, cells: columns.length === row.cells.length ? row.cells : [...row.cells.slice(0, start), ...row.cells.slice(resume, end)] };
  };
  return chunks.flatMap((chunk) => (chunk.right < at ? chunk : chunkOf(chunk.at, chunk.rows.map((row) => row && move(row)))));
}
