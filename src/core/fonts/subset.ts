// Making font files with only some of the glyphs. The glyphs keep their numbers and the others become empty, which
// takes little room and lets everything that names glyphs stay as it is.
import type { Sfnt } from './sfnt.ts';
import { viewOf, writeSfnt } from './sfnt.ts';

// as they are; 'head', 'hhea', 'hmtx', 'maxp', 'loca', 'glyf' are made
const KEPT_TABLES = ['OS/2', 'cvt ', 'fpgm', 'gasp', 'prep'];

export interface KeptGlyph {
  readonly data: Uint8Array;
  readonly advance: number;
  readonly bearing?: number;               // absent: where its outline begins
}

export function subsetTrueType(sfnt: Sfnt, glyphs: ReadonlyMap<number, KeptGlyph>): Uint8Array<ArrayBuffer> {
  const count = Math.max(...glyphs.keys()) + 1, offsets = new Uint8Array(4 * (count + 1)), places = viewOf(offsets);
  const hmtx = new Uint8Array(4 * count), widths = viewOf(hmtx);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (let glyph = 0; glyph < count; glyph++) {
    places.setUint32(4 * glyph, length);
    const kept = glyphs.get(glyph);
    if (!kept) continue;                                      // zeros take no room when they are packed
    const { data, advance, bearing = data.length >= 10 ? viewOf(data).getInt16(2) : 0 } = kept;
    parts.push(data);
    length += (data.length + 3) & ~3;
    widths.setUint16(4 * glyph, Math.round(advance));
    widths.setInt16(4 * glyph + 2, bearing);
  }
  places.setUint32(4 * count, length);
  const glyf = new Uint8Array(length || 1);
  let at = 0;
  for (const part of parts) { glyf.set(part, at); at += (part.length + 3) & ~3; }

  const copy = (tag: string): Uint8Array => sfnt.table(tag)?.slice() ?? new Uint8Array();
  const head = copy('head'), maxp = copy('maxp'), hhea = copy('hhea');
  viewOf(head).setInt16(50, 1);                               // long offsets
  viewOf(hhea).setUint16(34, count);                          // each has a width of its own
  viewOf(maxp).setUint16(4, count);
  if (maxp.length >= 32) for (const { data } of glyphs.values()) allow(viewOf(maxp), data);

  const tables = new Map<string, Uint8Array>([
    ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', offsets], ['maxp', maxp],
  ]);
  for (const tag of KEPT_TABLES) if (sfnt.has(tag)) tables.set(tag, sfnt.table(tag)!);
  return writeSfnt(tables);
}

// 'maxp' says how many points and contours a glyph has at most, which a new one may exceed.
function allow(maxp: DataView, data: Uint8Array): void {
  const view = viewOf(data), contours = data.length >= 10 ? view.getInt16(0) : 0;
  if (contours <= 0 || data.length < 10 + 2 * contours) return;
  maxp.setUint16(6, Math.max(maxp.getUint16(6), view.getUint16(8 + 2 * contours) + 1));
  maxp.setUint16(8, Math.max(maxp.getUint16(8), contours));
}
