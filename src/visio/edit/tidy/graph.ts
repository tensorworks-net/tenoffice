// What is laid out: boxes that have a size and lines between them, by their numbers. Every way of doing it says where the upper
// left corner of each box is, from 0,0 on.
export type Point = readonly [x: number, y: number];
export interface Box { readonly width: number; readonly height: number }
export interface Link {
  readonly from: number;
  readonly to: number;
  readonly label?: Box;                    // its text
  readonly begins?: number;                // how far beside the middle of the first box it begins: of one with others in it, where that one stands
  readonly ends?: number;
}
export interface Spacing {
  readonly between: number;                // boxes side by side
  readonly layers: number;                 // one layer and the next, for the lines
}

// Lists of what each box leads to or comes from.
export function neighbors(count: number, links: readonly Link[]): { readonly out: readonly (readonly number[])[]; readonly into: readonly (readonly number[])[] } {
  const out: number[][] = Array.from({ length: count }, () => []), into: number[][] = Array.from({ length: count }, () => []);
  for (const { from, to } of links) { out[from]!.push(to); into[to]!.push(from); }
  return { out, into };
}

// The boxes in sets that lines hold together, each in the order of the numbers.
export function parts(count: number, links: readonly Link[]): readonly (readonly number[])[] {
  const { out, into } = neighbors(count, links), seen = new Set<number>(), all: number[][] = [];
  for (let start = 0; start < count; start++) {
    if (seen.has(start)) continue;
    const part = [start];
    seen.add(start);
    for (const one of part) for (const next of [...out[one]!, ...into[one]!]) if (!seen.has(next)) { seen.add(next); part.push(next); } // it grows as this goes on
    all.push(part.sort((a, b) => a - b));
  }
  return all;
}

export const median = (values: readonly number[]): number => { const all = values.toSorted((a, b) => a - b), half = all.length >> 1; return all.length % 2 ? all[half]! : (all[half - 1]! + all[half]!) / 2; };
export const sum = (values: Iterable<number>): number => { let all = 0; for (const one of values) all += one; return all; };

// How large all of it is, and all of it moved to 0,0.
export function framed(places: readonly Point[], boxes: readonly Box[]): { readonly places: readonly Point[]; readonly width: number; readonly height: number } {
  const left = Math.min(...places.map(([x]) => x)), top = Math.min(...places.map(([, y]) => y));
  return { places: places.map(([x, y]): Point => [x - left, y - top]), width: Math.max(0, ...places.map(([x], i) => x - left + boxes[i]!.width)), height: Math.max(0, ...places.map(([, y], i) => y - top + boxes[i]!.height)) };
}

// In rows, none of which is wider than it may be, unless one alone is.
export function inRows(boxes: readonly Box[], gap: number, most: number): readonly Point[] {
  let x = 0, y = 0, high = 0;
  return boxes.map(({ width, height }): Point => {
    if (x > 0 && x + width > most) { x = 0; y += high + gap; high = 0; }
    const at: Point = [x, y];
    x += width + gap;
    high = Math.max(high, height);
    return at;
  });
}
