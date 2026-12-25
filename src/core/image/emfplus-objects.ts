// The objects of EMF+ recordings, [MS-EMFPLUS] 2.2: brushes, pens, paths, regions, pictures, fonts. They are read into
// what they are; `emfplus.ts` draws with them.
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import { IDENTITY, type Matrix, type PathCommand, type PathData } from '../paint/scene.ts';
import { unmultiply } from './dib.ts';
import { createRaster, type Raster } from './raster.ts';
import type { Reader } from './reader.ts';
import { sniff } from './sniff.ts';
import { average } from './triangles.ts';

export type Point = readonly [x: number, y: number];
export type RectF = readonly [x: number, y: number, width: number, height: number];

export type PlusObject = PlusBrush | PlusPen | PlusPath | PlusRegion | PlusImage | PlusFont | PlusFormat | PlusCap | { readonly type: 'attributes' };

export const color = (reader: Reader): Rgba => {
  const blue = reader.u8(), green = reader.u8(), red = reader.u8();
  return [red, green, blue, reader.u8() / 255];
};
export const matrix = (reader: Reader): Matrix => [reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32(), reader.f32()];
export const pointF = (reader: Reader): Point => [reader.f32(), reader.f32()];
export const rectF = (reader: Reader): RectF => [reader.f32(), reader.f32(), reader.f32(), reader.f32()];
const floats = (reader: Reader): number[] => reader.list(reader.u32(), 4, () => reader.f32());

// Points in one of three ways: floats, 16-bit integers, or the distance to the one before in one or two bytes.
export function points(reader: Reader, count: number, compressed: boolean, relative: boolean): Point[] {
  if (!relative) return compressed ? reader.list(count, 4, () => [reader.i16(), reader.i16()]) : reader.list(count, 8, pointF);
  const step = (): number => {
    const byte = reader.u8();
    return byte & 0x80 ? (((byte & 0x7f) << 8 | reader.u8()) << 17) >> 17 : (byte << 25) >> 25;
  };
  let x = 0, y = 0;
  return reader.list(count, 2, () => [x += step(), y += step()]);
}

// An object as it stands in its record. The version in front of each says nothing.
export function readObject(type: number, reader: Reader): PlusObject | undefined {
  return READERS[type]?.(reader.skip(4));
}
const READERS: Readonly<Record<number, (reader: Reader) => PlusObject>> = {
  1: readBrush, 2: readPen, 3: readPath, 4: readRegion, 5: readImage, 6: readFont, 7: readFormat, 8: () => ({ type: 'attributes' }), 9: readCap,
};

// ---- brushes ----

export interface Blend { readonly at: number; readonly color: Rgba }

export type PlusBrush =
  | { readonly type: 'solid'; readonly color: Rgba }
  | { readonly type: 'hatch'; readonly style: number; readonly fore: Rgba; readonly back: Rgba }
  | { readonly type: 'texture'; readonly image?: PlusImage; readonly wrap: number; readonly transform: Matrix }
  | { readonly type: 'linear'; readonly rect: RectF; readonly stops: readonly Blend[]; readonly wrap: number; readonly transform: Matrix }
  // From the edge of the boundary (0) to the center (1).
  // With several colors around it there is one for each corner.
  | {
    readonly type: 'path'; readonly center: Point; readonly boundary: PathData; readonly around: readonly Rgba[]; readonly stops: readonly Blend[];
    readonly focus: Point; readonly wrap: number; readonly transform: Matrix;
  };

const HAS = { path: 1, transform: 2, presetColors: 4, blend: 8, blendDown: 0x10, focus: 0x40 };

function readBrush(reader: Reader): PlusBrush {
  switch (reader.u32()) {
    case 0: return { type: 'solid', color: color(reader) };
    case 1: return { type: 'hatch', style: reader.u32(), fore: color(reader), back: color(reader) };
    case 2: {
      const flags = reader.u32(), wrap = reader.u32(), transform = flags & HAS.transform ? matrix(reader) : IDENTITY;
      return { type: 'texture', wrap, transform, image: reader.left > 8 ? readImage(reader.skip(4)) : undefined };
    }
    case 3: {
      const flags = reader.u32(), wrap = reader.u32(), inside = color(reader), center = pointF(reader);
      const around = reader.list(reader.u32(), 4, color);
      const boundary = flags & HAS.path ? readPath(reader.sub(reader.u32()).skip(4)).path : polygon(reader.list(reader.u32(), 8, pointF));
      const transform = flags & HAS.transform ? matrix(reader) : IDENTITY;
      const stops = readStops(reader, flags, average(around), inside);
      const focus: Point = flags & HAS.focus && reader.u32() === 2 ? pointF(reader) : [0, 0];
      return { type: 'path', center, boundary, around, stops, focus, wrap, transform };
    }
    case 4: {
      const flags = reader.u32(), wrap = reader.u32(), rect = rectF(reader), from = color(reader), to = color(reader);
      const transform = flags & HAS.transform ? matrix(reader.skip(8)) : (reader.skip(8), IDENTITY);
      return { type: 'linear', rect, wrap, transform, stops: readStops(reader, flags, from, to) };
    }
    default: throw new RangeError('Not a brush');
  }
}

