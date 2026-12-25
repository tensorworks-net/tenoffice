// Targa pictures, to pixels.
import { createRaster, type Raster } from './raster.ts';
import { Reader } from './reader.ts';

const INDEXED = 1, GRAY = 3, PACKED = 8;   // the picture's type is one of 1 (indexed), 2 (color), 3 (gray), with 8 added if it is packed
const FROM_RIGHT = 0x10, FROM_TOP = 0x20;

export function readTga(data: Uint8Array): Raster {
  const reader = new Reader(data), noteLength = reader.u8(), kind = reader.skip(1).u8() & 0x1f;
  const firstColor = reader.u16(), colors = reader.u16(), colorDepth = reader.u8();
  const width = reader.skip(4).u16(), height = reader.u16(), depth = reader.u8(), look = reader.u8();
  const raster = createRaster(width, height, data.length), { data: out } = raster, type = kind & 7;
  const colorSize = (colorDepth + 7) >> 3, size = (depth + 7) >> 3;
  reader.skip(noteLength);
  const palette = reader.bytes(Math.min(colors * colorSize, reader.left)), packed = (kind & PACKED) !== 0;
  if (type < INDEXED || type > GRAY || size < 1 || size > 4) throw new RangeError(`TGA of type ${kind}`);
  const alpha = (look & 15) > 0;

  const put = (from: Uint8Array, at: number, size: number, to: number): void => {
    if (at < 0 || at + size > from.length) return;
    if (size === 1) out[to] = out[to + 1] = out[to + 2] = from[at]!;
    else if (size === 2) {
      const value = from[at]! | (from[at + 1]! << 8);
      for (let i = 0; i < 3; i++) out[to + i] = Math.round((((value >> (10 - i * 5)) & 31) * 255) / 31);
    } else for (let i = 0; i < 3; i++) out[to + i] = from[at + 2 - i]!;
    out[to + 3] = size === 4 && alpha ? from[at + 3]! : 255;
  };

  let at = reader.at, count = 0, repeated = false;
  for (let i = 0; i < width * height && at + size <= data.length; i++) {
    if (packed && count === 0) {
      const head = data[at++]!;
      repeated = head >= 128;
      count = (head & 127) + 1;
    }
    const row = Math.floor(i / width), column = i % width;
    const to = ((look & FROM_TOP ? row : height - 1 - row) * width + (look & FROM_RIGHT ? width - 1 - column : column)) * 4;
    if (type === INDEXED) put(palette, ((size === 1 ? data[at]! : data[at]! | (data[at + 1]! << 8)) - firstColor) * colorSize, colorSize, to);
    else put(data, at, size, to);
    if (count > 0) count--;
    if (!repeated || count === 0) at += size;
  }
  // Many programs say that there is transparency and then leave it all at nothing.
  if (alpha && out.every((value, i) => (i & 3) !== 3 || value === 0)) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return raster;
}
