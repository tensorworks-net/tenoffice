// How far empty cells with a look ask for pages where empty pages are left out, by LibreOffice's rule: below the last cell of a
// column that has something in it, the first long stretch of cells that look alike is how the rest of the column is.
// Neither that nor what is below it is printed for its own sake. The same goes for many columns alike beside the last with something.
import { MAX_ROWS } from '../../grid.ts';

const LONG = 84;                           // rows
const WIDE = 30;                           // columns
const ENOUGH = 10_000;                     // characters, to tell two columns from each other

interface Column { last: number; look?: string | undefined; from: number; to: number; ended: boolean; isFull?: boolean; looks: string }

export class EmptyCells {
  readonly #columns = new Map<number, Column>();
  readonly #lookOf: (column: number) => string | undefined;

  // The look that a column has where it has no cells.
  constructor(lookOf: (column: number) => string | undefined = () => undefined) {
    this.#lookOf = lookOf;
  }

  // Cells come from the top to the bottom.
  content(row: number, column: number): void {
    this.#columns.set(column, { last: row, from: row + 1, to: row, ended: false, isFull: true, looks: '' });
  }
  empty(row: number, column: number, look: string | undefined): void {
    let known = this.#columns.get(column);
    if (!known) this.#columns.set(column, (known = { last: -1, from: 0, to: -1, ended: false, looks: '' }));
    if (row > known.to + 1) goOn(known, row - 1, this.#lookOf(column));
    goOn(known, row, look);
  }

  // The last cell of each column that asks for a page.
  *ends(): Generator<readonly [row: number, column: number]> {
    let full = -1;
    for (const [column, known] of this.#columns) {
      goOn(known, MAX_ROWS - 1, this.#lookOf(column));
      finish(known);
      if (known.isFull) full = Math.max(full, column);
    }
    const end = this.#endBeside(full);
    for (const [column, { last }] of this.#columns) if (last >= 0 && column < end) yield [last, column];
  }

  // The first of so many columns alike.
  #endBeside(full: number): number {
    const beside = [...this.#columns.keys()].filter((column) => column > full).sort((a, b) => a - b);
    let from = full + 1, before = full, looks: string | undefined;
    for (const column of beside) {
      if (column - before > WIDE) return before + 1;           // so many without any look
      const own = this.#columns.get(column)!.looks;
      if (own !== looks || column !== before + 1) [from, looks] = [column, own];
      else if (column - from + 1 >= WIDE) return from;
      before = column;
    }
    return Infinity;
  }
}

// Cells as far as a row look so.
function goOn(column: Column, to: number, look: string | undefined): void {
  if (column.look !== look) {
    finish(column);
    Object.assign(column, { look, from: column.to + 1 });
  }
  column.to = to;
}

function finish(column: Column): void {
  if (column.look !== undefined && column.looks.length < ENOUGH) column.looks += `${column.look}${column.from}-${column.to};`;
  if (column.ended) return;
  if (column.to - column.from + 1 >= LONG) column.ended = true;
  else if (column.look !== undefined) column.last = column.to;
}
