// Lists that may be long. Engines take only so many arguments, Safari 65,536 of them: `list.push(...more)` and
// `Math.max(...list)` with more are an error. They are fine for what can be counted on fingers. For rows, cells, points,
// letters and whatever else a file may have any number of there are these; `tools/fuzz.ts --lists` finds the places.

export function append<T>(list: T[], more: Iterable<NoInfer<T>>): void {
  for (const one of more) list.push(one);
}

export const spliced = <T>(list: readonly T[], at: number, remove: number, insert: readonly T[]): T[] =>
  (insert.length < 1000 ? list.toSpliced(at, remove, ...insert) : list.slice(0, at).concat(insert, list.slice(at + remove)));

// Beside `floor` and `ceiling`, which they also are if there is nothing in the list.
export function maxOf(values: Iterable<number>, floor = -Infinity): number {
  let most = floor;
  for (const value of values) most = Math.max(most, value);
  return most;
}

export function minOf(values: Iterable<number>, ceiling = Infinity): number {
  let least = ceiling;
  for (const value of values) least = Math.min(least, value);
  return least;
}
