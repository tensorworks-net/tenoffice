// The cells of a grid, in chunks of some hundred rows. A chunk has them by column, and a column has lists: of values, of
// formulas if it has any, and of formats if not all are the same. So a number in a large table takes the eight bytes that it
// is, and a `Cell` is made of these when somebody asks for it. A cell with more to it is kept as the object that it is.
//
// Nothing changes once it is in a grid. An edit copies the columns that it changes and the lists of their chunk; rows that
// come or go split a chunk and renumber the ones after it.
import type { Cell, CellFormat, CellValue } from './model.ts';

export const CHUNK = 256;                  // rows, as they are made. Edits let one grow to twice that

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Format = CellFormat | undefined;
// What a cell is kept as: its value, null if it has none, or the cell itself. Undefined is no cell.
type Kept = string | number | boolean | null | Cell | undefined;

export interface Chunk {
  readonly at: number;                     // the first row; it has cells, and so has the last
  readonly height: number;
  readonly columns: readonly number[];     // ascending; each has cells
  readonly cells: readonly Column[];
}

// A column as plain data, for a worker.
export interface ColumnLists {
  readonly count: number;
  readonly values: readonly Kept[];
  readonly formulas?: readonly (string | undefined)[] | undefined;
  readonly format?: Format;
  readonly formats?: readonly Format[] | undefined;
}

// What becomes of formulas when rows or columns come or go: of the text of one, and of a cell that is kept as an object.
export interface Following {
  readonly formula: (text: string) => string;
  readonly cell: (cell: Cell) => Cell;
}
const NOTHING: readonly Following[] = [];

// Some rows of a column. Its lists may end before the rows do.
//
// When a row comes in above a million formulas, each has to be written anew, but a window shows fifty: so the columns only note
// what is to be done, and do it for all their formulas when somebody asks for one.
export class Column {
  count = 0;                               // of cells
  #values: Kept[] = [];
  #formulas: (string | undefined)[] | undefined; // '' for a cell that has none, but an array or a table that fills it
  #behind = NOTHING;                       // what is still to be done to them
  #origin: Column | undefined;             // what this was before the last of that
  #leads: boolean | undefined;             // see `leadsElsewhere`
  #format: Format;                         // of every cell that is not kept as such, unless there is a list
  #formats: Format[] | undefined;
  #filling: readonly number[] | undefined;

  static of({ count, values, formulas, format, formats }: ColumnLists): Column {
    const column = new Column();
    column.count = count;
    column.#values = values as Kept[];
    column.#formulas = formulas as (string | undefined)[] | undefined;
    column.#format = format;
    column.#formats = formats as Format[] | undefined;
    return column;
  }

  get lists(): ColumnLists {
    return { count: this.count, values: this.#values, formulas: this.#written(), format: this.#format, formats: this.#formats };
  }

  has(row: number): boolean {
    return this.#values[row] !== undefined;
  }

  // How far down its list goes: what is empty above a cell takes room as well.
  get height(): number { return this.#values.length; }

  get hasFormulas(): boolean {
    return this.#formulas !== undefined;
  }

  hasFormula(row: number): boolean {
    return this.#formulas?.[row] !== undefined;
  }

  // Whether a formula may be about another sheet, or is a table's, that has more than its text.
  get leadsElsewhere(): boolean {
    return (this.#leads ??= this.#formulas?.some((formula, row) => {
      const kept = this.#values[row];
      return formula !== undefined && (formula.includes('!') || (typeof kept === 'object' && kept?.table !== undefined));
    }) ?? false);
  }

