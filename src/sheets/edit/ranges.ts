// Reckoning with many ranges. A filter can leave thousands of them one below the other, and what is pasted into whole rows thousands side
// by side, so they are gone through from top to bottom or from left to right, and each is compared only with those that are beside it.
import { append } from '../../core/lists.ts';
import { MAX_COLUMNS, type CellRange } from '../grid.ts';
import { intersection, parseRange, without } from '../refs.ts';

// For each range which of some others it shares cells with, by their index, the topmost first.
export function meeting(ranges: readonly CellRange[], others: readonly CellRange[]): number[][] {
  const many = (key: keyof CellRange): number => new Set(others.map((range) => range[key])).size;
  const isAcross = many('left') > many('top'), [first, last] = isAcross ? ['left', 'right'] as const : ['top', 'bottom'] as const;
  const inOrder = (list: readonly CellRange[]): number[] => Array.from(list.keys()).sort((a, b) => list[a]![first] - list[b]![first]);
  const found = ranges.map((): number[] => []), coming = inOrder(others);
  let open: number[] = [], next = 0;       // others that begin before a range ends, and end after it begins
  for (const i of inOrder(ranges)) {
    const range = ranges[i]!;
    while (next < coming.length && others[coming[next]!]![first] <= range[last]) open.push(coming[next++]!);
    open = open.filter((other) => others[other]![last] >= range[first]);
    found[i] = open.filter((other) => intersection(range, others[other]!));
    if (isAcross) found[i]!.sort((a, b) => others[a]!.top - others[b]!.top);
  }
  return found;
}

// Index only the ranges kept so far. Group nearby cells into the same branch so that a
// disjoint bounding box skips them all. Each leaf is one place in the original file.
class Occupied {
  readonly #slots: Uint32Array;
  readonly #boxes: Int32Array;
  readonly #first: number;

  constructor(ranges: readonly (CellRange | undefined)[]) {
    // Four coordinates per node. An exclusive bottom of zero marks an empty subtree.
    const first = ranges.length;
    this.#first = first;
    // Group by column within bands of 64 rows, including when the file has them in random order.
    const keys = new Float64Array(first), order = new Uint32Array(first);
    for (let i = 0; i < first; i++) {
      const range = ranges[i];
      order[i] = i;
      if (range) keys[i] = ((range.top >> 6) * MAX_COLUMNS + range.left) * 64 + (range.top & 63);
    }
    order.sort((i, j) => keys[i]! - keys[j]!);
    this.#slots = new Uint32Array(first);
    let bottom = -1, disjoint = true;
    for (let i = 0; i < first; i++) {
      const index = order[i]!, range = ranges[index];
      this.#slots[index] = first + i;
      if (!range) continue;
      if (range.top <= bottom) disjoint = false;
      bottom = range.bottom;
    }
    // Just sorting can prove that the rows are all disjoint.
    this.#boxes = new Int32Array(disjoint ? 0 : first * 8);
  }

  overlaps(range: CellRange, i = 1): boolean {
    const boxes = this.#boxes, at = i * 4;
    if (!boxes.length || boxes[at]! <= range.top || boxes[at + 1]! > range.bottom || boxes[at + 2]! < range.left || boxes[at + 3]! > range.right) return false;
    return i >= this.#first || this.overlaps(range, i * 2) || this.overlaps(range, i * 2 + 1);
  }

  add({ top, left, bottom, right }: CellRange, index: number): void {
    const boxes = this.#boxes;
    if (!boxes.length) return;
    for (let i = this.#slots[index]!; i; i >>= 1) {
      const at = i * 4;
      if (!boxes[at]) {
        boxes[at] = bottom + 1;
        boxes[at + 1] = top;
        boxes[at + 2] = right;
        boxes[at + 3] = left;
      } else {
        if (boxes[at]! > bottom && boxes[at + 1]! <= top && boxes[at + 2]! >= right && boxes[at + 3]! <= left) break;
        boxes[at] = Math.max(boxes[at]!, bottom + 1);
        boxes[at + 1] = Math.min(boxes[at + 1]!, top);
        boxes[at + 2] = Math.max(boxes[at + 2]!, right);
        boxes[at + 3] = Math.min(boxes[at + 3]!, left);
      }
    }
  }
}

const meet = (a: CellRange, b: CellRange) => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

