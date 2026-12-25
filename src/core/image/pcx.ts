// PCX pictures of PC Paintbrush, to pixels.
import { createRaster, type Raster } from './raster.ts';
import { Reader } from './reader.ts';

// What a graphics card showed if a program did not choose, for files that do not say either.
const DEFAULT = [0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa, 0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff]
  .flatMap((color) => [color >> 16, (color >> 8) & 255, color & 255]);
const HEADER = 128, NO_PALETTE = 3, PALETTE_MARK = 12, PALETTE_SIZE = 768;

export function readPcx(data: Uint8Array): Raster {
  const reader = new Reader(data), version = reader.skip(1).u8(), packed = reader.u8() === 1, depth = reader.u8();
  const [left, top, right, bottom] = reader.list(4, 2, () => reader.u16()) as [number, number, number, number];
  const planes = data[65]!, stride = reader.seek(66).u16(), raster = createRaster(right - left + 1, bottom - top + 1, data.length), { width, height, data: out } = raster;
  // Planes of single bits make up the number of a color, planes of bytes are its parts.
  const parts = depth === 8 && planes >= 3;
  if (![1, 2, 4, 8].includes(depth) || (depth > 1 && planes > 1 && !parts)) throw new RangeError(`PCX with ${planes} planes of ${depth} bits`);
  const palette = paletteOf(data, version, depth * planes), mask = (1 << depth) - 1, line = new Uint8Array(stride * planes);

  let at = HEADER, count = 0, value = 0;
  for (let y = 0, to = 0; y < height && at < data.length; y++) {
    for (let i = 0; i < line.length; i++, count--) {
      if (count <= 0) {
        value = data[at++] ?? 0;
        count = 1;
        if (packed && value >= 0xc0) {
          count = value & 63;
          value = data[at++] ?? 0;
          if (!count) { i--; continue; }
        }
      }
      line[i] = value;
    }
    for (let x = 0; x < width; x++, to += 4) {
      out[to + 3] = parts && planes === 4 ? line[stride * 3 + x]! : 255;
      if (parts) for (let i = 0; i < 3; i++) out[to + i] = line[stride * i + x]!;
      else {
        const bit = x * depth, shift = 8 - depth - (bit & 7);
        let index = 0;
        for (let plane = 0; plane < planes; plane++) index |= ((line[stride * plane + (bit >> 3)]! >> shift) & mask) << (plane * depth);
        for (let i = 0; i < 3; i++) out[to + i] = palette[index * 3 + i] ?? 0;
      }
    }
  }
  return raster;
}

function paletteOf(data: Uint8Array, version: number, bits: number): ArrayLike<number> {
  if (bits === 1) return [0, 0, 0, 255, 255, 255];
  if (bits < 8) return version === NO_PALETTE ? DEFAULT : data.subarray(16, 16 + 48);
  const at = data.length - PALETTE_SIZE;
  return data[at - 1] === PALETTE_MARK ? data.subarray(at) : Array.from({ length: PALETTE_SIZE }, (_, i) => Math.floor(i / 3));
}
