// Taking away the background of a picture, in the one case that a plain method does well: something in front of a paper or a wall of about
// one color, or of colors that change slowly, which goes all around it. Whatever is like that from the edges inward becomes
// transparent. A photograph with things behind other things takes much more than this.
import type { Raster } from '../raster.ts';
import { blur, clamp, planeOf } from './pixels.ts';

const NEAR = 12, FAR = 34;                 // how much a pixel may differ from the one before it, and from the color at the edge around there
const LEAST = 0.05, MOST = 0.98;           // of the picture that has to go, or it was no background

// Undefined where it is not like that.
export function withoutBackground(image: Raster): Raster | undefined {
  const { width, height, data } = image, count = width * height, from = new Int32Array(count).fill(-1), queue = new Int32Array(count);
  const apart = (a: number, b: number): number => Math.max(Math.abs(data[4 * a]! - data[4 * b]!), Math.abs(data[4 * a + 1]! - data[4 * b + 1]!), Math.abs(data[4 * a + 2]! - data[4 * b + 2]!));
  let last = 0;
  // Each pixel remembers the one at the edge that it was reached from.
  const reach = (i: number, start: number): void => { from[i] = start; queue[last++] = i; };
  const edge = [...Array.from({ length: width }, (_, x) => [x, count - 1 - x]).flat(), ...Array.from({ length: height }, (_, y) => [y * width, (y + 1) * width - 1]).flat()];
  const usual = middleOf(edge.map((i) => [data[4 * i]!, data[4 * i + 1]!, data[4 * i + 2]!])), isUsual = (i: number): boolean => usual.every((value, k) => Math.abs(data[4 * i + k]! - value) < 2 * FAR);
  if (edge.filter(isUsual).length < 0.7 * edge.length) return undefined;
  for (const i of edge) if (from[i]! < 0 && isUsual(i)) reach(i, i);
  for (let next = 0; next < last; next++) {
    const i = queue[next]!, x = i % width, start = from[i]!;
    for (const other of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (other >= 0 && other < count && from[other]! < 0 && apart(other, i) <= NEAR && apart(other, start) <= FAR) reach(other, start);
    }
  }
  if (last < LEAST * count || last > MOST * count) return undefined;
  // A soft edge, half a pixel inside of what was found.
  const kept = blur(planeOf(width, height, (_x, _y, i) => (from[i]! < 0 ? 1 : 0)), 0.8), result = { width, height, data: new Uint8Array(data) };
  for (let i = 0; i < count; i++) result.data[4 * i + 3] = Math.round(data[4 * i + 3]! * clamp((kept.data[i]! - 0.45) * 2));
  return result;
}

const middleOf = (colors: readonly (readonly number[])[]): number[] => [0, 1, 2].map((k) => colors.map((color) => color[k]!).sort((a, b) => a - b)[colors.length >> 1]!);
