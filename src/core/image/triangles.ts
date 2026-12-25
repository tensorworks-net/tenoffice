// Triangles with a color in every corner, which scenes have no paint for: each is a small picture on the parallelogram
// that it is half of. Colors change evenly, so stretching the picture adds nothing wrong.
import type { Rgba } from '../color.ts';
import type { Item, Matrix, PathData } from '../paint/scene.ts';
import { createRaster, type Raster } from './raster.ts';

export type Corner = readonly [x: number, y: number];

// Puts the unit square where its corners go: top left, top right, bottom left.
export const parallelogram = ([[x, y], [rightX, rightY], [downX, downY]]: readonly [Corner, Corner, Corner]): Matrix =>
  [rightX - x, rightY - y, downX - x, downY - y, x, y];

const SIZE = 32;

export function shadedTriangle(corners: readonly [Corner, Corner, Corner], [a, b, c]: readonly [Rgba, Rgba, Rgba], keep: (raster: Raster) => string): Item {
  const raster = createRaster(SIZE, SIZE);
  for (let row = 0, at = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++, at += 4) {
      const right = (column + 0.5) / SIZE, down = (row + 0.5) / SIZE;
      const mixed = (i: number): number => a[i]! + right * (b[i]! - a[i]!) + down * (c[i]! - a[i]!);
      for (let i = 0; i < 3; i++) raster.data[at + i] = Math.max(0, Math.min(255, mixed(i)));
      raster.data[at + 3] = Math.max(0, Math.min(255, mixed(3) * 255));
    }
  }
  const [p, q, r] = corners, clip: PathData = [['M', ...p], ['L', ...q], ['L', ...r], ['Z']];
  const picture: Item = { type: 'image', image: keep(raster), bounds: { x: 0, y: 0, width: 1, height: 1 } };
  return { type: 'group', clip, items: [{ type: 'group', transform: parallelogram(corners), items: [picture] }] };
}
