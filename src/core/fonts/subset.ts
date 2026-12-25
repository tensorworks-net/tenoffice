// Making font files with only some of the glyphs. The glyphs keep their numbers and the others become empty, which
// takes little room and lets everything that names glyphs stay as it is.
import type { Sfnt } from './sfnt.ts';
import { viewOf, writeSfnt } from './sfnt.ts';

// as they are; 'head', 'hhea', 'hmtx', 'maxp', 'loca', 'glyf' are made
const KEPT_TABLES = ['OS/2', 'cvt ', 'fpgm', 'gasp', 'prep'];

export function subsetTrueType(sfnt: Sfnt, glyphCount: number, keep: ReadonlySet<number>,
  data: (glyph: number) => Uint8Array): Uint8Array<ArrayBuffer> {
  const count = Math.min(glyphCount, Math.max(...keep) + 1), offsets = new Uint8Array(4 * (count + 1)), places = viewOf(offsets);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (let glyph = 0; glyph < count; glyph++) {
    places.setUint32(4 * glyph, length);
    if (!keep.has(glyph)) continue;
    const part = data(glyph);
    parts.push(part);
    length += (part.length + 3) & ~3;
  }
  places.setUint32(4 * count, length);
  const glyf = new Uint8Array(length || 1);
  let at = 0;
  for (const part of parts) { glyf.set(part, at); at += (part.length + 3) & ~3; }

  const copy = (tag: string): Uint8Array => sfnt.table(tag)?.slice() ?? new Uint8Array();
  const head = copy('head'), maxp = copy('maxp'), hhea = copy('hhea');
  viewOf(head).setInt16(50, 1);                               // long offsets
  viewOf(maxp).setUint16(4, count);
  const measured = Math.min(viewOf(hhea).getUint16(34), count);
  viewOf(hhea).setUint16(34, measured);
  const hmtx = (sfnt.table('hmtx') ?? new Uint8Array()).slice(0, 4 * measured + 2 * (count - measured));
  for (let glyph = 0; glyph < count; glyph++) {               // zeros take no room when they are packed
    if (keep.has(glyph) || glyph === measured - 1) continue;  // that one's width is the width of all behind it
    if (glyph < measured) hmtx.fill(0, 4 * glyph, 4 * glyph + 4);
    else hmtx.fill(0, 4 * measured + 2 * (glyph - measured), 4 * measured + 2 * (glyph - measured) + 2);
  }

  const tables = new Map<string, Uint8Array>([
    ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', offsets], ['maxp', maxp],
  ]);
  for (const tag of KEPT_TABLES) if (sfnt.has(tag)) tables.set(tag, sfnt.table(tag)!);
  return writeSfnt(tables);
}
