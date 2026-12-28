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

// Which ranges cannot stay, for they cannot be read or an earlier one that stays has some of their cells.
export function late(texts: readonly string[], isWrong: (range: CellRange) => boolean = () => false): number[] {
  const ranges = texts.map(parseRange), there = ranges.flatMap((range, i) => (range ? [{ range, i }] : []));
  const areas = there.map(({ range }) => range), gone = new Set(ranges.flatMap((range, i) => (range && !isWrong(range) ? [] : [i])));
  for (const [k, found] of meeting(areas, areas).entries()) {
    const { i } = there[k]!;
    if (found.some((other) => there[other]!.i < i && !gone.has(there[other]!.i))) gone.add(i);
  }
  return [...gone].sort((a, b) => a - b);
}

// Merged cells as Excel has them: where some share cells the first stays. It does so with those of .xls and .ods; an .xlsx or .xlsb in
// which they do it does not open at all (measured with Excel 2021).
// Whether any do is seen from top to bottom, by the last row that is merged in each column. Where very many do, as in no file but
// one made to take all memory, the topmost stays: which came first would take each with each.
const MANY = 2000;
export function soundMerges(merges: readonly string[]): readonly string[] {
  const ranges = merges.map(parseRange), lowest = new Int32Array(MAX_COLUMNS).fill(-1), below = new Set<number>();
  for (const i of Array.from(ranges.keys()).sort((a, b) => (ranges[a]?.top ?? 0) - (ranges[b]?.top ?? 0))) {
    const range = ranges[i];
    let column = range?.left ?? 0;
    while (range && column <= range.right && lowest[column]! < range.top) column++;
    if (range && column > range.right) lowest.fill(range.bottom, range.left, range.right + 1);
    else below.add(i);
  }
  if (!below.size) return merges;
  const gone = merges.length > MANY ? below : new Set(late(merges));
  return merges.filter((_, i) => !gone.has(i));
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
