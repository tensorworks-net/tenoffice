// How a text is shown when stretches of it have been moved.
//
// A sequence stays as it is when somebody moves a paragraph, so that whatever others do to it finds it: they type in the middle
// of it, make it bold, delete a word, without having heard of the move. Only a place is put in where it goes, and the stretch
// is shown right behind that. All that is in the stretch goes along, also what comes in later, and stretches that were put into
// it, for their places are in it.
//
// Of several moves each takes what it is about from wherever that is, one after the other in the order in which changes count. So
// of two people who move the same paragraph the later one has their way, and it is there once. But it does not take what
// has been moved by itself out of the middle of its stretch: who moves a chapter does not bring back the paragraph that
// somebody else has moved out of it. And if two put each into the other, the later move is not done, or both would be nowhere.

import type { Stretch } from '../document/rearranging.ts';

// A move, by how many elements of the sequence come before it: before the stretch, up to its end, and up to and with the place
// it goes to.
export interface Shift { readonly from: number; readonly to: number; readonly place: number }

// The sequence falls into segments, each of which begins behind a cut. In `order` they are as they are shown.
export interface Arrangement {
  readonly cuts: readonly number[];
  readonly order: readonly number[];
  readonly holders: readonly number[];     // by which of the moves each is where it is, or -1
}

const isInside = (a: Shift, b: Shift): boolean => a.from >= b.from && a.to <= b.to && (a.from > b.from || a.to < b.to);

// From the moves that are on, the latest at the end.
export function arranged(moves: readonly Shift[]): Arrangement {
  const cuts = [...new Set(moves.flatMap(({ from, to, place }) => [from, to, place]))].sort((a, b) => a - b);
  const behind = new Map(cuts.map((cut, i) => [cut, i + 1])), holders = new Array<number>(cuts.length + 1).fill(-1);
  const around = ({ place }: Shift): number => holders[behind.get(place)! - 1]!; // what the place itself is in
  for (const [i, move] of moves.entries()) {
    const first = behind.get(move.from)!, end = behind.get(move.to)!, before = holders.slice(first, end);
    for (let at = first; at < end; at++) if (holders[at]! < 0 || !isInside(moves[holders[at]!]!, move)) holders[at] = i;
    let outer = around(move);
    while (outer >= 0 && outer !== i) outer = around(moves[outer]!);
    if (outer === i) for (const [at, holder] of before.entries()) holders[first + at] = holder;
  }
  const held = Map.groupBy(holders.keys(), (segment) => holders[segment]!), order: number[] = [];
  const goesTo = new Map(moves.map(({ place }, i) => [behind.get(place)! - 1, i])), left = held.get(-1)!.toReversed();
  for (let segment; (segment = left.pop()) !== undefined; ) {
    order.push(segment);
    const inner = held.get(goesTo.get(segment) ?? NaN) ?? [];
    for (let i = inner.length - 1; i >= 0; i--) left.push(inner[i]!);
  }
  return without(cuts, order, holders);
}

// Without the cuts that make no difference, such as those of moves that others have come after.
function without(cuts: readonly number[], order: readonly number[], holders: readonly number[]): Arrangement {
  const next = new Map(order.map((segment, i) => [segment, order[i + 1]]));
  const isNeeded = (segment: number): boolean => next.get(segment - 1) !== segment || holders[segment - 1] !== holders[segment];
  const numbers: number[] = [];            // what each segment that begins behind such a cut is now
  let count = 0;
  for (let segment = 0; segment < holders.length; segment++) if (!segment || isNeeded(segment)) numbers[segment] = count++;
  return {
    cuts: cuts.filter((_, i) => numbers[i + 1] !== undefined), order: order.flatMap((segment) => numbers[segment] ?? []),
    holders: holders.filter((_, segment) => numbers[segment] !== undefined),
  };
}

// Where the segments are now that so many elements come before each cut, of all and of the visible ones. An index counts visible
// elements as they are shown.
export class Segments {
  readonly visible: readonly Stretch[];    // the visible ones in the sequence, as they are shown
  readonly #order: readonly number[];
  readonly #begins: readonly { readonly all: number; readonly visible: number }[];
  readonly #shown: readonly number[];      // the index at which each begins
  readonly #ranks: readonly number[];      // which it is of those that are shown

  constructor(order: readonly number[], cuts: readonly { readonly all: number; readonly visible: number }[], length: number) {
    const begins = [{ all: 0, visible: 0 }, ...cuts], shown: number[] = [], ranks: number[] = [];
    let sum = 0;
    this.visible = order.map((segment, rank) => {
      const from = begins[segment]!.visible, count = (begins[segment + 1]?.visible ?? length) - from;
      [shown[segment], ranks[segment]] = [sum, rank];
      sum += count;
      return [from, count];
    });
    [this.#order, this.#begins, this.#shown, this.#ranks] = [order, begins, shown, ranks];
  }

  // Where something is shown that has so many elements before it in the sequence, and so many visible ones.
  shownAt(all: number, visible: number): { readonly index: number; readonly rank: number } {
    const segment = lastThat(this.#begins.length, (i) => this.#begins[i]!.all <= all);
    return { index: this.#shown[segment]! + visible - this.#begins[segment]!.visible, rank: this.#ranks[segment]! };
  }

  // Of elements that are shown in a row those that are in a row in the sequence, by how many visible ones come before them there.
  stretches(index: number, count: number): { readonly at: number; readonly count: number; readonly segment: number }[] {
    const result: { at: number; count: number; segment: number }[] = [];
    for (let rank = lastThat(this.#order.length, (i) => this.#shown[this.#order[i]!]! <= index); count > 0 && rank < this.#order.length; rank++) {
      const segment = this.#order[rank]!, [from, all] = this.visible[rank]!, skip = index - this.#shown[segment]!, some = Math.min(count, all - skip);
      if (some <= 0) continue;
      result.push({ at: from + skip, count: some, segment });
      index += some;
      count -= some;
    }
    if (count > 0) throw new RangeError('There are not that many elements');
    return result;
  }
}

// Of so many, which begin with some that are so, and the first of which always is.
function lastThat(count: number, isSo: (index: number) => boolean): number {
  let low = 0, high = count;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (isSo(middle)) low = middle;
    else high = middle;
  }
  return low;
}