  // The formulas as they read now.
  #written(): readonly (string | undefined)[] | undefined {
    if (this.#behind.length) {
      this.#formulas = this.#formulas!.map((formula) => formula && this.#behind.reduce((text, { formula: change }) => change(text), formula));
      this.#behind = NOTHING;
    }
    return this.#formulas;
  }

  followed(change: Following): Column {
    if (!this.#formulas) return this;
    const next = new Column();
    next.count = this.count;
    next.#values = this.#values;
    next.#format = this.#format;
    next.#formats = this.#formats;
    next.#formulas = this.#formulas;
    next.#behind = [...this.#behind, change];
    next.#origin = this;
    next.#leads = this.#leads;
    for (const [row, formula] of this.#formulas.entries()) {
      const kept = formula === undefined ? undefined : this.#values[row];
      if (typeof kept !== 'object' || !kept) continue;
      if (next.#values === this.#values) next.#values = this.#values.slice();
      next.#values[row] = change.cell(kept);
    }
    return next;
  }
  // Whether that is all that has happened since.
  isFrom(before: Column): boolean {
    return this === before || this.#origin === before;
  }

  // The rows whose formulas say what they fill (`array`, `table`). Remembered, for a column is in many versions of a grid.
  get filling(): readonly number[] {
    return (this.#filling ??= !this.#formulas ? [] : this.#values.flatMap((kept, row) =>
      (typeof kept === 'object' && kept && (kept.array !== undefined || kept.table) ? [row] : [])));
  }

  get length(): number {
    return this.#values.length;
  }

  cell(row: number): Cell | undefined {
    const kept = this.#values[row];
    if (kept === undefined || (typeof kept === 'object' && kept)) return kept;
    const cell: Mutable<Cell> = {}, formula = this.#written()?.[row], format = this.#formats ? this.#formats[row] : this.#format;
    if (kept !== null) cell.value = kept;
    if (formula !== undefined) cell.formula = formula;
    if (format) cell.format = format;
    return cell;
  }

  // What the cell in a row would say, for those who go through so many that they do without the objects.
  value(row: number): CellValue | undefined {
    const kept = this.#values[row];
    return typeof kept === 'object' ? kept?.value : kept;
  }
  format(row: number): Format {
    const kept = this.#values[row];
    return typeof kept === 'object' && kept ? kept.format : this.#formats ? this.#formats[row] : this.#format;
  }
  formula(row: number): string | undefined {
    const kept = this.#values[row];
    return typeof kept === 'object' && kept ? kept.formula : this.#written()?.[row];
  }

  // Only of a column that is in no grid yet.
  put(row: number, cell: Cell | null): void {
    this.#written();
    this.#filling = this.#origin = this.#leads = undefined;
    if (this.has(row)) this.count--;
    if (!cell) {
      if (row < this.#values.length) this.#values[row] = undefined;
      if (this.#formulas) this.#formulas[row] = undefined;
      return;
    }
    const { formula, format } = cell, kept = keptAs(cell), isPlain = kept !== cell;
    this.#values[row] = kept;
    const filled = formula ?? (cell.array !== undefined || cell.table ? '' : undefined);
    if (filled !== undefined || this.#formulas) (this.#formulas ??= [])[row] = filled;
    if (!this.count++) {
      this.#format = isPlain ? format : undefined;
      this.#formats = undefined;
    } else if (isPlain && (this.#formats || format !== this.#format)) (this.#formats ??= Array<Format>(this.#values.length).fill(this.#format))[row] = format;
  }

  // Some of its rows, for a grid or to be changed.
  slice(from = 0, to = Infinity): Column {
    const part = new Column();
    part.#values = this.#values.slice(from, to);
    const formulas = this.#formulas?.slice(from, to);
    if (formulas?.some((formula) => formula !== undefined)) [part.#formulas, part.#behind] = [formulas, this.#behind];
    part.#format = this.#format;
    part.#formats = this.#formats?.slice(from, to);
    part.count = this.count;
    if (from > 0 || to < this.#values.length) part.count = part.#values.reduce<number>((count, kept) => (kept === undefined ? count : count + 1), 0);
    return part;
  }

  // The same so many rows further down, with those of another before it.
  below(rows: number, before?: Column): Column {
    const both = new Column(), top = before ?? new Column();
    const list = <T>(first: readonly T[] | undefined, second: readonly T[] | undefined): T[] => {
      const all = first?.slice(0, rows) ?? [];
      all.length = rows;
      return all.concat(second ?? []);
    };
    both.#values = list(top.#values, this.#values);
    if (top.#formulas ?? this.#formulas) both.#formulas = list(top.#written(), this.#written());
    both.#format = this.#format;
    if ((top.#formats ?? this.#formats) || (top.count && top.#format !== this.#format)) {
      const all = (column: Column): Format[] => column.#formats ?? Array<Format>(column.#values.length).fill(column.#format);
      both.#formats = list(all(top), all(this));
    }
    both.count = top.count + this.count;
    return both;
  }
}

function keptAs(cell: Cell): Kept {
  const { value = null } = cell;
  if (typeof value === 'object' && value) return cell;
  for (const key in cell) if (key !== 'value' && key !== 'format' && key !== 'formula' && cell[key as keyof Cell] !== undefined) return cell;
  return value;
}

export const endOf = (chunk: Chunk): number => chunk.at + chunk.height;

// The last chunk that begins at or before a row, or -1.
export function chunkBefore(chunks: readonly Chunk[], row: number): number {
  let low = -1, high = chunks.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (chunks[middle]!.at <= row) low = middle;
    else high = middle - 1;
  }
  return low;
}

// Where a column is in a list of them, or would be.
export function place(columns: readonly number[], column: number): number {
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

// The column with that number, or a new one put where it belongs.
export function columnFor(columns: number[], cells: Column[], column: number): number {
  const at = place(columns, column);
  if (columns[at] !== column) {
    columns.splice(at, 0, column);
    cells.splice(at, 0, new Column());
  }
  return at;
}

// Where cells are scattered lists are mostly gaps. Then a chunk is halved until not so much of it is.
const SMALL = 1024, SCATTERED = 4;         // how much room a chunk may take in any case, and for each of its cells

// A chunk of these columns without the rows and columns that are empty at its ends or in it; none if all are.
export function chunksOf(at: number, columns: readonly number[], cells: readonly Column[]): Chunk[] {
  if (cells.some((column) => !column.count)) {
    columns = columns.filter((_, i) => cells[i]!.count);
    cells = cells.filter((column) => column.count);
  }
  if (!cells.length) return [];
  let first = 0, end = 0, count = 0, room = 0;
  while (!cells.some((column) => column.has(first))) first++;
  for (const column of cells) {
    end = Math.max(end, column.length);
    count += column.count;
    room += column.length;
  }
  while (!cells.some((column) => column.has(end - 1))) end--;
  const height = end - first;
  if (height > 1 && room > SMALL && room > SCATTERED * count) {
    const middle = first + (height >> 1);
    return [...chunksOf(at + first, columns, sliced(cells, first, middle)), ...chunksOf(at + middle, columns, sliced(cells, middle, end))];
  }
  return [{ at: at + first, height, columns, cells: first ? sliced(cells, first, end) : cells }];
}

const sliced = (cells: readonly Column[], from: number, to: number): Column[] => cells.map((column) => column.slice(from, to));

// The chunks from one row up to another, moved by so many rows.
export function cutChunks(chunks: readonly Chunk[], from: number, to: number, by = 0): Chunk[] {
  const out: Chunk[] = [];
  for (let i = Math.max(0, chunkBefore(chunks, from)); i < chunks.length && chunks[i]!.at < to; i++) {
    const chunk = chunks[i]!, end = endOf(chunk);
    if (chunk.at >= from && end <= to) out.push(by ? { ...chunk, at: chunk.at + by } : chunk);
    else if (end > from) {
      const start = Math.max(chunk.at, from);
      out.push(...chunksOf(start + by, chunk.columns, sliced(chunk.cells, start - chunk.at, to - chunk.at)));
    }
  }
  return out;
}

const hasFormulas = (chunk: Chunk): boolean => chunk.cells.some((column) => column.hasFormulas);

// What has become of the formulas.
export const followedChunks = (chunks: readonly Chunk[], change: Following): readonly Chunk[] =>
  chunks.map((chunk) => (hasFormulas(chunk) ? { ...chunk, cells: chunk.cells.map((column) => column.followed(change)) } : chunk));

// And back to what they were `before`. Where nothing else has happened since the chunks are the same, else the cells are put back.
export function chunksBefore(chunks: readonly Chunk[], before: readonly Chunk[], rows: number): readonly Chunk[] {
  const old = new Map(before.map((chunk) => [chunk.at, chunk]));
  const back = chunks.map((chunk) => {
    const was = old.get(chunk.at);
    if (!was || was.height !== chunk.height || was.cells.length !== chunk.cells.length || !chunk.cells.every((column, i) => column.isFrom(was.cells[i]!))) return chunk;
    old.delete(chunk.at);
    return was;
  });
  const others = [...old.values()].flatMap(({ at, height, columns, cells }) => Array.from({ length: height }, (_, row) => row)
    .flatMap((row) => cells.flatMap((column, i) => (column.hasFormula(row) ? [[at + row, columns[i]!, column.cell(row)!] as const] : []))));
  return others.length ? withCells(back, others, rows) : back;
}

// Two lists after each other, with the chunks where they meet made one if that is not too large.
export function joinChunks(before: readonly Chunk[], after: readonly Chunk[]): readonly Chunk[] {
  const last = before.at(-1), first = after[0];
  if (!last || !first || endOf(first) - last.at > 2 * CHUNK) return [...before, ...after];
  const columns = [...last.columns], cells = [...last.cells], down = first.at - last.at;
  first.columns.forEach((column, i) => {
    const at = columnFor(columns, cells, column);
    cells[at] = first.cells[i]!.below(down, cells[at]);
  });
  return [...before.slice(0, -1), ...chunksOf(last.at, columns, cells), ...after.slice(1)];
}

// Cells to replace or, with null, to empty, from the first row to the last.
export type CellEdits = readonly (readonly [row: number, column: number, cell: Cell | null])[];

export function withCells(chunks: readonly Chunk[], edits: CellEdits, rows: number): readonly Chunk[] {
  const out = [...chunks];
  for (let i = 0; i < edits.length; ) {
    // The chunk around the row, or one near enough to grow to it, or a new one.
    const line = edits[i]![0];
    const near = (chunk: Chunk | undefined): boolean => chunk !== undefined && Math.max(endOf(chunk), line + 1) - Math.min(chunk.at, line) <= 2 * CHUNK;
    let index = chunkBefore(out, line);
    if (!near(out[index])) index++;
    const old = near(out[index]) ? out[index] : undefined;
    const at = Math.min(old?.at ?? line, line), down = old ? old.at - at : 0;
    const until = Math.min(at + 2 * CHUNK, out[old ? index + 1 : index]?.at ?? rows);
    const columns = old ? [...old.columns] : [], cells = old ? (down ? old.cells.map((column) => column.below(down)) : [...old.cells]) : [];
    const own = new Set<Column>(down ? cells : []); // those that may be changed
    for (; i < edits.length && edits[i]![0] < until; i++) {
      const [row, column, cell] = edits[i]!, isGone = !cell || isBlank(cell);
      if (isGone && columns[place(columns, column)] !== column) continue;
      const c = columnFor(columns, cells, column);
      let changed = cells[c]!;
      if (!own.has(changed)) own.add((changed = cells[c] = changed.slice()));
      changed.put(row - at, isGone ? null : cell);
    }
    out.splice(index, old ? 1 : 0, ...chunksOf(at, columns, cells));
  }
  return out;
}

export function isBlank(cell: Cell): boolean {
  for (const key in cell) if (cell[key as keyof Cell] !== undefined) return false;
  return true;
}

// Columns from `from` up to `to` move, and those between `at` and `from` go.
export function withColumnsMoved(chunks: readonly Chunk[], at: number, from: number, to: number, by: number): readonly Chunk[] {
  return chunks.flatMap((chunk) => {
    if (chunk.columns.at(-1)! < at) return chunk;
    const start = place(chunk.columns, at), resume = place(chunk.columns, from), end = place(chunk.columns, to);
    const columns = [...chunk.columns.slice(0, start), ...chunk.columns.slice(resume, end).map((column) => column + by)];
    if (start === resume && end === chunk.columns.length) return { ...chunk, columns };
    return chunksOf(chunk.at, columns, [...chunk.cells.slice(0, start), ...chunk.cells.slice(resume, end)]);
  });
}