function readStops(reader: Reader, flags: number, from: Rgba, to: Rgba): Blend[] {
  if (flags & HAS.presetColors) {
    const places = floats(reader);
    return reader.list(places.length, 4, color).map((color, i) => ({ at: places[i]!, color }));
  }
  if (flags & (HAS.blend | HAS.blendDown)) {
    const places = floats(reader);
    return reader.list(places.length, 4, () => reader.f32()).map((share, i) => ({ at: places[i]!, color: mix(from, to, share) }));
  }
  return [{ at: 0, color: from }, { at: 1, color: to }];
}

export const mix = (from: Rgba, to: Rgba, share: number): Rgba => from.map((value, i) => value + (to[i]! - value) * share) as unknown as Rgba;

export const polygon = (corners: readonly Point[]): PathCommand[] => (corners.length ? [...corners.map(([x, y], i): PathCommand => [i ? 'L' : 'M', x, y]), ['Z']] : []);

// ---- pens ----

export type PlusCap =
  | { readonly type: 'arrow'; readonly width: number; readonly height: number; readonly inset: number; readonly filled: boolean; readonly scale: number }
  | { readonly type: 'cap'; readonly fill?: PathData; readonly line?: PathData; readonly inset: number; readonly scale: number };

export interface PlusPen {
  readonly type: 'pen';
  readonly unit: number;
  readonly width: number;
  readonly brush: PlusBrush;
  readonly start: number | PlusCap;        // LineCap…
  readonly end: number | PlusCap;
  readonly join: number;
  readonly miterLimit: number;
  readonly dash?: readonly number[];       // in widths
  readonly dashCap: number;
  readonly dashOffset: number;
  readonly transform: Matrix;
}

const DASHES: Readonly<Record<number, readonly number[]>> = { 1: [3, 1], 2: [1, 1], 3: [3, 1, 1, 1], 4: [3, 1, 1, 1, 1, 1] };

function readPen(reader: Reader): PlusPen {
  const flags = reader.skip(4).u32(), unit = reader.u32(), width = reader.f32();
  // Each is there if its flag is set, in this order.
  const optional = <T>(flag: number, read: () => T, otherwise: T): T => (flags & flag ? read() : otherwise);
  const number = () => reader.f32(), integer = () => reader.u32();
  const transform = optional(0x1, () => matrix(reader), IDENTITY);
  const startCap = optional(0x2, integer, 0), endCap = optional(0x4, integer, 0);
  const join = optional(0x8, integer, 0), miterLimit = optional(0x10, number, 10), style = optional(0x20, integer, 0);
  const dashCap = optional(0x40, integer, 0), dashOffset = optional(0x80, number, 0);
  const custom = optional<readonly number[] | undefined>(0x100, () => floats(reader), undefined);
  optional(0x200, integer, 0);             // drawn inside of the path instead of over it
  optional(0x400, () => floats(reader), []);
  const cap = () => readCap(reader.sub(reader.u32()).skip(4));
  const start = optional<number | PlusCap>(0x800, cap, startCap), end = optional<number | PlusCap>(0x1000, cap, endCap);
  const dash = custom?.some((length) => length > 0) ? custom : DASHES[style];
  return { type: 'pen', unit, width, brush: readBrush(reader.skip(4)), start, end, join, miterLimit, dash, dashCap, dashOffset, transform };
}

function readCap(reader: Reader): PlusCap {
  if (reader.u32() === 1) {
    const width = reader.f32(), height = reader.f32(), inset = reader.f32(), filled = reader.u32() !== 0;
    return { type: 'arrow', width, height, inset, filled, scale: reader.skip(16).f32() };
  }
  const flags = reader.u32(), inset = reader.skip(4).f32(), scale = reader.skip(16).f32();
  reader.skip(16);
  const path = (flag: number) => (flags & flag ? readPath(reader.sub(reader.u32()).skip(4)).path : undefined);
  return { type: 'cap', fill: path(1), line: path(2), inset, scale };
}

