// What the records of StarView metafiles are made of: polygons, regions, fonts, gradients, bitmaps.
import type { Rgba } from '../color.ts';
import { concat } from '../package/bytes.ts';
import { decodeText } from '../package/codepage.ts';
import { unzlib } from '../package/inflate.ts';
import { rectPath, rotation, type GradientStop, type Item, type Paint, type PathCommand, type PathData, type Rect, type Stroke } from '../paint/scene.ts';
import { readBmp } from './dib.ts';
import type { LogFont } from './gdi-tools.ts';
import { checkSize, type Raster } from './raster.ts';
import type { Reader } from './reader.ts';
import { versioned } from './svm-header.ts';

// ---- numbers and text ----

// 0xTTRRGGBB. Nothing for what is wholly transparent.
export function readColor(reader: Reader): Rgba | undefined {
  const value = reader.u32(), alpha = 1 - (value >>> 24) / 255;
  return alpha ? [(value >> 16) & 255, (value >> 8) & 255, value & 255, alpha] : undefined;
}

// Inside of gradients and hatches: the number of a usual color, or three numbers of 16 bits.
const NAMED: readonly Rgba[] = [
  [0, 0, 0, 1], [0, 0, 128, 1], [0, 128, 0, 1], [0, 128, 128, 1], [128, 0, 0, 1], [128, 0, 128, 1], [128, 128, 0, 1], [128, 128, 128, 1], [192, 192, 192, 1],
  [0, 0, 255, 1], [0, 255, 0, 1], [0, 255, 255, 1], [255, 0, 0, 1], [255, 0, 255, 1], [255, 255, 0, 1], [255, 255, 255, 1],
];
function readNamedColor(reader: Reader): Rgba {
  const name = reader.u16();
  return name & 0x8000 ? [reader.u16() >> 8, reader.u16() >> 8, reader.u16() >> 8, 1] : NAMED[name] ?? NAMED[0]!;
}

const UTF8 = 76, UNICODE = 0xffff;
const utf16 = (reader: Reader, length: number): string => decodeText(reader.bytes(length * 2), 1200);

// Text in the font's character set, which counts only if there is no Unicode after it.
export function readText(reader: Reader, charset = 0): string {
  if (charset === UNICODE) return utf16(reader, reader.u32());
  return decodeText(reader.bytes(reader.u16()), charset === UTF8 ? 65001 : 1252);
}
export const readUnicode = (reader: Reader): string => utf16(reader, reader.u16());

// ---- shapes ----

const CONTROL = 2;                         // among the kinds of points: they pull a curve

function figure(points: readonly (readonly [number, number])[], kinds?: Uint8Array): PathCommand[] {
  const path: PathCommand[] = [];
  for (let i = 0; i < points.length; i++) {
    const [first, second, end = points[0]!] = points.slice(i, i + 3);
    if (path.length && kinds?.[i] === CONTROL && second) {
      path.push(['C', ...first!, ...second, ...end]);
      i += 2;
    } else path.push([path.length ? 'L' : 'M', ...first!]);
  }
  return path;
}

const readPoints = (reader: Reader) => reader.list(reader.u16(), 8, () => [reader.i32(), reader.i32()] as const);

function readCurve(from: Reader): PathCommand[] {
  const { reader } = versioned(from), points = readPoints(reader);
  return figure(points, reader.u8() ? reader.bytes(points.length) : undefined);
}

// First with straight lines, for programs that know no better, and then with curves if it has some.
export function readPolygon(reader: Reader, hasCurves: () => boolean): PathCommand[] {
  const points = readPoints(reader);
  return hasCurves() ? readCurve(reader) : figure(points);
}

export function readPolygons(reader: Reader, version = 1): PathCommand[] {
  const figures = reader.list(reader.u16(), 2, () => figure(readPoints(reader))).filter(({ length }) => length);
  if (version > 1) {
    for (let count = reader.u16(); count > 0; count--) {
      const index = reader.u16(), curve = readCurve(reader);
      if (figures[index]) figures[index] = curve;
    }
  }
  return figures.flatMap(closed);
}

export const closed = (path: PathCommand[]): PathCommand[] => (path.length ? [...path, ['Z']] : path);

