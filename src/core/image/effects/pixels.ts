// What the effects on pictures are made of: blurring, smearing, flat patches, relief, and chance that is the same every time. A
// plane has one number for each pixel, 0–1. Widths are in pixels of the picture, as in the files.
import type { Raster } from '../raster.ts';

export interface Plane {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array<ArrayBuffer>;
}

export const sameSize = ({ width, height }: Pick<Raster, 'width' | 'height'>): Raster => ({ width, height, data: new Uint8Array(width * height * 4) });
export const planeOf = (width: number, height: number, at: (x: number, y: number, i: number) => number): Plane => {
  const data = new Float32Array(width * height);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) data[i] = at(x, y, i);
  return { width, height, data };
};

export const clamp = (value: number, least = 0, most = 1): number => (value < least ? least : value > most ? most : value);
export const byte = (value: number): number => (value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255));
export const luma = ({ data }: Raster, at: number): number => (0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!) / 255;
export const grayOf = (image: Raster): Plane => planeOf(image.width, image.height, (_x, _y, i) => luma(image, 4 * i));

// Each channel of each pixel changed by itself, or by what is said of its place; transparency stays.
export function each(image: Raster, change: (value: number, channel: number, i: number) => number): Raster {
  const result = sameSize(image), { data } = image, count = image.width * image.height;
  for (let i = 0; i < count; i++) {
    const at = 4 * i;
    for (let k = 0; k < 3; k++) result.data[at + k] = byte(change(data[at + k]! / 255, k, i));
    result.data[at + 3] = data[at + 3]!;
  }
  return result;
}

export const grayscale = (plane: Plane, { data }: Raster): Raster => {
  const result = sameSize(plane);
  for (let i = 0; i < plane.data.length; i++) { const at = 4 * i; result.data.fill(byte(plane.data[i]!), at, at + 3); result.data[at + 3] = data[at + 3]!; }
  return result;
};

// ---- blurring ----

const FEW = 3;                             // up to this a real bell curve, beyond it three boxes, which are as good and take no longer when wider

// As from a brush of that standard deviation. Transparent pixels do not count.
export function blurred(image: Raster, deviation: number): Raster {
  if (!(deviation > 0.1)) return image;
  const { width, height, data } = image, result = sameSize(image), isOpaque = data.every((value, i) => (i & 3) !== 3 || value === 255);
  const alpha = isOpaque ? undefined : planeOf(width, height, (_x, _y, i) => data[4 * i + 3]! / 255), veil = alpha && blur(alpha, deviation);
  for (let k = 0; k < 3; k++) {
    const { data: soft } = blur(planeOf(width, height, (_x, _y, i) => (data[4 * i + k]! / 255) * (alpha?.data[i] ?? 1)), deviation);
    for (let i = 0; i < soft.length; i++) result.data[4 * i + k] = veil && !veil.data[i] ? data[4 * i + k]! : byte(soft[i]! / (veil?.data[i] ?? 1));
  }
  for (let i = 0; i < width * height; i++) result.data[4 * i + 3] = veil ? byte(veil.data[i]!) : 255;
  return result;
}

export function blur(plane: Plane, deviation: number): Plane {
  if (!(deviation > 0.1)) return plane;
  let now = plane;
  if (deviation < FEW) {
    const reach = Math.ceil(3 * deviation), weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * deviation ** 2))), sum = weights.reduce((a, b) => a + b, 0);
    for (const across of [true, false]) now = along(now, across, (line, out) => {
      for (let i = 0; i < line.length; i++) {
        let value = 0;
        for (let k = -reach; k <= reach; k++) value += weights[k + reach]! * line[clamp(i + k, 0, line.length - 1)]!;
        out[i] = value / sum;
      }
    });
    return now;
  }
  const wide = Math.sqrt((12 * deviation ** 2) / 3 + 1);
  for (const across of [true, false]) for (let turn = 0; turn < 3; turn++) now = box(now, Math.round((wide - 1) / 2), across);
  return now;
}

// The mean of so many to either side.
function box(plane: Plane, reach: number, across: boolean): Plane {
  return along(plane, across, (line, out) => {
    const { length } = line, last = length - 1;
    let sum = (reach + 1) * line[0]!;
    for (let k = 1; k <= reach; k++) sum += line[Math.min(k, last)]!;
    for (let i = 0; i < length; i++) {
      out[i] = sum / (2 * reach + 1);
      sum += line[Math.min(i + reach + 1, last)]! - line[Math.max(i - reach, 0)]!;
    }
  });
}

function along({ width, height, data }: Plane, across: boolean, change: (line: Float32Array, out: Float32Array) => void): Plane {
  const result = new Float32Array(data.length), [lines, length, step, next] = across ? [height, width, 1, width] : [width, height, width, 1], line = new Float32Array(length), out = new Float32Array(length);
  for (let n = 0; n < lines; n++) {
    for (let i = 0; i < length; i++) line[i] = data[n * next + i * step]!;
    change(line, out);
    for (let i = 0; i < length; i++) result[n * next + i * step] = out[i]!;
  }
  return { width, height, data: result };
}

// ---- chance ----

