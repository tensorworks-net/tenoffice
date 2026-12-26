// Runs of elements that one person brought in, found by the counter of an element. There may be hundreds of thousands, for each
// change divides some, so they are held in lists of which none gets long.
export interface Counted {
  readonly counter: number;                // of the first element; the others follow
  readonly length: number;
}

const MOST = 512;                          // in one list

export class ByCounter<R extends Counted> {
  readonly #lists: R[][] = [[]];           // in order. None is empty but the only one

  // The last that begins at or before a counter.
  before(counter: number): R | undefined {
    const list = this.#lists[this.#listOf(counter)]!;
    return list[lastBefore(list, counter)];
  }

  // That one and those behind it, in order.
  *from(counter: number): Generator<R> {
    let at = this.#listOf(counter), i = Math.max(0, lastBefore(this.#lists[at]!, counter));
    for (; at < this.#lists.length; at++, i = 0) for (const list = this.#lists[at]!; i < list.length; i++) yield list[i]!;
  }

  add(run: R): void {
    const at = this.#listOf(run.counter), list = this.#lists[at]!;
    list.splice(lastBefore(list, run.counter) + 1, 0, run);
    if (list.length > MOST) this.#lists.splice(at + 1, 0, list.splice(MOST >> 1));
  }

  remove(run: R): void {
    const at = this.#listOf(run.counter), list = this.#lists[at]!, i = lastBefore(list, run.counter);
    if (list[i] !== run) return;
    list.splice(i, 1);
    if (!list.length && this.#lists.length > 1) this.#lists.splice(at, 1);
  }

  // The last list that begins at or before a counter, or the first.
  #listOf(counter: number): number {
    let low = 0, high = this.#lists.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.#lists[middle]![0]!.counter <= counter) low = middle;
      else high = middle - 1;
    }
    return low;
  }
}

// -1 if none does.
function lastBefore(runs: readonly Counted[], counter: number): number {
  let low = 0, high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (runs[middle]!.counter <= counter) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
