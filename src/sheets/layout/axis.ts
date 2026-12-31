// Where the rows or the columns of a sheet are: from an index to its place and back, by halving. A sheet has a million
// rows and says something about a few stretches of them, so it is the stretches that are kept and added up. Sizes that
// become known only when a row is looked at, for its height follows its text, are put on top, in blocks.
const BLOCK = 256;

export interface Line {
  readonly index: number;
  readonly start: number;
  readonly size: number;
}

// Stretches of lines of one size, neighbors of different ones.
interface Sizes {
  readonly from: Float64Array;             // the first index of each, and the number of lines at the end
  readonly size: Float64Array;
  readonly start: Float64Array;            // where each begins, and at the end the length of all
}

export class Axis {
  readonly count: number;
  readonly #sizes: Sizes;
  readonly #changes: Map<number, Float64Array>; // by block: how much larger its lines are than `#sizes` says
  readonly #own = new Set<number>();       // blocks whose list no copy of this axis has: it can be changed in place
  readonly #sums: Float64Array;            // the changes of whole blocks, as a binary indexed tree

  constructor(sizes: Sizes, changes?: Axis) { // to make one: axisOf
    this.count = sizes.from.at(-1)!;
    this.#sizes = sizes;
    this.#changes = new Map(changes ? changes.#changes : []);
    if (changes) changes.#own.clear();
    this.#sums = changes ? changes.#sums.slice() : new Float64Array(Math.ceil(this.count / BLOCK) + 1);
  }

  // One that goes its own way from here.
  copy(): Axis {
    return new Axis(this.#sizes, this);
  }

  // The same lines in another size each.
  mapped(to: (size: number) => number): Axis {
    const { from, size: before } = this.#sizes, size = before.map(to), start = new Float64Array(size.length + 1);
    size.forEach((each, i) => { start[i + 1] = start[i]! + (from[i + 1]! - from[i]!) * each; });
    const mapped = new Axis({ from, size, start });
    for (const [index, size] of this.resized()) mapped.resize(index, to(size));
    return mapped;
  }

  get total(): number {
    return this.start(this.count);
  }

  // True only when all lines are known to have the same size.
  get uniform(): boolean {
    return this.#sizes.size.length === 1 && !this.#changes.size;
  }

  // 0: hidden.
  size(index: number): number {
    return this.#sizes.size[last(this.#sizes.from, index)]! + (this.#changes.get(Math.floor(index / BLOCK))?.[index % BLOCK] ?? 0);
  }

  // Where a line begins. The one after the last begins where that ends.
  start(index: number): number {
    const { from, size, start } = this.#sizes, i = last(from, index);
    return start[i]! + (Math.min(index, this.count) - from[i]!) * size[i]! + this.#changeBefore(index);
  }

  end(index: number): number {
    return this.start(index) + this.size(index);
  }

  // The line at a place: one that can be seen, if there is any. Places outside of all give the first or the last.
  at(place: number): number {
    let low = 0, high = this.count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.start(middle) <= place) low = middle;
      else high = middle - 1;
    }
    return this.visible(low, -1) ?? this.visible(low, 1) ?? low;
  }

  // The first line that can be seen from `index` on, itself included.
  visible(index: number, step: 1 | -1 = 1): number | undefined {
    const { from, size } = this.#sizes;
    while (index >= 0 && index < this.count) {
      if (this.size(index) > 0) return index;
      const i = last(from, index);
      if (size[i]) index += step;
      else index = step > 0 ? from[i + 1]! : from[i]! - 1; // passes all of a hidden stretch
    }
    return undefined;
  }

  // Those that can be seen from one index to another, the last included.
  lines(first: number, last: number): Line[] {
    const lines: Line[] = [];
    let start = this.start(first);
    for (let index = this.visible(first); index !== undefined && index <= last; index = this.visible(index + 1)) {
      const size = this.size(index);
      lines.push({ index, start, size });
      start += size;
    }
    return lines;
  }

  // Gives a line that is not hidden another size, and says whether that is a change.
  resize(index: number, size: number): boolean {
    const change = size - this.size(index);
    if (Math.abs(change) < 1e-6) return false;
    const block = Math.floor(index / BLOCK), known = this.#changes.get(block);
    const changes = known && this.#own.has(block) ? known : known?.slice() ?? new Float64Array(BLOCK);
    changes[index % BLOCK]! += change;
    this.#changes.set(block, changes);
    this.#own.add(block);
    for (let i = block + 1; i < this.#sums.length; i += i & -i) this.#sums[i]! += change;
    return true;
  }

  // The lines that `resize` has given another size.
  *resized(first = 0, last = this.count - 1): Generator<readonly [index: number, size: number]> {
    for (const [block, changes] of this.#changes) {
      const start = block * BLOCK;
      if (start > last || start + BLOCK <= first) continue;
      for (let i = Math.max(0, first - start); i < BLOCK && start + i <= last; i++)
        if (changes[i]) yield [start + i, this.size(start + i)];
    }
  }

  #changeBefore(index: number): number {
    if (!this.#changes.size) return 0;
    const block = Math.floor(index / BLOCK), changes = this.#changes.get(block);
    let sum = 0;
    for (let i = block; i > 0; i -= i & -i) sum += this.#sums[i]!;
    if (changes) for (let i = 0; i < index % BLOCK; i++) sum += changes[i]!;
    return sum;
  }
}

// Points. A file can say that a column is 1e300 wide: whatever comes after it would then begin at the same place, and a page have
// all of it.
const LARGEST = 100_000;
const sizeOf = (said: number): number => Math.min(LARGEST, Math.max(0, said)) || 0;

// The stretches come in order and apart from each other. Lines between them are of the `usual` size.
export function axisOf(count: number, usual: number, stretches: Iterable<readonly [at: number, count: number, size: number]> = []): Axis {
  const from: number[] = [], size: number[] = [];
  const add = (at: number, value: number): void => {
    const known = sizeOf(value);
    if (size.at(-1) === known) return;
    from.push(at);
    size.push(known);
  };
  let next = 0;
  for (const [at, length, value] of stretches) {
    if (at >= count) break;
    if (at > next) add(next, usual);
    add(at, value);
    next = Math.min(count, at + length);
  }
  if (next < count) add(next, usual);
  from.push(count);
  const start = [0];
  for (let i = 0; i < size.length; i++) start.push(start[i]! + size[i]! * (from[i + 1]! - from[i]!));
  return new Axis({ from: Float64Array.from(from), size: Float64Array.from(size), start: Float64Array.from(start) });
}

// The last stretch that begins at or before an index.
function last(from: Float64Array, index: number): number {
  let low = 0, high = from.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (from[middle]! <= index) low = middle;
    else high = middle - 1;
  }
  return low;
}