// 0–1, for each pair of whole numbers another.
export function chance(x: number, y: number, seed = 0): number {
  let value = Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263) + Math.imul(seed, 1_274_126_177);
  value = Math.imul(value ^ (value >>> 13), 1_274_126_177);
  return ((value ^ (value >>> 16)) >>> 0) / 4_294_967_296;
}

// The same without edges, from one hill to the next so many pixels.
export function hills(x: number, y: number, size: number, seed = 0): number {
  const u = x / size, v = y / size, left = Math.floor(u), top = Math.floor(v), a = u - left, b = v - top, sa = a * a * (3 - 2 * a), sb = b * b * (3 - 2 * b);
  const above = chance(left, top, seed) * (1 - sa) + chance(left + 1, top, seed) * sa, below = chance(left, top + 1, seed) * (1 - sa) + chance(left + 1, top + 1, seed) * sa;
  return above * (1 - sb) + below * sb;
}

// ---- strokes and patches ----

const DOWN_LEFT = Math.SQRT1_2;            // most of these effects are drawn from the upper right to the lower left

// Smeared in strokes of about that length and breadth, each of which takes its color where it is, not from beside it.
export function smeared(image: Raster, length: number, breadth: number, { rise = 1, seed = 1 }: { readonly rise?: 1 | -1; readonly seed?: number } = {}): Raster {
  const { width, height, data } = image, result = sameSize(image), half = Math.max(1, Math.round(length / 2)), step = Math.max(1, half / 8);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) {
    const across = (x + rise * y) * DOWN_LEFT, down = (rise * x - y) * DOWN_LEFT, track = Math.floor(across / breadth);
    const start = chance(track, 0, seed) * length, off = ((down + start) % length + length) % length - length / 2;    // from the middle of the stroke
    let red = 0, green = 0, blue = 0, count = 0;
    for (let k = -half; k <= half; k += step) {
      const go = (k - off * 0.7) * DOWN_LEFT, u = Math.round(x + rise * go), v = Math.round(y - go);
      if (u < 0 || v < 0 || u >= width || v >= height) continue;
      const from = 4 * (v * width + u);
      red += data[from]!; green += data[from + 1]!; blue += data[from + 2]!; count++;
    }
    if (!count) { red = data[at]!; green = data[at + 1]!; blue = data[at + 2]!; count = 1; }
    result.data[at] = red / count; result.data[at + 1] = green / count; result.data[at + 2] = blue / count; result.data[at + 3] = data[at + 3]!;
  }
  return result;
}

// Patches of one color with clear edges, as paint makes them: each pixel gets the mean of that place around it that has the least in it.
// Several times over they grow, and get rounder than by going far at once.
export function patches(image: Raster, reach: number, times = 1): Raster {
  const size = Math.max(1, Math.round(reach)), { width, height, data } = image, gray = grayOf(image), mean = (plane: Plane): Plane => box(box(plane, size, true), size, false);
  const light = mean(gray), square = mean(planeOf(width, height, (_x, _y, i) => gray.data[i]! ** 2)), colors = [0, 1, 2].map((k) => mean(planeOf(width, height, (_x, _y, i) => data[4 * i + k]!))), result = sameSize(image);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    let best = i, least = Infinity;
    for (const [dx, dy] of AROUND) {
      const from = clamp(Math.round(y + dy * size), 0, height - 1) * width + clamp(Math.round(x + dx * size), 0, width - 1), stray = square.data[from]! - light.data[from]! ** 2;
      if (stray < least) [best, least] = [from, stray];
    }
    for (let k = 0; k < 3; k++) result.data[4 * i + k] = Math.round(colors[k]!.data[best]!);
    result.data[4 * i + 3] = data[4 * i + 3]!;
  }
  return times > 1 ? patches(result, reach, times - 1) : result;
}
const AROUND = Array.from({ length: 8 }, (_, i): readonly [number, number] => [1.1 * Math.cos((i * Math.PI) / 4), 1.1 * Math.sin((i * Math.PI) / 4)]);

// ---- light ----

// How much lighter or darker a surface of this height is with light from the upper left.
export function relief({ width, height, data }: Plane, reach = 1): Plane {
  return planeOf(width, height, (x, y) => {
    const before = Math.max(0, y - reach) * width + Math.max(0, x - reach), after = Math.min(height - 1, y + reach) * width + Math.min(width - 1, x + reach);
    return data[after]! - data[before]!;
  });
}

// How steep it is: Sobel's measure.
export function steepness({ width, height, data }: Plane): Plane {
  return planeOf(width, height, (x, y) => {
    const left = Math.max(0, x - 1), right = Math.min(width - 1, x + 1), above = Math.max(0, y - 1) * width, below = Math.min(height - 1, y + 1) * width, here = y * width;
    const across = data[above + right]! + 2 * data[here + right]! + data[below + right]! - data[above + left]! - 2 * data[here + left]! - data[below + left]!;
    const down = data[below + left]! + 2 * data[below + x]! + data[below + right]! - data[above + left]! - 2 * data[above + x]! - data[above + right]!;
    return Math.hypot(across, down) / 4;
  });
}