// ---- paths and regions ----

export interface PlusPath {
  readonly type: 'outline';
  readonly path: PathData;
}

function readPath(reader: Reader): PlusPath {
  const COMPRESSED = 0x4000, RUNS = 0x1000, RELATIVE = 0x800;
  const count = reader.u32(), flags = reader.u32();
  const places = points(reader, count, (flags & COMPRESSED) !== 0, (flags & RELATIVE) !== 0);
  const types: number[] = [];
  if (flags & RUNS) {
    while (types.length < count) {
      const run = reader.u8() & 0x3f, type = reader.u8();
      if (!run) break;
      for (let i = 0; i < run; i++) types.push(type);
    }
  }
  return { type: 'outline', path: pathOf(places, flags & RUNS ? types : reader.bytes(count)) };
}

function pathOf(places: readonly Point[], types: ArrayLike<number>): PathCommand[] {
  const LINE = 1, CURVE = 3, CLOSES = 0x80;
  const path: PathCommand[] = [];
  for (let i = 0; i < places.length; i++) {
    const kind = types[i]! & 7;
    if (kind === CURVE && i + 2 < places.length) {
      path.push(['C', ...places[i]!, ...places[i + 1]!, ...places[i + 2]!]);
      i += 2;
    } else path.push([kind === LINE && path.length ? 'L' : 'M', ...places[i]!]);
    if (types[i]! & CLOSES) path.push(['Z']);
  }
  return path;
}

export type PlusRegion =
  | { readonly type: 'everything' | 'nothing' }
  | { readonly type: 'inside'; readonly path: PathData }
  | { readonly type: 'combined'; readonly mode: number; readonly left: PlusRegion; readonly right: PlusRegion }; // CombineMode…

function readRegion(reader: Reader): PlusRegion {
  let left = reader.u32() + 1;             // nodes: a limit to how deep it can go
  const COMBINE: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
  const node = (depth: number): PlusRegion => {
    if (left-- <= 0 || depth > 500) throw new RangeError('A region without end');
    const type = reader.u32(), mode = COMBINE[type];
    if (mode) return { type: 'combined', mode, left: node(depth + 1), right: node(depth + 1) };
    switch (type) {
      case 0x10000000: return { type: 'inside', path: rectanglePath(rectF(reader)) };
      case 0x10000001: return { type: 'inside', path: readPath(reader.sub(reader.u32()).skip(4)).path };
      case 0x10000002: return { type: 'nothing' };
      default: return { type: 'everything' };
    }
  };
  return node(0);
}

export const rectanglePath = ([x, y, width, height]: RectF): PathCommand[] => [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];

// ---- pictures ----

export type PlusImage =
  | { readonly type: 'image'; readonly width: number; readonly height: number; readonly picture: Raster | Media }
  | { readonly type: 'metafile'; readonly data: Uint8Array };

function readImage(reader: Reader): PlusImage {
  const kind = reader.u32();
  if (kind === 2) {
    reader.skip(4);
    return { type: 'metafile', data: reader.bytes(Math.min(reader.u32(), reader.left)) };
  }
  if (kind !== 1) throw new RangeError('Not a picture');
  const width = reader.i32(), height = reader.i32(), stride = reader.i32(), format = reader.u32(), compressed = reader.u32() === 1;
  if (compressed) {
    const data = reader.bytes(reader.left), info = sniff(data);
    if (!info) throw new RangeError('Not a picture');
    return { type: 'image', width: info.width || width, height: info.height || height, picture: { type: info.type, data } };
  }
  return { type: 'image', width, height, picture: pixels(reader, width, height, stride, format) };
}

const INDEXED = 0x10000, ALPHA = 0x40000, PREMULTIPLIED = 0x80000; // flags of a pixel format; its bits a pixel are the second byte
const RGB555 = 5, RGB565 = 6, ARGB1555 = 7;                        // and its first byte counts the formats

