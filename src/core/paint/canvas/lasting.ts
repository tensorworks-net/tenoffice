// Groups that will be painted again as they are, here or elsewhere (`isLasting`), as the tiles of a sheet that is scrolled. Each has
// a picture kept of it, which is there sooner than its texts and lines. To make one takes hardly longer than to draw all of the
// group, but it is for nothing if the next painting shows something else altogether, as while a scroll bar is dragged. So a group
// that is new gets one only if most of the painting before was in the one before that, or if it is the first of all. And one of which little is in sight can
// wait: what is in sight of it is drawn soon, and not all that comes into sight together has to be made in one painting.
import { contentBounds, intersection, transformRect } from '../bounds.ts';
import type { GroupItem, Matrix } from '../scene.ts';
import { composite, layerOf } from './layer.ts';
import { type Context, matrixOf, type Painter } from './painter.ts';

const SPARE = 4;                           // milliseconds of a painting for pictures, after which those that can wait do
const LITTLE = 0.5;                        // of a group
const ITEM = 4000;                         // about as many pixels are copied in the time that one item takes
const met = new WeakSet<GroupItem>(), made = new WeakMap<GroupItem, string>(); // at which scale

// Of one painting: how long it has made pictures, how much of it was met before, in pixels, and whether this was most of the last one here.
export interface Lasting { time: number; known: number; all: number; readonly wentOn: boolean }
const last = new WeakMap<object, Lasting>(); // by canvas

export function newPainting({ canvas }: Context): Lasting {
  const { known, all } = last.get(canvas) ?? { known: 1, all: 1 }, painting = { time: 0, known: 0, all: 0, wentOn: known * 2 > all };
  last.set(canvas, painting);
  return painting;
}

// Draws a group in this way, on a painter that has its transform already. False: it is better drawn as others are.
export function drawLasting(painter: Painter, group: GroupItem, draw: (painter: Painter) => void): boolean {
  const { context, lasting } = painter;
  if (!group.isLasting || painter.isKept || !lasting) return false;
  const matrix = matrixOf(context), area = contentBounds(group), { width, height } = transformRect(matrix, area), pixels = width * height;
  // What is larger than the canvas would be kept in part only, and never be the same part.
  if (pixels > context.canvas.width * context.canvas.height || group.items.length * ITEM < pixels) return false;
  const scale = matrix.slice(0, 4).join(), isThere = made.get(group) === scale, isKnown = met.has(group);
  met.add(group);
  const seen = intersection(area, painter.visible), part = (seen.width * seen.height) / (area.width * area.height || 1);
  lasting.all += pixels * part;
  if (isKnown) lasting.known += pixels * part;
  if (!isThere && (!(isKnown || lasting.wentOn) || (part < LITTLE && lasting.time >= SPARE))) return false;
  const start = performance.now();
  context.setTransform(...betweenPixels(matrix));
  const layer = layerOf(painter, { of: group, as: 'lasting', shown: group.items, area }, draw);
  if (layer) composite(context, layer);
  if (!isThere) lasting.time += performance.now() - start;
  made.set(group, scale);
  return true;
}

// What is moved by whole pixels is a little beside them after some time, for the numbers are only so exact. A quarter of a pixel is
// not seen, and up to there it is the same picture.
const betweenPixels = ([a, b, c, d, e, f]: Matrix): Matrix => [a, b, c, d, Math.round(e * 4) / 4, Math.round(f * 4) / 4];
