// JPEG XR pictures (ITU-T T.832), which Office calls "HD Photo" and keeps the originals of corrected pictures as. Written from the
// standard; every kind of picture in it can be read, those with more than 8 bits come out with 8.
import { createRaster, turnRaster, type Raster } from '../raster.ts';
import { readDirectory } from '../tiff-directory.ts';
import { BitReader } from './bits.ts';
import { COLOR_420, COLOR_422, GRAY } from './format.ts';
import { readHeader, type Header, type Plane } from './header.ts';
import { readPlanes, type Component } from './planes.ts';

const TURN = 0xbc02, FORMAT = 0xbc01, PICTURE = 0xbcc0, ALPHA = 0xbcc2;
const ORIENTATIONS = [1, 4, 2, 3, 6, 7, 5, 8]; // as EXIF has them
const MULTIPLIED = new Set([0x10, 0x17, 0x1a]); // the kinds of pixels whose colors are multiplied with the transparency, by the end of their id

export function readJxr(data: Uint8Array): Raster {
  const directory = readDirectory(data), kind = directory.values(FORMAT)[15] ?? 0;
  const { header, planes } = readPicture(data, directory.value(PICTURE, 0)), { width, height } = header;
  const raster = createRaster(width, height), alphaAt = directory.value(ALPHA, 0);
  const bytes = toBytes(header, header.planes[0]!, planes[0]!);
  const apart = alphaAt ? readPicture(data, alphaAt) : undefined, alpha = apart?.planes[0] ?? planes[1];
  const opacity = alpha && toBytes({ ...(apart?.header ?? header), color: Y }, (apart?.header ?? header).planes[apart ? 0 : 1]!, alpha)[0]!;
  const [red, green = red, blue = red] = bytes;
  for (let i = 0; i < width * height; i++) {
    const over = opacity ? opacity[i]! : 255, share = MULTIPLIED.has(kind) && over ? 255 / over : 1;
    raster.data[4 * i] = Math.min(255, red![i]! * share);
    raster.data[4 * i + 1] = Math.min(255, green![i]! * share);
    raster.data[4 * i + 2] = Math.min(255, blue![i]! * share);
    raster.data[4 * i + 3] = over;
  }
  return turnRaster(raster, ORIENTATIONS[directory.value(TURN, 0)] ?? 1);
}

function readPicture(data: Uint8Array, at: number): { readonly header: Header; readonly planes: readonly Component[][] } {
  const header = readHeader(new BitReader(data, at));
  if (header.width * header.height > (data.length + 256) * 4096) throw new RangeError('Most of the picture is missing');
  return { header, planes: readPlanes(data, header) };
}

// ---- colors ----

const Y = 0, YUV420 = 1, YUV422 = 2, YUV444 = 3, CMYK = 4, CMYK_DIRECT = 5, RGB = 7, RGBE = 8;

// The numbers of the components as they are meant, of a pixel at a time, before they are moved and shortened.
type Convert = (values: Int32Array) => void;
const CONVERT: Readonly<Record<number, Convert>> = {
  [RGB]: fromYuv, [RGBE]: fromYuv,
  [CMYK]: (v) => {
    const key = v[3]! + (v[0]! >> 1), magenta = key - v[0]! - (v[1]! >> 1), cyan = v[1]! + magenta + (v[2]! >> 1);
    v[2] = cyan - v[2]!;
    v[0] = cyan;
    v[1] = magenta;
    v[3] = key;
  },
  [CMYK_DIRECT]: (v) => {
    const [key, cyan, magenta, yellow] = v;
    v.set([cyan!, magenta!, yellow!, key!]);
  },
};
function fromYuv(v: Int32Array): void {
  const turned = -v[1]!, green = v[0]! - (turned >> 1), red = turned + green - ((v[2]! + 1) >> 1);
  v[2] = v[2]! + red;
  v[0] = red;
  v[1] = green;
}

const BD8 = 1, BD16 = 2, BD16S = 3, BD16F = 4, BD32S = 6, BD32F = 7, BD5 = 8, BD10 = 9, BD565 = 10, BLACK_IS_ONE = 15;
const BIAS: Readonly<Record<number, number>> = { [BD5]: 1 << 4, [BD565]: 1 << 5, [BD8]: 1 << 7, [BD10]: 1 << 9, [BD16]: 1 << 15 };

// Light, 0 to 1, as sRGB.
const fromLight = (light: number): number => (light <= 0 ? 0 : light >= 1 ? 255 : 255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055));
const half = (value: number): number => {
  const size = Math.min(Math.abs(value), 32767), exponent = size >> 10, light = exponent ? (1 + (size & 1023) / 1024) * 2 ** (exponent - 15) : (size / 1024) * 2 ** -14;
  return value < 0 ? -light : light;
};

