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
  const { width, height, data } = image, result = sameSize(image), count = width * height, isOpaque = data.every((value, i) => (i & 3) !== 3 || value === 255);
  const alpha = isOpaque ? undefined : channel(image, 3), veil = alpha && blur({ width, height, data: alpha }, deviation).data;
  for (let k = 0; k < 3; k++) {
    const plane = channel(image, k);
    if (alpha) for (let i = 0; i < count; i++) plane[i]! *= alpha[i]!;
    const { data: soft } = blur({ width, height, data: plane }, deviation);
    if (!veil) for (let i = 0; i < count; i++) result.data[4 * i + k] = soft[i]! * 255 + 0.5;
    else for (let i = 0; i < count; i++) result.data[4 * i + k] = veil[i] ? byte(soft[i]! / veil[i]!) : data[4 * i + k]!;
  }
  for (let i = 0; i < count; i++) result.data[4 * i + 3] = veil ? byte(veil[i]!) : 255;
  return result;
}

// One of red, green, blue and alpha, 0–1.
function channel({ width, height, data }: Raster, k: number): Float32Array<ArrayBuffer> {
  const plane = new Float32Array(width * height);
  for (let i = 0, at = k; i < plane.length; i++, at += 4) plane[i] = data[at]! / 255;
  return plane;
}

export function blur(plane: Plane, deviation: number): Plane {
  if (!(deviation > 0.1)) return plane;
  if (deviation < FEW) {
    const reach = Math.ceil(3 * deviation), bell = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * deviation ** 2))), sum = bell.reduce((a, b) => a + b, 0);
    return weighed(plane, Float64Array.from(bell, (weight) => weight / sum), reach);
  }
  const reach = Math.round((Math.sqrt((12 * deviation ** 2) / 3 + 1) - 1) / 2);
  return box(box(box(plane, reach), reach), reach);
}

// Both ways, from left to right and from top to bottom. What is beyond the edge is like the edge.
function weighed({ width, height, data }: Plane, weights: Float64Array, reach: number): Plane {
  const across = new Float32Array(data.length), result = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    const first = y * width, last = first + width - 1;
    for (let i = first; i <= last; i++) {
      let value = 0;
      if (i - reach >= first && i + reach <= last) for (let k = 0, from = i - reach; k < weights.length; k++, from++) value += weights[k]! * data[from]!;
      else for (let k = 0, from = i - reach; k < weights.length; k++, from++) value += weights[k]! * data[from < first ? first : from > last ? last : from]!;
      across[i] = value;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let k = 0; k < weights.length; k++) {
      const weight = weights[k]!, from = clamp(y + k - reach, 0, height - 1) * width - y * width;
      for (let i = y * width; i < (y + 1) * width; i++) result[i]! += weight * across[i + from]!;
    }
  }
  return { width, height, data: result };
}

// The mean of so many to either side, both ways.
function box({ width, height, data }: Plane, reach: number): Plane {
  const across = new Float32Array(data.length), result = new Float32Array(data.length), share = 1 / (2 * reach + 1), sums = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    const first = y * width, last = first + width - 1;
    let sum = (reach + 1) * data[first]!;
    for (let k = 1; k <= reach; k++) sum += data[Math.min(first + k, last)]!;
    for (let i = first; i <= last; i++) {
      across[i] = sum * share;
      sum += data[i + reach + 1 > last ? last : i + reach + 1]! - data[i - reach < first ? first : i - reach]!;
    }
  }
  const row = (y: number): number => clamp(y, 0, height - 1) * width;
  for (let k = -reach; k <= reach; k++) for (let x = 0, from = row(k); x < width; x++, from++) sums[x]! += across[from]!;
  for (let y = 0; y < height; y++) {
    for (let x = 0, to = y * width, next = row(y + reach + 1), before = row(y - reach); x < width; x++, to++, next++, before++) {
      result[to] = sums[x]! * share;
      sums[x]! += across[next]! - across[before]!;
    }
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
  const size = Math.max(1, Math.round(reach)), { width, height, data } = image, gray = grayOf(image), { data: light } = box(gray, size), { data: stray } = box({ width, height, data: gray.data.map((value) => value ** 2) }, size);
  for (let i = 0; i < stray.length; i++) stray[i]! -= light[i]! ** 2;
  const colors = [0, 1, 2].map((k) => box({ width, height, data: channel(image, k) }, size).data);
  const around = AROUND.map(([dx, dy]) => [Math.round(dx * size), Math.round(dy * size)] as const), result = sameSize(image);
  for (let y = 0, i = 0; y < height; y++) {
    const rows = around.map(([, dy]) => clamp(y + dy, 0, height - 1) * width);
    for (let x = 0; x < width; x++, i++) {
      let best = i, least = Infinity;
      for (let n = 0; n < around.length; n++) {
        const beside = x + around[n]![0], from = rows[n]! + (beside < 0 ? 0 : beside >= width ? width - 1 : beside), here = stray[from]!;
        if (here < least) { least = here; best = from; }
      }
      for (let k = 0; k < 3; k++) result.data[4 * i + k] = colors[k]![best]! * 255 + 0.5;
      result.data[4 * i + 3] = data[4 * i + 3]!;
    }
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