function pixels(reader: Reader, width: number, height: number, stride: number, format: number): Raster {
  const depth = (format >> 8) & 255;
  const palette = format & INDEXED ? reader.skip(4).list(reader.u32(), 4, color) : [];
  const raster = createRaster(width, height, reader.left), { data } = raster, bits = reader.bytes(reader.left);
  const put = format & INDEXED ? indexed(data, bits, depth, palette) : depth === 16 ? packed(data, bits, format & 255) : depth > 32 ? deep(data, bits, format) : plain(data, bits, format);
  for (let y = 0, to = 0; y < height; y++) {
    const row = stride < 0 ? (height - 1 - y) * -stride : y * stride;
    for (let x = 0; x < width; x++, to += 4) put(to, row + ((x * depth) >> 3), x);
  }
  if (format & PREMULTIPLIED) unmultiply(data);
  return raster;
}

// Each of these makes what puts one pixel to its place. What lies beyond the end of the file is 0.
type Put = (to: number, at: number, x: number) => void;

function indexed(data: Uint8Array, bits: Uint8Array, depth: number, palette: readonly Rgba[]): Put {
  const mask = (1 << depth) - 1, colors = palette.map(([red, green, blue, alpha]) => [red, green, blue, alpha * 255]);
  return (to, at, x) => {
    const found = colors[((bits[at] ?? 0) >> (8 - depth - ((x * depth) & 7))) & mask];
    if (found) data.set(found, to);
  };
}

function packed(data: Uint8Array, bits: Uint8Array, kind: number): Put {
  const five = (value: number): number => ((value & 31) * 255) / 31;
  return (to, at) => {
    const value = (bits[at] ?? 0) | (bits[at + 1]! << 8);
    if (kind === RGB565) { data[to] = five(value >> 11); data[to + 1] = (((value >> 5) & 63) * 255) / 63; data[to + 2] = five(value); }
    else if (kind === RGB555 || kind === ARGB1555) { data[to] = five(value >> 10); data[to + 1] = five(value >> 5); data[to + 2] = five(value); }
    else data[to] = data[to + 1] = data[to + 2] = value >> 8;
    data[to + 3] = kind === ARGB1555 && !(value & 0x8000) ? 0 : 255;
  };
}

// 16 bits for each value, of which 13 count up to white, without gamma.
function deep(data: Uint8Array, bits: Uint8Array, format: number): Put {
  const value = (at: number): number => (bits[at]! | (bits[at + 1]! << 8)) / 8192;
  return (to, at) => {
    data[to] = linear(value(at + 4)); data[to + 1] = linear(value(at + 2)); data[to + 2] = linear(value(at));
    data[to + 3] = format & ALPHA ? value(at + 6) * 255 : 255;
  };
}

const plain = (data: Uint8Array, bits: Uint8Array, format: number): Put => (to, at) => {
  data[to] = bits[at + 2]!; data[to + 1] = bits[at + 1]!; data[to + 2] = bits[at]!;
  data[to + 3] = format & ALPHA ? bits[at + 3]! : 255;
};

const linear = (value: number): number => 255 * Math.min(1, Math.max(0, value)) ** (1 / 2.2);

// ---- text ----

export interface PlusFont {
  readonly type: 'font';
  readonly family: string;
  readonly size: number;
  readonly unit: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
}

function readFont(reader: Reader): PlusFont {
  const size = reader.f32(), unit = reader.u32(), style = reader.u32();
  const family = utf16(reader.skip(4), reader.u32());
  return { type: 'font', family, size, unit, bold: (style & 1) > 0, italic: (style & 2) > 0, underline: (style & 4) > 0, strike: (style & 8) > 0 };
}

export const utf16 = (reader: Reader, length: number): string => new TextDecoder('utf-16le').decode(reader.bytes(length * 2));

export interface PlusFormat {
  readonly type: 'format';
  readonly rtl: boolean;
  readonly vertical: boolean;
  readonly wrap: boolean;
  readonly align: number;                  // 0 near, 1 center, 2 far
  readonly lineAlign: number;
  readonly hotkey: number;                 // 0: '&' is a letter, 1: underlines the next, 2: is left out
  readonly leading: number;                // the margin at the start of a line, in font sizes
  readonly trailing: number;
  readonly tracking: number;               // how wide characters are, of what the font says
}

function readFormat(reader: Reader): PlusFormat {
  const flags = reader.u32(), align = reader.skip(4).u32(), lineAlign = reader.u32();
  const hotkey = reader.skip(12).u32(), leading = reader.f32(), trailing = reader.f32(), tracking = reader.f32() || 1;
  return { type: 'format', rtl: (flags & 1) > 0, vertical: (flags & 2) > 0, wrap: !(flags & 0x1000), align, lineAlign, hotkey, leading, trailing, tracking };
}
