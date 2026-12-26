// Rows or columns that came or went in a sheet, and what that does to the places in it. References grow and shrink with what is
// in them, as `shiftReferences` writes them.
import { type GridEdit, MAX_COLUMNS, MAX_ROWS, type Places, placesOf } from '../grid.ts';
import type { Area } from './values.ts';

type LinesEdit = Extract<GridEdit, { insert: unknown } | { delete: unknown }>;

export class Lines {
  readonly sheet: number;
  readonly isRows: boolean;
  readonly comes: boolean;                 // or else they go
  readonly total: number;                  // how many
  // From each of these lines on, others go elsewhere than those before. Those that go have a stretch of their own.
  readonly turns: readonly number[];
  readonly #places: Places;                // in order, by where things were before
  readonly #sums = [0];                    // how many lines the first so many places have
  readonly #limit: number;

  constructor(sheet: number, edit: LinesEdit) {
    this.sheet = sheet;
    this.comes = 'insert' in edit;
    this.isRows = ('insert' in edit ? edit.insert : edit.delete) === 'rows';
    this.#places = placesOf(edit).filter(([, count]) => count > 0);
    for (const [, count] of this.#places) this.#sums.push(this.#sums.at(-1)! + count);
    this.total = this.#sums.at(-1)!;
    this.#limit = this.isRows ? MAX_ROWS : MAX_COLUMNS;
    this.turns = this.#places.flatMap(([at, count]) => (this.comes ? [at] : [at, at + count]));
    if (this.comes) this.turns = [...this.turns, this.#limit - this.total]; // what is behind that is pushed off the sheet
  }

  // How many of the places begin at a line or before it.
  #until(line: number): number {
    let low = 0, high = this.#places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#places[middle]![0] <= line) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // Where a line is afterwards. For one that goes: where the next one is that stays.
  landing(line: number): number {
    const passed = this.#until(line);
    if (this.comes || !passed) return line + this.#sums[passed]!;
    const [at, count] = this.#places[passed - 1]!;
    return Math.max(line - count, at) - this.#sums[passed - 1]!;
  }
  goes(line: number): boolean {
    if (this.comes) return line + this.#sums[this.#until(line)]! >= this.#limit;
    const [at, count] = this.#places[this.#until(line) - 1] ?? [0, 0];
    return line < at + count;
  }

  #ends(area: Area): readonly [first: number, last: number] {
    return this.isRows ? [area.top, area.bottom] : [area.left, area.right];
  }

  // Undefined if nothing is left of it.
  area(area: Area): Area | undefined {
    if (area.sheet !== this.sheet) return area;
    const [first, last] = this.#ends(area);
    if (first === 0 && last === this.#limit - 1) return area;
    const from = this.landing(first), to = this.comes ? Math.min(this.landing(last), this.#limit - 1) : this.landing(last + 1) - 1;
    if (from === first && to === last) return area;
    if (from > to) return undefined;
    return this.isRows ? { ...area, top: from, bottom: to } : { ...area, left: from, right: to };
  }

  // Whether something came between its cells, or some of them went.
  parts(area: Area): boolean {
    if (area.sheet !== this.sheet) return false;
    const [first, last] = this.#ends(area), index = this.#until(last), [at, count] = this.#places[index - 1] ?? [-1, 0];
    if (this.comes) return at > first || (index > 0 && last === this.#limit - 1); // what is at the end is pushed off
    return at + count > first;
  }

  // Whether something comes right before or behind these lines, or they end where the sheet does.
  touches(first: number, last: number): boolean {
    return last === this.#limit - 1 || (this.comes && this.#places.some(([at]) => at === first || at === last + 1));
  }

  // The lines there are now that were not before.
  *news(): Generator<readonly [first: number, last: number]> {
    if (this.comes) for (const [i, [at, count]] of this.#places.entries()) yield [at + this.#sums[i]!, at + this.#sums[i]! + count - 1];
  }

  // Stretches of lines that stay together, and how far each goes.
  *stretches(): Generator<readonly [first: number, end: number, by: number]> {
    let first = 0;
    for (const [i, [at, count]] of this.#places.entries()) {
      if (at > first) yield [first, at, this.comes ? this.#sums[i]! : -this.#sums[i]!];
      first = this.comes ? at : at + count;
    }
    yield [first, this.#limit, this.comes ? this.total : -this.total];
  }
}
