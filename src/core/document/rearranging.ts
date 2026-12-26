// Putting what is in a row into another order with as few moves as can be: rows and paragraphs that are sorted, stretches of a text
// that several people have moved. What need not be moved is not, and whoever works in it notices nothing.

// Things in a row, by how many came before them at first.
export type Stretch = readonly [at: number, count: number];
// `to` counts without what is moved.
export interface Move { readonly move: number; readonly count: number; readonly to: number }

// Moves by which what is there as `before` comes to be there as `after`, one after the other.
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
  const stay = heaviestRise(units), now = units.toSorted((a, b) => a.was - b.was), moves: Move[] = [];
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

// Which of some numbers, each there once, can stay so that they rise, and weigh as much as can be: a word is moved past a chapter, and
// not the chapter past the word.
function heaviestRise(list: readonly { readonly was: number; readonly count: number }[]): ReadonlySet<number> {
  const ranks = new Map(list.map(({ was }) => was).sort((a, b) => a - b).map((was, rank) => [was, rank + 1]));
  // The best that ends with a number of up to so much, for stretches of ranks that are found by halves.
  const best: { readonly weight: number; readonly last: number }[] = [], before: number[] = [];
  let heaviest = { weight: 0, last: -1 };
  for (const [i, { was, count }] of list.entries()) {
    const rank = ranks.get(was)!;
    let found = { weight: 0, last: -1 };
    for (let at = rank - 1; at > 0; at -= at & -at) if ((best[at]?.weight ?? 0) > found.weight) found = best[at]!;
    before[i] = found.last;
    const now = { weight: found.weight + count, last: i };
    for (let at = rank; at <= list.length; at += at & -at) if ((best[at]?.weight ?? 0) < now.weight) best[at] = now;
    if (now.weight > heaviest.weight) heaviest = now;
  }
  const places = new Set<number>();
  for (let i = heaviest.last; i >= 0; i = before[i]!) places.add(i);
  return places;
}
