// Triangles with a color in every corner, which scenes have no paint for: each is a small picture on the parallelogram
// that it is half of. Colors change evenly, so stretching the picture adds nothing wrong.
import type { Rgba } from '../color.ts';
import { equal } from '../equal.ts';
import { solid, type Item, type Matrix, type PathData } from '../paint/scene.ts';
import { createRaster } from './raster.ts';
import type { Recorder } from './recorder.ts';

export type Corner = readonly [x: number, y: number];

// Puts the unit square where its corners go: top left, top right, bottom left.
export const parallelogram = ([[x, y], [rightX, rightY], [downX, downY]]: readonly [Corner, Corner, Corner]): Matrix =>
  [rightX - x, rightY - y, downX - x, downY - y, x, y];

export const average = (colors: readonly Rgba[]): Rgba =>
  [0, 1, 2, 3].map((i) => colors.reduce((sum, color) => sum + color[i]!, 0) / (colors.length || 1)) as unknown as Rgba;

const SIZE = 16;
const MOST = 10_000;                       // in one drawing; each takes a tenth of a millisecond and only a few bytes of the file

export function shadedTriangle(corners: readonly [Corner, Corner, Corner], colors: readonly [Rgba, Rgba, Rgba], recorder: Recorder): Item {
  const [p, q, r] = corners, [a, b, c] = colors;
  const outline: PathData = [['M', ...p], ['L', ...q], ['L', ...r], ['Z']];
  if ((equal(a, b) && equal(a, c)) || recorder.triangles >= MOST) return { type: 'path', path: outline, fill: solid(average(colors)) };
  recorder.triangles++;
  const raster = createRaster(SIZE, SIZE);
  for (let row = 0, at = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++, at += 4) {
      const right = (column + 0.5) / SIZE, down = (row + 0.5) / SIZE;
      const mixed = (i: number): number => a[i]! + right * (b[i]! - a[i]!) + down * (c[i]! - a[i]!);
      for (let i = 0; i < 3; i++) raster.data[at + i] = Math.max(0, Math.min(255, mixed(i)));
      raster.data[at + 3] = Math.max(0, Math.min(255, mixed(3) * 255));
    }
  }
  const picture: Item = { type: 'image', image: recorder.keep(raster), bounds: { x: 0, y: 0, width: 1, height: 1 } };
  return { type: 'group', clip: outline, items: [{ type: 'group', transform: parallelogram(corners), items: [picture] }] };
}
