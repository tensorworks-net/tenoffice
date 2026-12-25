// Making font files with only some of the glyphs. The glyphs keep their numbers and the others become empty, which
// takes little room and lets everything that names glyphs stay as it is.
import type { Sfnt } from './sfnt.ts';
import { viewOf } from './sfnt.ts';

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

  const tables = new Map<string, Uint8Array>([
    ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', offsets], ['maxp', maxp],
  ]);
  for (const tag of KEPT_TABLES) if (sfnt.has(tag)) tables.set(tag, sfnt.table(tag)!);
  return writeSfnt(tables);
}

// A font file of these tables.
export function writeSfnt(tables: ReadonlyMap<string, Uint8Array>, version = 0x00010000): Uint8Array<ArrayBuffer> {
  const sorted = [...tables].sort(([a], [b]) => (a < b ? -1 : 1)), count = sorted.length;
  const start = 12 + 16 * count, size = sorted.reduce((sum, [, { length }]) => sum + ((length + 3) & ~3), start);
  const file = new Uint8Array(size), view = viewOf(file), power = Math.floor(Math.log2(count));
  view.setUint32(0, version);
  view.setUint16(4, count);
  view.setUint16(6, 16 << power);
  view.setUint16(8, power);
  view.setUint16(10, 16 * count - (16 << power));
  let at = start, headAt = 0;
  for (const [i, [tag, data]] of sorted.entries()) {
    const entry = 12 + 16 * i;
    for (let k = 0; k < 4; k++) file[entry + k] = tag.charCodeAt(k);
    file.set(data, at);
    if (tag === 'head') { headAt = at; view.setUint32(at + 8, 0); }
    view.setUint32(entry + 4, checksum(view, at, data.length));
    view.setUint32(entry + 8, at);
    view.setUint32(entry + 12, data.length);
    at += (data.length + 3) & ~3;
  }
  if (headAt) view.setUint32(headAt + 8, (0xb1b0afba - checksum(view, 0, size)) >>> 0);
  return file;
}

function checksum(view: DataView, start: number, length: number): number {
  let sum = 0;
  for (let at = start; at < start + length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
}
