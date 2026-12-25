// How far down empty cells with a look ask for pages in an OpenDocument sheet, by LibreOffice's rule: below the last cell of a
// column that has something in it, the first long stretch of cells that look alike is how the rest of the column is.
// Neither that nor what is below it is printed for its own sake.
const LONG = 84;                           // rows

interface Column { last: number; look?: string | undefined; from: number; to: number; ended: boolean }

export class EmptyCells {
  readonly #columns = new Map<number, Column>();

  // Cells come from the top to the bottom.
  content(row: number, column: number): void {
    this.#columns.set(column, { last: row, from: row + 1, to: row, ended: false });
  }
  empty(row: number, column: number, look: string): void {
    let known = this.#columns.get(column);
    if (!known) this.#columns.set(column, (known = { last: -1, from: 0, to: -1, ended: false }));
    if (known.look === look && known.to === row - 1) {
      known.to = row;
      return;
    }
    finish(known);
    if (row - known.to > LONG) known.ended = true;            // so many without any look
    Object.assign(known, { look, from: row, to: row });
  }

  // The last cell of each column that asks for a page.
  *ends(): Generator<readonly [row: number, column: number]> {
    for (const [column, known] of this.#columns) {
      finish(known);
      if (known.last >= 0) yield [known.last, column];
    }
  }
}

function finish(column: Column): void {
  if (column.look === undefined || column.ended) return;
  if (column.to - column.from + 1 >= LONG) column.ended = true;
  else column.last = column.to;
}