// Where one may draw, as rows of rectangles or as polygons. Nothing if that is everywhere.
export function readRegion(from: Reader): PathData | undefined {
  const NOWHERE = 1, BAND = 0, PIECE = 1;
  const { version, reader } = versioned(from), type = reader.skip(2).u16();
  if (type <= NOWHERE) return type === NOWHERE ? [] : undefined;
  const path: PathCommand[] = [];
  let top = 0, bottom = 0;
  for (let entry = reader.u16(); entry <= PIECE; entry = reader.u16()) {
    const start = reader.i32(), end = reader.i32();
    if (entry === BAND) [top, bottom] = [start, end];
    else path.push(...rectPath({ x: start, y: top, width: end - start, height: bottom - top }));
  }
  return version > 1 && reader.u8() ? readPolygons(reader) : path;
}

// ---- lines and fonts ----

export type Line = Omit<Stroke, 'paint'>;

// Nothing if there is to be no line.
export function readLine(from: Reader): Line | undefined {
  const NONE = 0, DASHED = 2;
  const { version, reader } = versioned(from), style = reader.u16(), width = reader.i32();
  if (style === NONE) return undefined;
  const [dashes, dash, dots, dot, gap] = version > 1 ? [reader.u16(), reader.i32(), reader.u16(), reader.i32(), reader.i32()] : [0, 0, 0, 0, 0];
  const join = version > 2 ? reader.u16() : 3, cap = version > 3 ? reader.u16() : 0;
  const pattern = [...Array<number>(Math.min(dashes, 100)).fill(dash), ...Array<number>(Math.min(dots, 100)).fill(dot)].flatMap((length) => [length, gap]);
  return {
    width, cap: (['butt', 'round', 'square'] as const)[cap], join: (['bevel', 'bevel', 'miter', 'round'] as const)[join],
    ...(style === DASHED && pattern.some((length) => length > 0) && { dash: pattern.map((length) => Math.max(0, length)) }),
  };
}

export interface SvmFont extends LogFont {
  readonly charset: number;
  readonly stretch?: number;               // how much wider than designed, if the file says so itself
}

export function readFont(from: Reader): SvmFont {
  const { version, reader } = versioned(from), SEMIBOLD = 7, UNKNOWN = 3;
  const family = readText(reader), style = readText(reader), width = reader.i32(), height = reader.i32();
  const [charset, , , weight, underline, strike, italic] = reader.list(9, 2, () => reader.u16()) as [number, number, number, number, number, number, number];
  const angle = reader.i16() / 10;
  if (version > 1) reader.skip(4 + 6);
  const scaling = version > 3 ? reader.skip(2).i32() : 0;
  // Files from Windows give the width of the average letter, those from elsewhere what it is to the height.
  const stretch = height && (scaling || (charset === UNICODE || width === height ? width : 0)) / height;
  return {
    type: 'font', family: family.split(';')[0]!.trim() || 'Arial', height: -Math.abs(height), width, angle, charset, ...(stretch > 0 && { stretch }),
    bold: weight >= SEMIBOLD || /bold/i.test(style), italic: italic > 0 && italic < UNKNOWN, underline: underline > 0, strike: strike > 0,
  };
}

// ---- gradients ----

export type Gradient = (bounds: Rect) => Paint;

const LINEAR = 0, AXIAL = 1, RADIAL = 2, ELLIPTICAL = 3; // and SQUARE, RECTANGLE
const share = (value: number): number => Math.min(value, 100) / 100;

export function readGradient(from: Reader): Gradient {
  const { reader } = versioned(from), style = reader.u16(), colors = [readNamedColor(reader), readNamedColor(reader)];
  const angle = (reader.u16() / 10) * (Math.PI / 180), border = share(reader.u16()), x = share(reader.u16()), y = share(reader.u16());
  const [start, end] = colors.map(([red, green, blue]): Rgba => { const bright = share(reader.u16()); return [red * bright, green * bright, blue * bright, 1]; }) as [Rgba, Rgba];
  // From the middle, which has the last color, to the outside.
  const outwards: GradientStop[] = [{ at: 0, color: end }, { at: 1 - border, color: start }];
  return ({ x: left, y: top, width, height }) => {
    if (style === LINEAR || style === AXIAL) {
      const across = Math.sin(angle), down = Math.cos(angle), half = (Math.abs(width * across) + Math.abs(height * down)) / 2;
      const middle = [left + width / 2, top + height / 2] as const;
      const at = (side: number) => [middle[0] + side * across * half, middle[1] + side * down * half] as const;
      const stops = style === LINEAR ? [{ at: border, color: start }, { at: 1, color: end }]
        : [{ at: border / 2, color: end }, { at: 0.5, color: start }, { at: 1 - border / 2, color: end }];
      return { type: 'linear', from: at(-1), to: at(1), stops };
    }
    const center = [left + width * x, top + height * y] as const;
    if (style === RADIAL) return { type: 'radial', center, radius: Math.hypot(width, height) / 2, stops: outwards };
    if (style === ELLIPTICAL) {
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)], across = width * Math.SQRT1_2, down = height * Math.SQRT1_2;
      return { type: 'radial', center: [0, 0], radius: 1, transform: [across * cos, -across * sin, down * sin, down * cos, ...center], stops: outwards };
    }
    return { type: 'box', bounds: { x: center[0] - width / 2, y: center[1] - height / 2, width, height }, focus: { x: center[0], y: center[1], width: 0, height: 0 }, stops: outwards };
  };
}

