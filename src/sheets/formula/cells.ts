// The values of a sheet's cells while calculating: what the document has, and in their place the results of formulas.
// Columns are lists of blocks, so that reading a range is walking arrays, and empty stretches cost nothing.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Value } from './values.ts';

const SHIFT = 8, SIZE = 1 << SHIFT, MASK = SIZE - 1;

// Stands in the cells of a formula that is still to be calculated.
export const PENDING = Symbol('pending');
export type Stored = Value | typeof PENDING | undefined;

type Block = Stored[];

export class SheetValues {
  rows = 0;                                // beyond these nothing is stored
  columns = 0;
  readonly #columns: (Block | undefined)[][] = [];
  readonly #versions: number[] = [];

  get(row: number, column: number): Stored {
    return this.#columns[column]?.[row >> SHIFT]?.[row & MASK];
  }

  set(row: number, column: number, value: Stored): void {
    while (this.#columns.length <= column) {
      this.#columns.push([]);
      this.#versions.push(0);
    }
    const blocks = this.#columns[column]!;
    const index = row >> SHIFT;
    while (blocks.length <= index) blocks.push(undefined);
    const block = (blocks[index] ??= new Array<Stored>(SIZE).fill(undefined));
    block[row & MASK] = value;
    this.#versions[column]!++;
    if (row >= this.rows) this.rows = row + 1;
    if (column >= this.columns) this.columns = column + 1;
  }

  // Changes with every value stored in these columns.
  version(left: number, right: number): number {
    let sum = 0;
    for (let column = left; column <= right && column < this.#versions.length; column++) sum += this.#versions[column]!;
    return sum;
  }

  // What is stored in a range, column by column, until `visit` says to stop.
  each(top: number, left: number, bottom: number, right: number, visit: (value: Value | typeof PENDING, row: number, column: number) => boolean | void): void {
    const lastColumn = Math.min(right, this.#columns.length - 1);
    for (let column = left; column <= lastColumn; column++) {
      const blocks = this.#columns[column]!;
      const lastBlock = Math.min(bottom >> SHIFT, blocks.length - 1);
      for (let index = top >> SHIFT; index <= lastBlock; index++) {
        const block = blocks[index];
        if (!block) continue;
        const base = index << SHIFT;
        const end = Math.min(MASK, bottom - base);
        for (let i = Math.max(0, top - base); i <= end; i++) {
          const value = block[i];
          if (value !== undefined && visit(value, base + i, column) === true) return;
        }
      }
    }
  }
}

// A cell's position in its sheet as one number, in the order of reading.
export const cellKey = (row: number, column: number): number => row * MAX_COLUMNS + column;
export const keyRow = (key: number): number => Math.floor(key / MAX_COLUMNS);
export const keyColumn = (key: number): number => key % MAX_COLUMNS;
export const inSheet = (row: number, column: number): boolean => row >= 0 && column >= 0 && row < MAX_ROWS && column < MAX_COLUMNS;