// Which ranges cannot stay, for they cannot be read or an earlier one that stays has some of their cells.
// Most files have them in row order. Pay for a search tree only after a full pass worth of comparisons.
export function late(texts: readonly string[], isWrong?: (range: CellRange) => boolean): number[] {
  const ranges = texts.map(parseRange), gone: number[] = [];
  let lowest = -1, highest = Infinity, last = -1, budget = ranges.length, index: Occupied | undefined;
  // A row of side-by-side merges also needs no index. Only the current band of rows can
  // overlap a range that starts below the preceding band.
  let previous = -1, right = -1;
  function overlaps(range: CellRange): boolean {
    if (range.top > lowest || range.bottom < highest || (range.top > previous && range.left > right)) return false;
    if (meet(ranges[last]!, range)) return true;
    if (!index && budget <= 0) {
      index = new Occupied(ranges);
      for (let j = 0; j <= last; j++) if (ranges[j]) index.add(ranges[j]!, j);
    }
    if (index) return index.overlaps(range);
    for (let j = last - 1; j >= 0; j--) {
      budget--;
      if (ranges[j] && meet(ranges[j]!, range)) return true;
    }
    return false;
  }
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    if (!range || isWrong?.(range) || overlaps(range)) {
      gone.push(i);
      ranges[i] = undefined;
    } else {
      last = i;
      if (range.top > lowest) { previous = lowest; right = range.right; }
      else right = Math.max(right, range.right);
      lowest = Math.max(lowest, range.bottom);
      highest = Math.min(highest, range.top);
      index?.add(range, i);
    }
  }
  return gone;
}

// Excel keeps the first of overlapping merges in .xls and .ods, and refuses to open
// an .xlsx or .xlsb containing them (measured with Excel 2021).
export function soundMerges(merges: readonly string[]): readonly string[] {
  const gone = late(merges);
  if (!gone.length) return merges;
  let next = 0;
  return merges.filter((_, i) => {
    if (i !== gone[next]) return true;
    next++;
    return false;
  });
}

// The parts of a range that are in no other: from [B1:B9, A5:C5] the second gives A5 and C5.
export const apart = (ranges: readonly CellRange[]): CellRange[] => meeting(ranges, ranges).flatMap((others, i) =>
  cut(ranges[i]!, others.filter((other) => other < i).map((other) => ranges[other]!)));

// What is left of ranges without some cells.
export const cutOut = (ranges: readonly CellRange[], holes: readonly CellRange[]): CellRange[] =>
  meeting(ranges, holes).flatMap((others, i) => cut(ranges[i]!, others.map((other) => holes[other]!)));

// The holes come from top to bottom: what is above one is done.
function cut(range: CellRange, holes: readonly CellRange[]): CellRange[] {
  const done: CellRange[] = [];
  let parts = [range];
  for (const hole of holes) {
    const rest: CellRange[] = [];
    for (const part of parts) {
      if (part.bottom < hole.top) done.push(part);
      else append(rest, without(part, hole));
    }
    parts = rest;
  }
  return [...done, ...parts];
}

// The same cells in fewer ranges, none of them twice: A1 and A2:A3 are A1:A3.
export const joined = (ranges: readonly CellRange[]): CellRange[] => {
  const fewer = joinedUp(ranges), separate = apart(fewer);
  return separate.length === fewer.length && separate.every((range, i) => range === fewer[i]) ? fewer : joinedUp(separate);
};
function joinedUp(ranges: readonly CellRange[]): CellRange[] {
  const down = joinedAlong(
    [...ranges].sort((a, b) => a.left - b.left || a.right - b.right || a.top - b.top),
    (a, b) => (
      a.left === b.left && a.right === b.right && b.top <= a.bottom + 1 ? { ...a, bottom: Math.max(a.bottom, b.bottom) } : undefined
    ),
  );
  return joinedAlong(
    down.sort((a, b) => a.top - b.top || a.bottom - b.bottom || a.left - b.left),
    (a, b) => (a.top === b.top && a.bottom === b.bottom && b.left <= a.right + 1 ? { ...a, right: Math.max(a.right, b.right) } : undefined),
  );
}
function joinedAlong(sorted: readonly CellRange[], join: (a: CellRange, b: CellRange) => CellRange | undefined): CellRange[] {
  const result: CellRange[] = [];
  for (const range of sorted) {
    const last = result.at(-1), both = last && join(last, range);
    if (both) result[result.length - 1] = both;
    else result.push(range);
  }
  return result;
}
