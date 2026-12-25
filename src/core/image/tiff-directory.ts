// The lists of tags that a TIFF file consists of. EXIF data and JPEG XR files are made the same way.
import { Reader } from './reader.ts';

export interface Directory {
  values(tag: number): number[];           // none if it is not there
  value(tag: number, otherwise: number): number;
  readonly next: number;                   // where the next picture's directory is, or 0
}

const BIG = 43;
const BYTE = 1, SHORT = 3, LONG = 4, RATIONAL = 5, SIGNED_RATIONAL = 10, FLOAT = 11, DOUBLE = 12;
const SIZE: Readonly<Record<number, number>> = {
  [BYTE]: 1, 2: 1, [SHORT]: 2, [LONG]: 4, [RATIONAL]: 8, 6: 1, 7: 1, 8: 2, 9: 4, [SIGNED_RATIONAL]: 8, [FLOAT]: 4, [DOUBLE]: 8, 13: 4, 16: 8, 17: 8, 18: 8,
};

const READ: Readonly<Record<number, (reader: Reader) => number>> = {
  2: (reader) => reader.u8(), [BYTE]: (reader) => reader.u8(), 7: (reader) => reader.u8(), 6: (reader) => reader.i8(),
  [SHORT]: (reader) => reader.u16(), 8: (reader) => reader.i16(),
  [LONG]: (reader) => reader.u32(), 13: (reader) => reader.u32(), 9: (reader) => reader.i32(),
  [RATIONAL]: (reader) => reader.u32() / reader.u32(), [SIGNED_RATIONAL]: (reader) => reader.i32() / reader.i32(),
  [FLOAT]: (reader) => reader.f32(), [DOUBLE]: (reader) => new DataView(reader.bytes(8).slice().buffer).getFloat64(0, reader.littleEndian),
  16: long8, 17: long8, 18: long8,
};
function long8(reader: Reader): number {
  const first = reader.u32(), second = reader.u32();
  return reader.littleEndian ? first + second * 2 ** 32 : first * 2 ** 32 + second;
}

// The one at an offset, or the first. Offsets are from the start of the data.
export function readDirectory(data: Uint8Array, at?: number): Directory {
  const reader = new Reader(data, 0, data.length, data[0] === 0x49);
  const big = reader.seek(2).u16() === BIG, offset = big ? long8 : (reader: Reader) => reader.u32();
  reader.seek(at ?? offset(reader.seek(big ? 8 : 4)));
  const count = big ? long8(reader) : reader.u16();
  const entries = new Map<number, { readonly type: number; readonly count: number; readonly at: number }>();
  for (let i = 0; i < count && reader.left >= (big ? 20 : 12); i++) {
    const tag = reader.u16(), type = reader.u16(), length = offset(reader);
    const inside = length * (SIZE[type] ?? 1) <= (big ? 8 : 4);
    entries.set(tag, { type, count: length, at: inside ? reader.at : offset(new Reader(data, reader.at, data.length, reader.littleEndian)) });
    reader.skip(big ? 8 : 4);
  }
  const next = reader.left >= (big ? 8 : 4) ? offset(reader) : 0;
  const values = (tag: number, most = Infinity): number[] => {
    const entry = entries.get(tag), read = entry && READ[entry.type];
    if (!read) return [];
    return new Reader(data, Math.min(entry.at, data.length), data.length, reader.littleEndian).list(Math.min(entry.count, most), SIZE[entry.type]!, read);
  };
  return { values, value: (tag, otherwise) => values(tag, 1)[0] ?? otherwise, next };
}

// Pixels to the inch and which side is up, from the tags all of them share.
export function resolutionOf(directory: Directory): { dpi?: readonly [number, number]; orientation?: number } {
  const x = directory.value(0x011a, 0), y = directory.value(0x011b, 0), unit = directory.value(0x0128, 2), orientation = directory.value(0x0112, 1);
  const scale = unit === 3 ? 2.54 : 1;
  return {
    dpi: unit !== 1 && x > 0 && y > 0 && Number.isFinite(x + y) ? [x * scale, y * scale] : undefined,
    orientation: orientation > 1 && orientation <= 8 ? orientation : undefined,
  };
}
