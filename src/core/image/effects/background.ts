// Taking away the background of a picture, in the one case that a plain method does well: something in front of a paper or a wall of about
// one color, or of colors that change slowly, which goes all around it. Whatever is like that from the edges inward becomes
// transparent, and so does what is like it from where somebody has drawn a line; or comes back, from a line of the other kind. A photograph
// with things behind other things takes more lines than one wants to draw.
import type { PictureEffect, PictureMark } from '../../drawing/model.ts';
import type { Raster } from '../raster.ts';
import { blur, clamp, planeOf } from './pixels.ts';

type Background = Extract<PictureEffect, { type: 'background' }>;

const NEAR = 12, FAR = 34;                 // how much a pixel may differ from the one before it, and from the color where it began
const LEAST = 0.05, MOST = 0.98;           // of the picture that has to go, or it was no background

// Undefined if there is nothing of that kind to take away. `box` is what may stay at most.
export function withoutBackground(image: Raster, { box, keep = [], drop = [] }: Partial<Pick<Background, 'box' | 'keep' | 'drop'>> = {}): Raster | undefined {
  const { width, height, data } = image, count = width * height, isGone = new Uint8Array(count);
  const around = edgeOf(image), found = drop.length ? spread(image, drop.flatMap((mark) => along(mark, image))) : new Int32Array(0);
  for (const i of around ? spread(image, around) : []) isGone[i] = 1;
  for (const i of found) isGone[i] = 1;
  if (keep.length) for (const i of spread(image, keep.flatMap((mark) => along(mark, image)))) isGone[i] = 0;
  if (box) {
    const left = box.left * width - 0.5, right = (1 - box.right) * width - 0.5, top = box.top * height - 0.5, bottom = (1 - box.bottom) * height - 0.5;
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (x < left || x > right || y < top || y > bottom) isGone[i] = 1;
  }
  const gone = isGone.reduce((sum, one) => sum + one, 0) / count;
  if (gone === 0 || (!keep.length && !drop.length && !box && (gone < LEAST || gone > MOST))) return undefined;
  // A soft edge, half a pixel inside of what was found.
  const kept = blur(planeOf(width, height, (_x, _y, i) => 1 - isGone[i]!), 0.8), result = { width, height, data: new Uint8Array(data) };
  for (let i = 0; i < count; i++) result.data[4 * i + 3] = Math.round(data[4 * i + 3]! * clamp((kept.data[i]! - 0.45) * 2));
  return result;
}

// What is still seen of a picture, as shares that are cut off each side.
export function boxOf({ width, height, data }: Raster): Background['box'] {
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = 0, at = 3; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      if (!data[at]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  const share = (value: number): number => Math.max(0, Math.floor(value * 1000) / 1000);
  return right ? { left: share(left / width), top: share(top / height), right: share(1 - right / width), bottom: share(1 - bottom / height) } : { left: 0, top: 0, right: 0, bottom: 0 };
}

// The pixels at the edge that are of the color which most of it has.
function edgeOf({ width, height, data }: Raster): number[] | undefined {
  const count = width * height, edge = [...Array.from({ length: width }, (_, x) => [x, count - 1 - x]).flat(), ...Array.from({ length: height }, (_, y) => [y * width, (y + 1) * width - 1]).flat()];
  const usual = [0, 1, 2].map((k) => edge.map((i) => data[4 * i + k]!).sort((a, b) => a - b)[edge.length >> 1]!);
  const alike = edge.filter((i) => usual.every((value, k) => Math.abs(data[4 * i + k]! - value) < 2 * FAR));
  return alike.length < 0.7 * edge.length ? undefined : alike;
}

// All that is like these pixels and reached from them without a leap.
function spread({ width, height, data }: Raster, starts: readonly number[]): Int32Array {
  const count = width * height, from = new Int32Array(count).fill(-1), queue = new Int32Array(count);
  const apart = (a: number, b: number): number => Math.max(Math.abs(data[4 * a]! - data[4 * b]!), Math.abs(data[4 * a + 1]! - data[4 * b + 1]!), Math.abs(data[4 * a + 2]! - data[4 * b + 2]!));
  let last = 0;
  // Each pixel remembers where it was reached from.
  const reach = (i: number, start: number): void => { from[i] = start; queue[last++] = i; };
  for (const i of starts) if (from[i]! < 0) reach(i, i);
  for (let next = 0; next < last; next++) {
    const i = queue[next]!, x = i % width, start = from[i]!;
    for (const other of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (other >= 0 && other < count && from[other]! < 0 && apart(other, i) <= NEAR && apart(other, start) <= FAR) reach(other, start);
    }
  }
  return queue.subarray(0, last);
}

// The pixels under a line.
function along([x1, y1, x2, y2]: PictureMark, { width, height }: Raster): number[] {
  const steps = Math.ceil(Math.max(Math.abs(x2 - x1) * width, Math.abs(y2 - y1) * height, 1));
  return Array.from({ length: Math.min(steps, width + height) + 1 }, (_, i) => {
    const at = i / Math.min(steps, width + height), x = clamp(Math.floor((x1 + (x2 - x1) * at) * width), 0, width - 1), y = clamp(Math.floor((y1 + (y2 - y1) * at) * height), 0, height - 1);
    return y * width + x;
  });
}
