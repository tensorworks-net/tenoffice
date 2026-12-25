// Ranges that are found cell by cell (which cells have a validation, or a style with conditions) put together as large ones.
import type { CellRange } from '../grid.ts';

export class RangeCollector {
  readonly #open = new Map<string, { top: number; bottom: number; readonly left: number; readonly right: number }>(); // by their columns: those that go down to the last row
  readonly #done: CellRange[] = [];
  #row = -1;
  #run: { left: number; right: number; count: number } | undefined;

  // From left to right, then down.
  add(row: number, column: number, rows: number, columns: number): void {
    if (this.#run && (row !== this.#row || this.#run.right !== column - 1 || this.#run.count !== rows)) this.#close();
    this.#row = row;
    if (this.#run) this.#run.right = column + columns - 1;
    else this.#run = { left: column, right: column + columns - 1, count: rows };
  }

  #close(): void {
    const { left, right, count } = this.#run!, key = `${left}:${right}`, above = this.#open.get(key), top = this.#row;
    this.#run = undefined;
    if (above?.bottom === top - 1) above.bottom = top + count - 1;
    else {
      if (above) this.#done.push(above);
      this.#open.set(key, { top, bottom: top + count - 1, left, right });
    }
  }

  ranges(): readonly CellRange[] {
    if (this.#run) this.#close();
    return [...this.#done, ...this.#open.values()].sort((a, b) => a.top - b.top || a.left - b.left);
  }
}
