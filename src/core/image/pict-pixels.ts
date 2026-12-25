// Bitmaps in QuickDraw pictures: of one bit, with a palette or with whole colors, packed row by row.
import type { Rgba } from '../color.ts';
import { cropRaster, createRaster, type Raster } from './raster.ts';
import type { Reader } from './reader.ts';
import { packBits } from './unpack.ts';

export type Box = readonly [left: number, top: number, right: number, bottom: number];
export const box = (reader: Reader): Box => {
  const top = reader.i16(), left = reader.i16(), bottom = reader.i16(), right = reader.i16();
  return [left, top, right, bottom];
};
export const color = (reader: Reader): Rgba => [reader.u16() >> 8, reader.u16() >> 8, reader.u16() >> 8, 1];

interface PixelMap {
  readonly stride: number;
  readonly bounds: Box;
  readonly depth: number;
  readonly planes: number;                 // of whole colors: 3, or 4 with an unused one before them
  readonly packing: number;
  readonly palette: readonly Rgba[];
}

const PIXEL_MAP = 0x8000;                  // in the length of a row: there is more than one bit to a pixel

function readMap(reader: Reader, direct: boolean, foreground: Rgba, background: Rgba): PixelMap {
  if (direct) reader.skip(4);
  const first = reader.u16(), bounds = box(reader), stride = first & 0x7fff;
  if (!(first & PIXEL_MAP)) return { stride, bounds, depth: 1, planes: 1, packing: 0, palette: [background, foreground] };
  const packing = reader.skip(2).u16(), depth = reader.skip(4 + 8 + 2).u16(), planes = reader.u16();
  reader.skip(2 + 12);
  if (direct) return { stride, bounds, depth, planes, packing, palette: [] };
  const byPlace = (reader.skip(4).u16() & 0x8000) !== 0, palette: Rgba[] = [];
  for (let i = 0, count = reader.u16() + 1; i < count; i++) palette[byPlace ? (reader.skip(2), i) : reader.u16() & 0xff] = color(reader);
  return { stride, bounds, depth, planes, packing, palette };
}

function readPixels(reader: Reader, { stride, bounds: [left, top, right, bottom], depth, planes, packing, palette }: PixelMap, canPack: boolean): Raster {
  const raster = createRaster(right - left, bottom - top, reader.left), { width, height, data } = raster;
  if (![1, 2, 4, 8, 16, 32].includes(depth)) throw new RangeError(`PICT with ${depth} bits`);
  const NO_PADDING = 2, UNPACKED = 1;
  const packed = canPack && stride >= 8 && packing !== UNPACKED && packing !== NO_PADDING, apart = packed && depth === 32;
  const length = apart ? width * planes : packing === NO_PADDING && depth === 32 ? width * 3 : stride, mask = (1 << depth) - 1;
  for (let y = 0, to = 0; y < height && reader.left > 0; y++) {
    const row = packed ? packBits(reader.bytes(Math.min(reader.left, stride > 250 ? reader.u16() : reader.u8())), length, depth === 16 ? 2 : 1) : reader.bytes(Math.min(length, reader.left));
    for (let x = 0; x < width; x++, to += 4) {
      data[to + 3] = 255;
      if (depth === 32) {
        const first = apart ? x + (planes - 3) * width : length === stride ? x * 4 + 1 : x * 3, step = apart ? width : 1;
        for (let i = 0; i < 3; i++) data[to + i] = row[first + i * step]!;
      } else if (depth === 16) {
        const value = (row[x * 2]! << 8) | row[x * 2 + 1]!;
        for (let i = 0; i < 3; i++) data[to + i] = Math.round((((value >> (10 - i * 5)) & 31) * 255) / 31);
      } else {
        const bit = x * depth, found = palette[(row[bit >> 3]! >> (8 - depth - (bit & 7))) & mask];
        if (found) for (let i = 0; i < 3; i++) data[to + i] = found[i]!;
      }
    }
  }
  return raster;
}

export interface Bits { readonly picture: Raster; readonly target: Box; readonly mode: number }

// The operand of CopyBits. `region` says if the shape of the part to show comes with it, which is read by `skip`.
export function readBits(reader: Reader, { packed, direct, region }: { packed: boolean; direct: boolean; region: boolean }, foreground: Rgba, background: Rgba, skip: (reader: Reader) => void): Bits {
  const map = readMap(reader, direct, foreground, background), source = box(reader), target = box(reader), mode = reader.u16();
  if (region) skip(reader);
  const whole = readPixels(reader, map, packed);
  return { picture: cropRaster(whole, source[0] - map.bounds[0], source[1] - map.bounds[1], source[2] - source[0], source[3] - source[1]), target, mode };
}

// A pattern of 8 by 8 pixels, and for color screens another one of any size or a single color.
export type Pattern = Uint8Array | Raster | Rgba;
export function readPixelPattern(reader: Reader, foreground: Rgba, background: Rgba): Pattern {
  const COLOR = 2, kind = reader.u16();
  reader.skip(8);
  if (kind === COLOR) return color(reader);
  const map = readMap(reader, false, foreground, background);
  return readPixels(reader, map, true);
}
