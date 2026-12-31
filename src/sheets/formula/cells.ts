// What belongs to the cells of a sheet while calculating: their values (what the document has, and in their place the
// results of formulas), the formulas that fill them, and those that use them.
import type { Lines } from './lines.ts';
import { REF, type Value } from './values.ts';

const SHIFT = 6, SIZE = 1 << SHIFT, MASK = SIZE - 1;
const PAGE_SHIFT = SHIFT + 7, PAGE_MASK = (1 << PAGE_SHIFT) - 1;
type Block<T> = (T | undefined)[];
type Page<T> = (Block<T> | undefined)[];
type Column<T> = (Page<T> | undefined)[];

// A page has room for 128 blocks. A value in the last row of each column needs two short lists per column
// instead of a list of all 16,384 blocks above it.
function at<T>(column: Column<T>, row: number, block?: Block<T>): Block<T> {
  const page = column[row >> PAGE_SHIFT] ??= [];
  return page[(row & PAGE_MASK) >> SHIFT] ??= block ?? new Array<T | undefined>(SIZE);
}

// Something for each cell, or for some. Columns are lists of blocks, so that going through a range is walking arrays, a
// million numbers take no more than eight megabytes, and empty stretches nothing.
export class Blocks<T> {
  readonly #columns: Column<T>[] = [];

  get(row: number, column: number): T | undefined {
    return this.#columns[column]?.[row >> PAGE_SHIFT]?.[(row & PAGE_MASK) >> SHIFT]?.[row & MASK];
  }

  set(row: number, column: number, value: T | undefined): void {
    while (this.#columns.length <= column) this.#columns.push([]);
    at(this.#columns[column]!, row)[row & MASK] = value;
  }

  // What there is in a range, column by column, until `visit` says to stop.
  each(top: number, left: number, bottom: number, right: number, visit: (value: T, row: number, column: number) => boolean | void): void {
    const lastColumn = Math.min(right, this.#columns.length - 1);
    for (let column = left; column <= lastColumn; column++) {
      const pages = this.#columns[column]!, last = Math.min(bottom >> PAGE_SHIFT, pages.length - 1);
      for (let p = top >> PAGE_SHIFT; p <= last; p++) {
        const page = pages[p];
        if (!page) continue;
        const start = p << PAGE_SHIFT, lastBlock = Math.min((bottom - start) >> SHIFT, page.length - 1);
        for (let index = Math.max(0, (top - start) >> SHIFT); index <= lastBlock; index++) {
          const block = page[index];
          if (!block) continue;
          const base = start + (index << SHIFT), end = Math.min(MASK, bottom - base);
          for (let i = Math.max(0, top - base); i <= end; i++) {
            const value = block[i];
            if (value !== undefined && visit(value, base + i, column) === true) return;
          }
        }
      }
    }
  }

  // A backwards lookup must stop at its match before reading earlier cells,
  // including any formula still waiting to be calculated.
  backColumn(column: number, top: number, bottom: number, visit: (row: number) => boolean): void {
    const pages = this.#columns[column];
    if (!pages) return;
    for (let p = Math.min(bottom >> PAGE_SHIFT, pages.length - 1); p >= top >> PAGE_SHIFT; p--) {
      const page = pages[p];
      if (!page) continue;
      const start = p << PAGE_SHIFT, first = Math.max(0, (top - start) >> SHIFT);
      for (let index = Math.min((bottom - start) >> SHIFT, page.length - 1); index >= first; index--) {
        const block = page[index];
        if (!block) continue;
        const base = start + (index << SHIFT), from = Math.max(0, top - base);
        for (let i = Math.min(MASK, bottom - base); i >= from; i--)
          if (block[i] !== undefined && visit(base + i)) return;
      }
    }
  }

  // Rows or columns came or went: what is in the others goes along.
  move(lines: Lines): void {
    const stretches = [...lines.stretches()], old = this.#columns.splice(0);
    if (lines.isRows) this.#columns.push(...old.map((blocks) => movedRows(blocks, stretches)));
    else for (const [first, end, by] of stretches) {
      for (let column = first; column < Math.min(end, old.length); column++) {
        while (this.#columns.length < column + by) this.#columns.push([]);
        this.#columns.push(old[column]!);
      }
    }
  }

  // All there is, row by row.
  *[Symbol.iterator](): Generator<T> {
    const height = this.#columns.reduce((most, column) => Math.max(most, column.length), 0);
    for (let p = 0; p < height; p++) {
      const pages: Page<T>[] = [];
      for (const column of this.#columns) if (column[p]) pages.push(column[p]!);
      const length = pages.reduce((most, page) => Math.max(most, page.length), 0);
      for (let index = 0; index < length; index++) {
        const across: Block<T>[] = [];
        for (const page of pages) if (page[index]) across.push(page[index]!);
        if (across.length) for (let i = 0; i < SIZE; i++) for (const block of across) if (block[i] !== undefined) yield block[i]!;
      }
    }
  }
}

function movedRows<T>(column: Column<T>, stretches: readonly (readonly [first: number, end: number, by: number])[]): Column<T> {
  const moved: Column<T> = [], height = column.length << PAGE_SHIFT;
  for (const [first, end, by] of stretches) {
    for (let row = first, last = Math.min(end, height); row < last;) {
      const page = column[row >> PAGE_SHIFT];
      if (!page) {
        row = (row | PAGE_MASK) + 1;
        continue;
      }
      const block = page[(row & PAGE_MASK) >> SHIFT], until = Math.min(last, (row | MASK) + 1);
      if (block && !(by & MASK) && until - row === SIZE) at(moved, row + by, block);
      else if (block) while (row < until) {
        const target = at(moved, row + by), stop = Math.min(until, ((row + by) | MASK) + 1 - by);
        for (; row < stop; row++) {
          const value = block[row & MASK];
          if (value !== undefined) target[(row + by) & MASK] = value;
        }
      }
      row = until;
    }
  }
  return moved;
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

  override move(lines: Lines): void {
    super.move(lines);
    if (lines.isRows) this.rows = lines.landing(this.rows);
    else this.columns = lines.landing(this.columns);
    const version = Math.max(0, ...this.#versions) + 1;
    this.#versions.splice(0, Infinity, ...new Array<number>(this.columns).fill(version));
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
