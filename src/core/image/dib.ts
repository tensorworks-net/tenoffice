// Windows bitmaps: files (.bmp), and the device independent bitmaps without the file's header that metafiles and binary
// documents hold. See [MS-WMF] 2.2.2.9 for the format.
import { createRaster, type Raster } from './raster.ts';
import { Reader } from './reader.ts';

const RGB = 0, RLE8 = 1, RLE4 = 2, BITFIELDS = 3, JPEG = 4, PNG = 5, ALPHA_BITFIELDS = 6;
const FILE_HEADER = 14;

export type Color = readonly [red: number, green: number, blue: number];

export const BLACK_AND_WHITE: readonly [Color, Color] = [[0, 0, 0], [255, 255, 255]];

export interface DibOptions {
  readonly palette?: readonly Color[];     // what the numbers in the color table refer to, where they do
  readonly mono?: readonly [Color, Color]; // what 0 and 1 stand for, whatever the color table says
  readonly tableless?: boolean;            // there is no color table
  readonly alpha?: boolean;                // the fourth byte of 32 bits is alpha, and multiplied in
  readonly rows?: number;                  // that are there, if not all that the header announces
}

export interface Dib {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly topDown: boolean;               // which way the rows go; it matters to those who take a part of them
  readonly dpi?: readonly [number, number];
  readonly end: number;                    // where the header, with its colors, ends
  decode(): Raster | Uint8Array;           // or the PNG or JPEG file it contains
}

export const isBmp = (data: Uint8Array): boolean => data[0] === 0x42 && data[1] === 0x4d && data.length > FILE_HEADER + 12;

// Only the header, for `sniff`; the bits are looked at when it is decoded.
export function readBmp(data: Uint8Array, options?: DibOptions): Dib {
  const bits = new Reader(data, 10).u32();
  const dib = readDib(data.subarray(FILE_HEADER), undefined, options);
  // Some writers leave the offset out, or let it point into the header. Into the color table is fine: then that is shorter.
  const least = dib.depth > 8 ? FILE_HEADER + dib.end : FILE_HEADER + 1;
  return bits >= least && bits < data.length ? readDib(data.subarray(FILE_HEADER), data.subarray(bits), options) : dib;
}

// `bits` are where the header ends if they are not given.
export function readDib(data: Uint8Array, bits?: Uint8Array, options: DibOptions = {}): Dib {
  const reader = new Reader(data);
  const size = reader.u32();
  const core = size === 12;
  if (!core && size < 16) throw new RangeError('Not a bitmap');
  const width = core ? reader.u16() : reader.i32(), signedHeight = core ? reader.i16() : reader.i32();
  const depth = reader.skip(2).u16();
  const compression = core ? RGB : reader.u32();
  const field = (at: number): number => (size >= at + 4 ? new Reader(data, at).u32() : 0);
  const [perMeterX, perMeterY, used] = [field(24), field(28), field(32)];
  let at = size;

  let masks: readonly number[] = depth === 16 ? [0x7c00, 0x03e0, 0x001f, 0] : [0xff0000, 0xff00, 0xff, 0];
  if (compression === BITFIELDS || compression === ALPHA_BITFIELDS) {
    const count = size >= 56 || compression === ALPHA_BITFIELDS ? 4 : 3;
    const from = new Reader(data, 40);
    masks = Array.from({ length: 4 }, (_, i) => (i < count && from.left >= 4 ? from.u32() : 0));
    if (size === 40) at += count * 4;
  }

  const table: Color[] = [];
  const entries = !depth ? 0 : depth <= 8 ? Math.min(used || 1 << depth, 256) : compression === RGB || used <= 256 ? used : 0;
  if (!options.tableless) {
    const colors = new Reader(data, Math.min(at, data.length)), step = options.palette ? 2 : core ? 3 : 4;
    for (let i = 0; i < entries && colors.left >= step; i++) {
      if (options.palette) { table.push(options.palette[colors.u16()] ?? [0, 0, 0]); continue; }
      const blue = colors.u8(), green = colors.u8(), red = colors.u8();
      if (!core) colors.skip(1);
      table.push([red, green, blue]);
    }
    at += entries * step;
  }
  if (options.mono && depth === 1) table.splice(0, 2, ...options.mono);

  const height = options.rows ?? Math.abs(signedHeight);
  const body = bits ?? data.subarray(Math.min(at, data.length));
  return {
    width,
    height,
    depth,
    topDown: signedHeight < 0,
    dpi: perMeterX && perMeterY && perMeterX < 1e6 && perMeterY < 1e6 ? [perMeterX * 0.0254, perMeterY * 0.0254] : undefined,
    end: at,
    decode() {
      if (compression === JPEG || compression === PNG) return body;
      const raster = createRaster(width, height, body.length);
      const topDown = signedHeight < 0;
      if (compression === RLE8 || compression === RLE4) runs(raster, body, compression === RLE4, table);
      else if (depth === 1 || depth === 2 || depth === 4 || depth === 8) indexed(raster, body, depth, table, topDown);
      else if (depth === 24) triples(raster, body, topDown);
      else if (depth === 16 || depth === 32) packed(raster, body, depth, masks, topDown, options.alpha);
      else throw new RangeError(`A bitmap of ${depth} bits`);
      return raster;
    },
  };
}