function toByte({ depth, color }: Header, { shift, mantissa, bias }: Plane): (value: number) => number {
  if (color === RGBE) return (value) => fromLight(value >> 7 > 1 ? ((value & 127) + 128) * 2 ** ((value >> 7) - 136) : value * 2 ** -135);
  switch (depth) {
    case BD16: return (value) => (value * 2 ** shift) / 257;
    case BD16S: return (value) => fromLight((value * 2 ** shift) / 8192);
    case BD16F: return (value) => fromLight(half(value));
    case BD32S: return (value) => fromLight((value * 2 ** shift) / 2 ** 24);
    case BD32F: return (value) => {
      const size = Math.abs(value), exponent = Math.floor(size / 2 ** mantissa), part = (size % 2 ** mantissa) / 2 ** mantissa;
      return value < 0 ? 0 : fromLight(exponent ? (1 + part) * 2 ** (exponent - bias) : part * 2 ** (1 - bias));
    };
    case BD5: case BD565: return (value) => (value * 255) / 31;
    case BD10: return (value) => (value * 255) / 1023;
    case BLACK_IS_ONE: case 0: return (value) => (value > 0 ? 255 : 0);
    default: return (value) => value;
  }
}

// Red, green and blue of the pixels, or only brightness.
function toBytes(header: Header, plane: Plane, components: readonly Component[]): Uint8Array[] {
  const { width, height, left, top, color, depth, swapped } = header, { isScaled, shift, format } = plane;
  const wide = components[0]!.width, all = components.map((component, c) => (c ? enlarged(component, components[0]!, plane) : component)).slice(0, 4);
  const isInk = color === CMYK || color === CMYK_DIRECT || (color === 6 && all.length > 3), convert = format.kind === GRAY ? undefined : CONVERT[color], count = isInk ? 4 : all.length > 2 ? 3 : 1;
  const move = ((BIAS[depth] ?? 0) >> (depth === BD16 ? shift : 0)) << (isScaled ? 3 : 0), round = isScaled ? (depth === BD16 || depth === 0 || depth === BLACK_IS_ONE ? 4 : 3) : 0;
  const moves = [0, 1, 2, 3].map((c) => (color === CMYK ? (c < 3 ? move >> 1 : -(move >> 1)) : move) + round);
  const shifts = [0, 1, 2, 3].map((c) => (isScaled ? 3 : 0) + (depth === BD565 && c !== 1 ? 1 : 0));
  const byte = toByte(header, plane), green = depth === BD565 ? (value: number) => (value * 255) / 63 : byte;
  const result = Array.from({ length: isInk ? 3 : count }, () => new Uint8ClampedArray(width * height)), values = new Int32Array(4);
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0, at = (y + top) * wide + left; x < width; x++, at++, to++) {
      for (let c = 0; c < count; c++) values[c] = all[c]!.samples[at]!;
      convert?.(values);
      for (let c = 0; c < count; c++) values[c] = (values[c]! + moves[c]!) >> shifts[c]!;
      if (isInk) {
        const paper = 255 - Math.max(0, Math.min(255, byte(values[3]!)));
        for (let c = 0; c < 3; c++) result[c]![to] = ((255 - Math.max(0, Math.min(255, byte(values[c]!)))) * paper) / 255;
      } else if (count === 3 && color >= YUV420 && color <= YUV444) {
        const bright = byte(values[0]!), bluish = byte(values[1]!) - 128, reddish = byte(values[2]!) - 128;
        result[0]![to] = bright + 1.402 * reddish;
        result[1]![to] = bright - 0.344136 * bluish - 0.714136 * reddish;
        result[2]![to] = bright + 1.772 * bluish;
      } else for (let c = 0; c < count; c++) result[c]![to] = (c === 1 ? green : byte)(values[c]!);
    }
  }
  if (swapped && (depth === BD5 || depth === BD565 || depth === BD10)) result.reverse();
  return result.map(({ buffer }) => new Uint8Array(buffer));
}

// Colors of half the size, with what is between two of them (ITU-T T.832, 9.10.3.2).
function enlarged(component: Component, like: Component, { format: { kind }, centering }: Plane): Component {
  if (kind !== COLOR_420 && kind !== COLOR_422) return component;
  const { width, height } = like, tall = kind === COLOR_420, rows = tall ? twice(component, centering[1], false) : component;
  return { ...twice(rows, centering[0], true), width, height };
}

function twice({ samples, width, height }: Component, centering: number, isAcross: boolean): Component {
  const near = centering > 4 ? 0 : centering, size = isAcross ? width : height, lines = isAcross ? height : width;
  const next = isAcross ? 1 : width, line = isAcross ? width : 1, result = new Int32Array(2 * width * height);
  const nextTo = isAcross ? 1 : width, lineTo = isAcross ? 2 * width : 1;
  for (let l = 0; l < lines; l++) {
    for (let i = 0; i < size; i++) {
      const at = l * line + i * next, to = l * lineTo + 2 * i * nextTo, value = samples[at]!;
      result[to] = (near * samples[i ? at - next : at]! + (8 - near) * value + 4) >> 3;
      result[to + nextTo] = ((4 + near) * value + (4 - near) * samples[i < size - 1 ? at + next : at]! + 4) >> 3;
    }
  }
  return { samples: result, width: isAcross ? 2 * width : width, height: isAcross ? height : 2 * height };
}
