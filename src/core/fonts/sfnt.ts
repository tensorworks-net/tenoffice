// Font files as containers of tables: TrueType and OpenType, collections of them (.ttc), and the wrappings of the web
// (WOFF) and of PowerPoint (EOT). WOFF2 is not read: it needs a Brotli decoder with its dictionary, larger than all of
// the rest, and documents do not embed it.
import { Room } from '../package/room.ts';
import { extra } from './extras.ts';

export class FontError extends Error {
  override name = 'FontError';
}

// The tables of one font by their tags. A table is unpacked when it is first asked for.
export interface Sfnt {
  readonly flavor: 'truetype' | 'cff';
  has(tag: string): boolean;
  table(tag: string): Uint8Array | undefined;
}

export const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.byteLength);
export const tagAt = (view: DataView, at: number): string =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

const TRUETYPE = 0x00010000, APPLE = 0x74727565, OPENTYPE = 0x4f54544f, COLLECTION = 0x74746366, WOFF = 0x774f4646,
  WOFF2 = 0x774f4632;
const EOT_MAGIC = 0x504c;

// The fonts in a file: one, but for collections.
export function openFonts(file: Uint8Array): Sfnt[] {
  if (file.length < 12) throw new FontError('Not a font: too short');
  // What Node reads from files is a Buffer, whose `slice` gives the bytes themselves and not a copy of them.
  const data = new Uint8Array(file.buffer, file.byteOffset, file.length);
  const view = viewOf(data), signature = view.getUint32(0);
  if (signature === COLLECTION) {
    return Array.from({ length: Math.min(view.getUint32(8), 256) }, (_, i) => openTables(data, view, view.getUint32(12 + 4 * i)));
  }
  if (signature === TRUETYPE || signature === APPLE || signature === OPENTYPE) return [openTables(data, view, 0)];
  if (signature === WOFF) return [openWoff(data, view)];
  if (signature === WOFF2) throw new FontError('WOFF2 fonts are not supported');
  if (isEot(data)) return openFonts(unwrapEot(data, view));
  throw new FontError('Not a font');
}

// A font as `FontFace` takes it, without what an office document wraps around it.
export function unwrapFont(file: Uint8Array): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(file), font = isEot(data) ? unwrapEot(data, viewOf(data)) : data;
  openFonts(font);                                           // or a FontError
  return font;
}

function openTables(data: Uint8Array, view: DataView, start: number): Sfnt {
  const places = new Map<string, readonly [start: number, length: number]>();
  for (let i = 0, at = start + 12; i < view.getUint16(start + 4) && at + 16 <= data.length; i++, at += 16)
    places.set(tagAt(view, at), [view.getUint32(at + 8), view.getUint32(at + 12)]);
  return tables(places.has('CFF ') || places.has('CFF2'), places, ([from, length]) => data.subarray(from, from + length));
}

function openWoff(data: Uint8Array, view: DataView): Sfnt {
  const places = new Map<string, readonly [start: number, packed: number, length: number]>();
  for (let i = 0, at = 44; i < view.getUint16(12) && at + 20 <= data.length; i++, at += 20)
    places.set(tagAt(view, at), [view.getUint32(at + 4), view.getUint32(at + 8), view.getUint32(at + 12)]);
  const room = new Room(data.length);
  return tables(places.has('CFF '), places, ([from, packed, length]) => {
    const part = data.subarray(from, from + packed);
    return packed < length ? room.unzlib(part, length) : part;
  });
}

function tables<P>(isCff: boolean, places: ReadonlyMap<string, P>, read: (place: P) => Uint8Array): Sfnt {
  const known = new Map<string, Uint8Array>();
  return {
    flavor: isCff ? 'cff' : 'truetype',
    has: (tag) => places.has(tag),
    table(tag) {
      const place = places.get(tag);
      let found = known.get(tag);
      if (!found && place) known.set(tag, (found = read(place)));
      return found;
    },
  };
}

// Embedded OpenType, which PowerPoint calls .fntdata.
const isEot = (data: Uint8Array): boolean => data.length > 82 && viewOf(data).getUint16(34, true) === EOT_MAGIC;
const COMPRESSED = 0x4, XORED = 0x10000000;
// Whether `unwrapFont` needs what extras.ts calls 'unpack'.
export const isPackedEot = (data: Uint8Array): boolean => isEot(data) && (viewOf(data).getUint32(12, true) & COMPRESSED) !== 0;

function unwrapEot(data: Uint8Array, view: DataView): Uint8Array<ArrayBuffer> {
  const size = view.getUint32(4, true), flags = view.getUint32(12, true), start = data.length - size;
  const font = data.slice(Math.max(0, start), start + size);
  if (flags & XORED) for (let i = 0; i < font.length; i++) font[i]! ^= 0x50;
  if (!(flags & COMPRESSED)) return font;
  const unpack = extra('unpack');
  if (!unpack) throw new FontError('What unpacks this font has not been loaded yet');
  try {
    const tables = unpack(font);
    return writeSfnt(tables, tables.has('CFF ') ? OPENTYPE : TRUETYPE);
  } catch (error) {
    if (error instanceof RangeError) throw new FontError(`The embedded font is damaged: ${error.message}`);
    throw error;
  }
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
