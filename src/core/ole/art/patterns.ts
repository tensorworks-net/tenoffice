// The presets behind the pattern fills, which these files have as bitmaps of 8 × 8 pixels.
import { PATTERNS } from '../../drawing/paint/patterns.ts';
import { entryOf } from '../../entries.ts';
import { bytes, concat } from '../records.ts';

let byBits: ReadonlyMap<string, string> | undefined;

// The first of two presets with the same bits is the one that Office offers.
export const presetOfPattern = (bits: string): string | undefined =>
  (byBits ??= new Map(Object.entries(PATTERNS).map(([name, rows]) => [rows, name] as const).reverse())).get(bits);

export const bitsOfPattern = (preset: string): string => entryOf(PATTERNS, preset) ?? PATTERNS['pct50']!;

// The bitmap for a pattern, as a file: two colors, the white one for the foreground.
export function patternBitmap(preset: string): Uint8Array<ArrayBuffer> {
  const rows = bitsOfPattern(preset).match(/../g)!.map((row) => parseInt(row, 16)).reverse(); // from the bottom up
  const header = bytes('u2 u4 u4 u4 u4 i4 i4 u2 u2 u4', 0x4d42, 94, 0, 62, 40, 8, 8, 1, 1, 0, 32, 0, 0, 2, 2);
  return concat([header, bytes('u1', 0, 0, 0, 0, 255, 255, 255, 0), ...rows.map((row) => bytes('u1', row, 0, 0, 0))]);
}
