// A smaller font file with only some of the glyphs, for a PDF.
import { transformPath } from '../drawing/geometry/transform.ts';
import type { PathData } from '../paint/scene.ts';
import type { CffTable } from './cff.ts';
import { componentsOf, type GlyphData } from './glyf.ts';
import type { Sfnt } from './sfnt.ts';
import { type DrawnGlyph, subsetCff } from './subset-cff.ts';
import { type KeptGlyph, subsetTrueType, writeGlyph } from './subset.ts';
import { readBearings } from './tables.ts';

// A glyph that the font has not got, put together of some that it has: a letter with its accent.
export interface MadeGlyph {
  readonly advance: number;
  readonly parts: readonly { readonly glyph: number; readonly x: number; readonly y: number }[]; // moved so far; at least one
}

export interface Subsettable {
  readonly sfnt: Sfnt;
  readonly kind: 'truetype' | 'cff';
  readonly advance: (glyph: number) => number;
  outline(glyph: number): PathData;
  trueType(): GlyphData;
  cff(): CffTable | undefined;
}

export function subsetFont(font: Subsettable, glyphs: Iterable<number>, wanted: ReadonlyMap<number, MadeGlyph>): Uint8Array<ArrayBuffer> | undefined {
  const keep = new Set([0, ...glyphs]), draw = ({ advance, parts }: MadeGlyph): DrawnGlyph => ({ advance, like: parts[0]?.glyph ?? 0,
    path: parts.flatMap(({ glyph, x, y }) => transformPath(font.outline(glyph), [1, 0, 0, 1, x, y])) });
  const made = new Map(Array.from(wanted, ([number, glyph]) => [number, draw(glyph)]));
  if (font.kind === 'cff') {
    const cff = font.cff();
    return cff && subsetCff(cff, keep, made);
  }
  const { data } = font.trueType(), bearing = readBearings(font.sfnt), kept = new Map<number, KeptGlyph>();
  for (const glyph of keep) {
    const own = data(glyph), parts = componentsOf(own), isAlone = parts.some((part) => made.has(part)); // something else is under that number
    kept.set(glyph, { data: isAlone ? writeGlyph(font.outline(glyph)) : own, advance: font.advance(glyph), bearing: bearing(glyph) });
    if (!isAlone) for (const part of parts) keep.add(part);
  }
  for (const [number, { advance, path }] of made) kept.set(number, { data: writeGlyph(path), advance });
  return subsetTrueType(font.sfnt, kept);
}