// Rows are padded to four bytes and go from the bottom up, unless the height was negative. What is missing at the end
// stays transparent.
function eachRow({ width, height }: Raster, bits: Uint8Array, depth: number, topDown: boolean, paint: (from: number, to: number, y: number) => void): void {
  const stride = Math.ceil((width * depth) / 32) * 4;
  for (let row = 0; row < height && (row + 1) * stride <= bits.length + 3; row++) {
    paint(row * stride, (topDown ? row : height - 1 - row) * width * 4, row);
  }
}

function indexed(raster: Raster, bits: Uint8Array, depth: number, table: readonly Color[], topDown: boolean): void {
  const { width, data } = raster, mask = (1 << depth) - 1;
  const colors = flat(table, 1 << depth);
  eachRow(raster, bits, depth, topDown, (from, to) => {
    for (let x = 0; x < width; x++, to += 4) {
      const bit = x * depth;
      const color = ((bits[from + (bit >> 3)]! >> (8 - depth - (bit & 7))) & mask) * 3;
      data[to] = colors[color]!;
      data[to + 1] = colors[color + 1]!;
      data[to + 2] = colors[color + 2]!;
      data[to + 3] = 255;
    }
  });
}

const flat = (table: readonly Color[], length: number): Uint8Array => {
  const bytes = new Uint8Array(length * 3);
  bytes.set(table.slice(0, length).flat());
  return bytes;
};

function triples(raster: Raster, bits: Uint8Array, topDown: boolean): void {
  const { width, data } = raster;
  eachRow(raster, bits, 24, topDown, (from, to) => {
    for (let x = 0; x < width; x++, from += 3, to += 4) {
      data[to] = bits[from + 2]!;
      data[to + 1] = bits[from + 1]!;
      data[to + 2] = bits[from]!;
      data[to + 3] = 255;
    }
  });
}

function packed(raster: Raster, bits: Uint8Array, depth: 16 | 32, masks: readonly number[], topDown: boolean, premultiplied?: boolean): void {
  const { width, data } = raster, bytes = depth / 8;
  const [red, green, blue, alpha] = [...masks.slice(0, 3), premultiplied && depth === 32 ? 0xff000000 : masks[3]!].map(unpacker);
  let seen = 0; // of alpha: files that promise it and have none are opaque
  eachRow(raster, bits, depth, topDown, (from, to) => {
    for (let x = 0; x < width; x++, from += bytes, to += 4) {
      const value = bytes === 2 ? bits[from]! | (bits[from + 1]! << 8) : bits[from]! | (bits[from + 1]! << 8) | (bits[from + 2]! << 16) | (bits[from + 3]! << 24);
      data[to] = red!(value);
      data[to + 1] = green!(value);
      data[to + 2] = blue!(value);
      seen |= data[to + 3] = alpha!(value);
    }
  });
  if (!seen) for (let at = 3; at < data.length; at += 4) data[at] = 255;
  else if (premultiplied) unmultiply(data);
}

// Takes the bits of a mask out of a value and scales them to a byte.
function unpacker(mask: number): (value: number) => number {
  if (!mask) return () => 0;
  const shift = 31 - Math.clz32(mask & -mask), most = mask >>> shift;
  return most === 255 ? (value) => (value >>> shift) & 255 : (value) => Math.round((((value & mask) >>> shift) * 255) / most);
}

export function unmultiply(data: Uint8Array): void {
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha === 0 || alpha === 255) continue;
    for (let i = at; i < at + 3; i++) data[i] = Math.min(255, Math.round((data[i]! * 255) / alpha));
  }
}

// Run lengths: a count and a color, or a zero and what to do: end the row (0) or the picture (1), move (2), or take that
// many pixels as they are, padded to two bytes. What is skipped stays transparent.
function runs({ width, height, data }: Raster, bits: Uint8Array, nibbles: boolean, table: readonly Color[]): void {
  const colors = flat(table, 256);
  const reader = new Reader(bits);
  let x = 0, y = height - 1;
  const paint = (index: number): void => {
    if (x < width && y >= 0) {
      const to = (y * width + x) * 4;
      data[to] = colors[index * 3]!;
      data[to + 1] = colors[index * 3 + 1]!;
      data[to + 2] = colors[index * 3 + 2]!;
      data[to + 3] = 255;
    }
    x++;
  };
  while (reader.left >= 2 && y >= 0) {
    const count = reader.u8(), value = reader.u8();
    if (count) for (let i = 0; i < count; i++) paint(nibbles ? (i % 2 ? value & 15 : value >> 4) : value);
    else if (value === 0) { x = 0; y--; }
    else if (value === 1) return;
    else if (value === 2) { if (reader.left < 2) return; x += reader.u8(); y -= reader.u8(); }
    else {
      const length = nibbles ? Math.ceil(value / 2) : value;
      if (length > reader.left) return;
      const pixels = reader.bytes(length);
      for (let i = 0; i < value; i++) paint(nibbles ? (i % 2 ? pixels[i >> 1]! & 15 : pixels[i >> 1]! >> 4) : pixels[i]!);
      if (length % 2 && reader.left) reader.skip(1);
    }
  }
}
