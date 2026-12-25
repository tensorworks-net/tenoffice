// What belongs to the cells of a sheet while calculating: their values (what the document has, and in their place the
// results of formulas), the formulas that fill them, and those that use them.
import { REF, type Value } from './values.ts';

const SHIFT = 6, SIZE = 1 << SHIFT, MASK = SIZE - 1;

// Something for each cell, or for some. Columns are lists of blocks, so that going through a range is walking arrays, a
// million numbers take no more than eight megabytes, and empty stretches nothing.
export class Blocks<T> {
  readonly #columns: ((T | undefined)[] | undefined)[][] = [];

  get(row: number, column: number): T | undefined {
    return this.#columns[column]?.[row >> SHIFT]?.[row & MASK];
  }

  set(row: number, column: number, value: T | undefined): void {
    while (this.#columns.length <= column) this.#columns.push([]);
    const blocks = this.#columns[column]!, index = row >> SHIFT;
    while (blocks.length <= index) blocks.push(undefined);
    (blocks[index] ??= new Array<T | undefined>(SIZE))[row & MASK] = value;
  }

  // What there is in a range, column by column, until `visit` says to stop.
  each(top: number, left: number, bottom: number, right: number, visit: (value: T, row: number, column: number) => boolean | void): void {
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

  // All there is, row by row.
  *[Symbol.iterator](): Generator<T> {
    const height = this.#columns.reduce((most, blocks) => Math.max(most, blocks.length), 0);
    for (let index = 0; index < height; index++) {
      const across = this.#columns.flatMap((blocks) => blocks[index] ? [blocks[index]!] : []);
      if (across.length) for (let i = 0; i < SIZE; i++) for (const block of across) if (block[i] !== undefined) yield block[i]!;
    }
  }
}

// Stands in the cells of a formula that is still to be calculated.
export const PENDING = Symbol('pending');
export type Stored = Value | typeof PENDING | undefined;

export class SheetValues extends Blocks<Value | typeof PENDING> {
  rows = 0;                                // beyond these nothing is stored
  columns = 0;
  readonly #versions: number[] = [];

  override set(row: number, column: number, value: Stored): void {
    super.set(row, column, value);
    while (this.#versions.length <= column) this.#versions.push(0);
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
}

// Those of a sheet in another workbook that was not found any more: what is not here is #REF!.
export class LostValues extends SheetValues {
  override get(row: number, column: number): Stored {
    return super.get(row, column) ?? REF;
  }
  override each(top: number, left: number, bottom: number, right: number, visit: (value: Value | typeof PENDING, row: number, column: number) => boolean | void): void {
    let count = 0;
    super.each(top, left, bottom, right, () => void count++);
    if (count < (bottom - top + 1) * (right - left + 1) && visit(REF, top, left) === true) return;
    super.each(top, left, bottom, right, visit);
  }
}