// Lines at one, two or three angles. `scale` is that of the units.
export function readHatch(from: Reader, scale: number): Paint {
  const { reader } = versioned(from), style = reader.u16(), color = readNamedColor(reader), distance = Math.max(1, reader.i32() * scale), angle = reader.i16() / 10;
  const lines: PathCommand[][] = [[['M', 0, 0], ['L', distance, 0]], [['M', 0, 0], ['L', 0, distance]], [['M', 0, 0], ['L', distance, distance]]];
  const tile = lines.slice(0, style + 1).map((path): Item => ({ type: 'path', path, stroke: { paint: { type: 'solid', color }, width: 0 } }));
  return { type: 'pattern', tile, width: distance, height: distance, transform: rotation(-angle) };
}

// ---- bitmaps ----

const FILE_HEADER = 14, COMPRESSED = 0x01004453, MOST_COLORS = 256 * 4;

// To be told how many pixels there will be before they are decoded; throws if they are too many.
type Spend = (pixels: number) => void;

// A BMP file, only that its colors and pixels may be compressed in a way of their own.
export function readBitmap(reader: Reader, spend: Spend): Raster {
  const { data, at } = reader;
  const bits = reader.skip(10).u32(), header = reader.u32(), width = reader.i32(), height = reader.i32(), depth = reader.skip(2).u16(), compression = reader.u32();
  checkSize(width, Math.abs(height));
  spend(width * Math.abs(height));
  let file: Uint8Array;
  if (compression === COMPRESSED) {
    reader.at = at + FILE_HEADER + header;
    const packed = reader.u32(), size = reader.u32(), original = reader.u32();
    file = concat([data.subarray(at, at + FILE_HEADER + header), unzlib(reader.bytes(packed), Math.min(size, MOST_COLORS + (width + 1) * Math.abs(height) * 4))]);
    new DataView(file.buffer).setUint32(FILE_HEADER + 16, original, true);
  } else {
    const size = reader.u32() || Math.ceil((width * depth) / 32) * 4 * Math.abs(height);
    file = data.subarray(at, Math.min(reader.end, at + bits + size));
    reader.at = at + file.length;
  }
  const pixels = readBmp(file).decode();
  if (pixels instanceof Uint8Array) throw new RangeError('A file inside of a bitmap');
  return pixels;
}

// One that may have holes: a second bitmap tells how transparent each pixel is, or one color stands for the holes.
export function readBitmapWithHoles(reader: Reader, spend: Spend): Raster {
  const COLOR = 1, MASK = 2;
  const raster = readBitmap(reader, spend), { data, width, height } = raster, after = reader.at;
  if (reader.left < 9 || reader.u32() !== 0x25091962 || reader.u32() !== 0xacb20201) {
    reader.at = after;
    return raster;
  }
  const kind = reader.u8();
  if (kind === MASK) {
    const mask = readBitmap(reader, spend);
    for (let y = 0, at = 3; y < height; y++) {
      const row = Math.floor((y * mask.height) / height) * mask.width;
      for (let x = 0; x < width; x++, at += 4) data[at] = 255 - mask.data[(row + Math.floor((x * mask.width) / width)) * 4]!;
    }
  } else if (kind === COLOR) {
    const [red, green, blue] = readNamedColor(reader);
    for (let at = 0; at < data.length; at += 4) if (data[at] === red && data[at + 1] === green && data[at + 2] === blue) data[at + 3] = 0;
  }
  return raster;
}
