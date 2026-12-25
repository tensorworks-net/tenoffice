// Finds which of many ranges cover a cell or reach into an area: merged cells, conditional formats, validations, links. A
// sheet may have a hundred thousand of them, and an area on the screen has a few.
import type { CellRange } from '../grid.ts';

const BUCKET = 64;                         // rows
const MOST_BUCKETS = 16;                   // ranges higher than that are few, and looked at every time

export interface RangeEntry<T> {
  readonly range: CellRange;
  readonly value: T;
}

export class RangeIndex<T> {
  readonly #buckets = new Map<number, number[]>();
  readonly #tall: number[] = [];
  readonly #entries: readonly RangeEntry<T>[];
  #row = -1;
  #inRow: RangeEntry<T>[] = [];

  constructor(entries: readonly RangeEntry<T>[]) {
    this.#entries = entries;
    entries.forEach(({ range: { top, bottom } }, i) => {
      const first = Math.floor(top / BUCKET), last = Math.floor(bottom / BUCKET);
      if (last - first >= MOST_BUCKETS) return void this.#tall.push(i);
      for (let bucket = first; bucket <= last; bucket++) {
        const list = this.#buckets.get(bucket);
        if (list) list.push(i);
        else this.#buckets.set(bucket, [i]);
      }
    });
  }

  get size(): number {
    return this.#entries.length;
  }

  // Those that have a cell in common with an area, in the order they were given.
  in(area: CellRange): RangeEntry<T>[] {
    if (!this.#entries.length) return [];
    const found = new Set<number>(this.#tall.filter((i) => meets(this.#entries[i]!.range, area)));
    const first = Math.floor(area.top / BUCKET), last = Math.floor(area.bottom / BUCKET);
    const look = (list: readonly number[]): void => { for (const i of list) if (meets(this.#entries[i]!.range, area)) found.add(i); };
    if (last - first < this.#buckets.size) for (let bucket = first; bucket <= last; bucket++) look(this.#buckets.get(bucket) ?? []);
    else for (const [bucket, list] of this.#buckets) if (bucket >= first && bucket <= last) look(list);
    return [...found].sort((a, b) => a - b).map((i) => this.#entries[i]!);
  }

  // Cells are asked for one after the other along a row, and so those of the last row are kept.
  at(row: number, column: number): RangeEntry<T>[] {
    if (row !== this.#row) [this.#row, this.#inRow] = [row, this.in({ top: row, left: 0, bottom: row, right: Infinity })];
    return this.#inRow.length ? this.#inRow.filter(({ range }) => range.left <= column && range.right >= column) : this.#inRow;
  }
}

export const isWithin = ({ top, left, bottom, right }: CellRange, row: number, column: number): boolean =>
  row >= top && row <= bottom && column >= left && column <= right;
const meets = (a: CellRange, b: CellRange): boolean => a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left;
