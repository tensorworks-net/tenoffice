// Groups that will be painted again as they are, here or elsewhere (`isLasting`), as the tiles of a sheet that is scrolled. Each has
// a picture kept of it, which is there sooner than its texts and lines. But to make one takes longer than to draw what is in
// sight of the group. So one that passes by quickly gets none, and in one painting only so many are made as there is time for.
import { contentBounds, transformRect } from '../bounds.ts';
import type { GroupItem, Matrix } from '../scene.ts';
import { composite, layerOf } from './layer.ts';
import { matrixOf, type Painter } from './painter.ts';

const SPARE = 4;                           // milliseconds of a painting, for new pictures
const ITEM = 4000;                         // about as many pixels are copied in the time that one item takes
const met = new WeakSet<GroupItem>(), made = new WeakMap<GroupItem, string>(); // at which scale

// Draws a group in this way, on a painter that has its transform already. False: it is better drawn as others are.
export function drawLasting(painter: Painter, group: GroupItem, draw: (painter: Painter) => void): boolean {
  const { context, spent } = painter;
  if (!group.isLasting || painter.isKept || !spent) return false;
  const matrix = matrixOf(context), area = contentBounds(group), { width, height } = transformRect(matrix, area), pixels = width * height;
  // What is larger than the canvas would be kept in part only, and never be the same part.
  if (pixels > context.canvas.width * context.canvas.height || group.items.length * ITEM < pixels) return false;
  const scale = matrix.slice(0, 4).join(), isThere = made.get(group) === scale;
  if (!isThere && (!met.has(group) || spent.time >= SPARE)) {
    met.add(group);
    return false;
  }
  const start = performance.now();
  context.setTransform(...betweenPixels(matrix));
  const layer = layerOf(painter, { of: group, as: 'lasting', shown: group.items, area }, draw);
  if (layer) composite(context, layer);
  if (!isThere) spent.time += performance.now() - start;
  made.set(group, scale);
  return true;
}

// What is moved by whole pixels is a little beside them after some time, for the numbers are only so exact. A quarter of a pixel is
// not seen, and up to there it is the same picture.
const betweenPixels = ([a, b, c, d, e, f]: Matrix): Matrix => [a, b, c, d, Math.round(e * 4) / 4, Math.round(f * 4) / 4];
