// What two lists of lines have in common, in order: the lines at both ends, and between them those that are there once in
// each. That finds what people take to have stayed, and quickly.
export type Match = readonly [old: number, now: number];

export function matchUp(old: readonly string[], now: readonly string[]): Match[] {
  const found: Match[] = [];
  const within = (from: number, to: number, first: number, last: number): void => {
    while (from < to && first < last && old[from] === now[first]) found.push([from++, first++]);
    const tail: Match[] = [];
    while (from < to && first < last && old[to - 1] === now[last - 1]) tail.push([--to, --last]);
    const anchors = inOrder(uniqueIn(old, from, to), uniqueIn(now, first, last));
    if (anchors.length) for (const [a, b] of [...anchors, [to, last] as const]) {
      within(from, a, first, b);
      if (a < to) found.push([a, b]);
      from = a + 1;
      first = b + 1;
    }
    found.push(...tail.reverse());
  };
  within(0, old.length, 0, now.length);
  return found;
}

function uniqueIn(lines: readonly string[], from: number, to: number): Map<string, number> {
  const places = new Map<string, number>(), twice = new Set<string>();
  for (let i = from; i < to; i++) {
    if (places.has(lines[i]!)) twice.add(lines[i]!);
    places.set(lines[i]!, i);
  }
  for (const line of twice) places.delete(line);
  return places;
}

// The longest row of lines that come in the same order in both.
function inOrder(old: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): Match[] {
  const pairs = [...old].flatMap(([line, a]): Match[] => { const b = now.get(line); return b === undefined ? [] : [[a, b]]; });
  const ends: number[] = [], before: number[] = []; // the pair that the best row of each length ends with
  for (const [i, [, b]] of pairs.entries()) {
    let low = 0, high = ends.length;
    while (low < high) { const middle = (low + high) >> 1; if (pairs[ends[middle]!]![1] < b) low = middle + 1; else high = middle; }
    before[i] = low ? ends[low - 1]! : -1;
    ends[low] = i;
  }
  const row: Match[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]!) row.push(pairs[i]!);
  return row.reverse();
}
