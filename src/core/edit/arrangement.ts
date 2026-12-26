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
import { longestRise } from '../lists.ts';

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
  return { cuts, order, holders };
}

// ---- from one arrangement to another ----

// Elements in a row, by how many come before them in the sequence.
export type Stretch = readonly [at: number, count: number];
export interface Move { readonly move: number; readonly count: number; readonly to: number }

// The fewest moves by which what is shown as `before` comes to be shown as `after`, one after the other.
export function rearranging(before: readonly Stretch[], after: readonly Stretch[]): Move[] {
  const ends = [...new Set([...before, ...after].flatMap(([at, count]) => [at, at + count]))].sort((a, b) => a - b);
  const pieceAt = new Map(ends.map((end, i) => [end, i])), lengthOf = (piece: number): number => ends[piece + 1]! - ends[piece]!;
  const pieces = (all: readonly Stretch[]): number[] => all.flatMap(([at, count]) => {
    const first = pieceAt.get(at)!;
    return Array.from({ length: pieceAt.get(at + count)! - first }, (_, i) => first + i);
  });
  const old = pieces(before), was = new Map(old.map((piece, i) => [piece, i]));
  // Those that come one after the other both times are one.
  const units: { readonly was: number; count: number; last: number }[] = [];
  for (const piece of pieces(after)) {
    const at = was.get(piece)!, unit = units.at(-1);
    if (unit?.last === at - 1) [unit.last, unit.count] = [at, unit.count + lengthOf(piece)];
    else units.push({ was: at, count: lengthOf(piece), last: at });
  }
  const stay = longestRise(units.map((unit) => unit.was)), now = units.toSorted((a, b) => a.was - b.was), moves: Move[] = [];
  const offsetOf = (index: number): number => now.slice(0, index).reduce((sum, { count }) => sum + count, 0);
  for (const [i, unit] of units.entries()) {
    if (stay.has(i)) continue;
    const from = now.indexOf(unit), move = offsetOf(from);
    now.splice(from, 1);
    const index = i ? now.indexOf(units[i - 1]!) + 1 : 0, to = offsetOf(index);
    now.splice(index, 0, unit);
    if (move !== to) moves.push({ move, count: unit.count, to });
  }
  return moves;
}
