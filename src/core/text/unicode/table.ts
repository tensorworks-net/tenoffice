// Properties of characters, as tools/unicode/generate.ts packs them from Unicode's own files: for every stretch of
// characters with the same value a letter for the value, then how many there are (nothing: one). 'A33BC2' is 33 times
// the first value, once the second, twice the third.

export interface PackedTable {
  readonly values: readonly string[];
  readonly runs: string;
}

export type Lookup = (codePoint: number) => number; // a place in `values`

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const letterOf = (value: number): string => LETTERS[value]!;

// A lookup that is unpacked when it is first used. The first 65536 characters are a flat array; the rest is searched.
export function lookup({ runs }: PackedTable): Lookup {
  let low: Uint8Array | undefined;
  let starts: number[] = [], values: number[] = [];
  const unpack = (): Uint8Array => {
    const flat = new Uint8Array(0x10000);
    let at = 0;
    for (const [, letter, count] of runs.matchAll(/([A-Za-z])(\d*)/g)) {
      const value = LETTERS.indexOf(letter!), end = at + (count ? Number(count) : 1);
      if (at < 0x10000) flat.fill(value, at, Math.min(end, 0x10000));
      if (end > 0x10000) { starts.push(at); values.push(value); }
      at = end;
    }
    return flat;
  };
  return (codePoint) => {
    low ??= unpack();
    if (codePoint < 0x10000) return low[codePoint]!;
    let from = 0, to = starts.length - 1;
    while (from < to) {
      const middle = (from + to + 1) >> 1;
      if (starts[middle]! <= codePoint) from = middle;
      else to = middle - 1;
    }
    return values[from]!;
  };
}
