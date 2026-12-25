// Properties of rows or columns, kept as stretches of neighbors that have the same ones: sorted, apart from each other,
// and never changed. Every edit is a matter of cutting the list and joining the pieces.
import { equal } from '../core/equal.ts';

export interface Stretch<T> {
  readonly at: number;
  readonly count: number;
  readonly info: T;
}
export type Stretches<T> = readonly Stretch<T>[];

// The place in the list of the first stretch that ends after an index.
function find<T>(list: Stretches<T>, index: number): number {
  let low = 0, high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle]!.at + list[middle]!.count <= index) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function infoAt<T>(list: Stretches<T>, index: number): T | undefined {
  const stretch = list[find(list, index)];
  return stretch && stretch.at <= index ? stretch.info : undefined;
}

// What of the list is from one index up to another, moved by so many.
export function cut<T>(list: Stretches<T>, from: number, to: number, by = 0): Stretches<T> {
  if (from >= to) return [];
  const first = find(list, from), last = find(list, to);
  const end = last < list.length && list[last]!.at < to ? last + 1 : last;
  const part = list.slice(first, end);
  if (!part.length) return part;
  const trim = (i: number): void => {
    const { at, count, info } = part[i]!, start = Math.max(at, from);
    part[i] = { at: start, count: Math.min(at + count, to) - start, info };
  };
  trim(0);
  trim(part.length - 1);
  return by ? part.map(({ at, count, info }) => ({ at: at + by, count, info })) : part;
}

export function join<T>(...lists: Stretches<T>[]): Stretches<T> {
  const out: Stretch<T>[] = [];
  for (const list of lists) extend(out, list);
  return out;
}

function extend<T>(out: Stretch<T>[], list: Stretches<T>): void {
  for (let i = 0; i < list.length; i++) {
    if (i) out.push(list[i]!);
    else append(out, list[0]!);
  }
}

// Adds a stretch that begins after all others, as part of the last one if it can be.
export function append<T>(list: Stretch<T>[], next: Stretch<T>): void {
  const last = list.at(-1);
  if (last && last.at + last.count === next.at && equal(last.info, next.info))
    list[list.length - 1] = { ...last, count: last.count + next.count };
  else list.push(next);
}

// The indexes of some stretches, [at, count] from the first to the last, get what `change` makes of their properties;
// undefined leaves them without.
export function changed<T>(
  list: Stretches<T>, where: readonly (readonly [at: number, count: number])[],
  change: (info: T | undefined) => T | undefined,
): Stretches<T> {
  const out: Stretch<T>[] = [];
  const add = (from: number, to: number, old?: T): void => {
    const info = from < to ? change(old) : undefined;
    if (info !== undefined) append(out, { at: from, count: to - from, info });
  };
  let done = 0;
  for (const [at, count] of where) {
    extend(out, cut(list, done, at));
    let next = at;
    for (const stretch of cut(list, at, at + count)) {
      add(next, stretch.at);
      next = stretch.at + stretch.count;
      add(stretch.at, next, stretch.info);
    }
    add(next, (done = at + count));
  }
  extend(out, cut(list, done, Infinity));
  return out;
}
