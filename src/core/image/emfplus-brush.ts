// EMF+ brushes as paints of a scene.
import type { Rgba } from '../color.ts';
import { equal } from '../equal.ts';
import { patternPaint } from '../drawing/paint/patterns.ts';
import { pathBounds } from '../paint/bounds.ts';
import {
  IDENTITY, multiply, solid, transformPoint, translation,
  type GradientPaint, type GradientStop, type Item, type Matrix, type Paint, type PathData, type PatternPaint, type Rect,
} from '../paint/scene.ts';
import { asRect, covers, transformPath } from './clip.ts';
import type { Blend, Point, PlusBrush } from './emfplus-objects.ts';
import type { Recorder } from './recorder.ts';
import { shadedTriangle } from './triangles.ts';

// HatchStyle…, by the names DrawingML gave the same patterns.
const HATCHES = ('horz vert dnDiag upDiag cross diagCross pct5 pct10 pct20 pct25 pct30 pct40 pct50 pct60 pct70 pct75 pct80 pct90 ltDnDiag ltUpDiag dkDnDiag dkUpDiag '
  + 'wdDnDiag wdUpDiag ltVert ltHorz narVert narHorz dkVert dkHorz dashDnDiag dashUpDiag dashHorz dashVert smConfetti lgConfetti zigZag wave diagBrick horzBrick '
  + 'weave plaid divot dotGrid dotDmnd shingle trellis sphere smGrid smCheck lgCheck openDmnd solidDmnd').split(' ');

const FLIP_ACROSS = 1, FLIP_DOWN = 2, CLAMP = 4;                                 // WrapMode…

// `shape` is what it will fill, in points, and `matrix` takes the brush's units there.
export function brushPaint(brush: PlusBrush, matrix: Matrix, shape: PathData, recorder: Recorder): Paint | undefined {
  switch (brush.type) {
    case 'solid': return brush.color[3] > 0 ? solid(brush.color) : undefined;
    case 'hatch': return patternPaint(HATCHES[brush.style] ?? 'pct50', brush.fore, brush.back);
    case 'texture': return texture(brush, multiply(matrix, brush.transform), recorder);
    case 'linear': return linear(brush, multiply(matrix, brush.transform), shape, recorder);
    case 'path': return aroundCenter(brush, multiply(matrix, brush.transform), shape, recorder);
  }
}

// The one color that text gets, which is seldom filled with more.
export function brushColor(brush: PlusBrush): Rgba {
  switch (brush.type) {
    case 'solid': return brush.color;
    case 'hatch': return brush.fore;
    case 'texture': return [128, 128, 128, 1];
    default: return brush.stops[brush.stops.length >> 1]!.color;
  }
}

const inOrder = (stops: readonly Blend[]): GradientStop[] => stops.map(({ at, color }) => ({ at: Math.max(0, Math.min(1, at)), color })).sort((a, b) => a.at - b.at);

function linear({ rect: [x, y, width], stops, wrap }: PlusBrush & { type: 'linear' }, matrix: Matrix, shape: PathData, recorder: Recorder): Paint {
  const from = transformPoint(matrix, x, y), end = transformPoint(matrix, x + width, y);
  // Lines of one color stay so when the matrix skews, which the direction across them does not.
  const [, , c, d] = matrix, length = Math.hypot(c, d) || 1, along: Point = [c / length, d / length];
  const skew = (end[0] - from[0]) * along[0] + (end[1] - from[1]) * along[1];
  const across: Point = [end[0] - from[0] - skew * along[0], end[1] - from[1] - skew * along[1]];
  const square = across[0] ** 2 + across[1] ** 2;
  if (!square) return solid(stops[0]!.color);

  // It repeats on both sides of its rectangle. The stops do so instead, as often as the shape needs it.
  const place = (at: number): [number, number] => [from[0] + across[0] * at, from[1] + across[1] * at];
  let first = 0, last = 1;
  if (wrap !== CLAMP) {
    for (const command of shape) {
      if (command.length === 1) continue;
      const [px, py] = command.slice(-2) as [number, number], at = ((px - from[0]) * across[0] + (py - from[1]) * across[1]) / square;
      first = Math.min(first, Math.floor(at + 0.01));
      last = Math.max(last, Math.ceil(at - 0.01));
    }
  }
  if (last - first > 100) return solid(stops[0]!.color);
  recorder.spendPath((last - first) * stops.length);
  const count = last - first, once = inOrder(stops), back = inOrder(stops.map(({ at, color }) => ({ at: 1 - at, color })));
  const all = Array.from({ length: count }, (_, i) => ((i + first) % 2 && wrap & FLIP_ACROSS && wrap !== CLAMP ? back : once).map(({ at, color }) => ({ at: (i + at) / count, color })));
  return { type: 'linear', from: place(first), to: place(last), stops: all.flat() };
}

function aroundCenter(brush: PlusBrush & { type: 'path' }, matrix: Matrix, shape: PathData, recorder: Recorder): Paint {
  recorder.spendPath(brush.boundary.length + brush.stops.length);
  const { boundary, wrap } = brush, triangles = trianglesOf(brush, recorder);
  if (triangles) return tiled({ type: 'group', items: triangles }, pathBounds(boundary), wrap, matrix);
  if (wrap === CLAMP || covers(pathBounds(transformPath(boundary, matrix)), pathBounds(shape))) return inside(brush, matrix);
  return tiled({ type: 'path', path: boundary, fill: inside(brush, IDENTITY) }, pathBounds(boundary), wrap, matrix);
}

// From the center to each side, if the corners have colors of their own.
function trianglesOf({ center, boundary, around, stops }: PlusBrush & { type: 'path' }, recorder: Recorder): Item[] | undefined {
  const corners = boundary.filter((command) => command[0] === 'M' || command[0] === 'L').map(([, x, y]): Point => [x, y]);
  if (around.length < 2 || corners.length < 3 || corners.length + 1 < boundary.length || equal(around, around.map(() => around[0]))) return undefined;
  const middle = stops.at(-1)!.color, color = (i: number): Rgba => around[Math.min(i, around.length - 1)]!;
  return corners.map((corner, i) => {
    const next = (i + 1) % corners.length;
    return shadedTriangle([center, corner, corners[next]!], [middle, color(i), color(next)], recorder);
  });
}

function inside({ center, boundary, stops, focus }: PlusBrush & { type: 'path' }, matrix: Matrix): GradientPaint {
  const inwards = inOrder(stops.map(({ at, color }) => ({ at: 1 - at, color })));
  const outline = transformPath(boundary, matrix), bounds = asRect(outline), [x, y] = transformPoint(matrix, ...center);
  if (bounds) {
    const width = bounds.width * focus[0], height = bounds.height * focus[1];
    return { type: 'box', bounds, focus: { x: x - width / 2, y: y - height / 2, width, height }, stops: inwards };
  }
  // Anything else is taken for an ellipse, as it mostly is.
  const { width, height } = pathBounds(boundary), inner = (focus[0] + focus[1]) / 2;
  return {
    type: 'radial', center: [0, 0], radius: 1, transform: multiply(matrix, [width / 2 || 1, 0, 0, height / 2 || 1, ...center]),
    stops: inwards.map(({ at, color }) => ({ at: inner + at * (1 - inner), color })),
  };
}

function texture({ image, wrap }: PlusBrush & { type: 'texture' }, transform: Matrix, recorder: Recorder): Paint | undefined {
  if (image?.type !== 'image') return undefined;
  const { width, height } = image;
  const bounds = { x: 0, y: 0, width, height };
  return tiled({ type: 'image', image: recorder.keep(image.picture), bounds }, bounds, wrap, transform);
}

function tiled(content: Item, { x, y, width, height }: Rect, wrap: number, matrix: Matrix): PatternPaint {
  const transform = multiply(matrix, translation(x, y)), item: Item = x || y ? { type: 'group', transform: translation(-x, -y), items: [content] } : content;
  if (wrap === CLAMP || !wrap) return { type: 'pattern', tile: [item], width, height, transform };
  // Every second one is turned over: together they are a tile of twice the size.
  const right: Matrix = wrap & FLIP_ACROSS ? [-1, 0, 0, 1, 2 * width, 0] : [1, 0, 0, 1, width, 0], down: Matrix = wrap & FLIP_DOWN ? [1, 0, 0, -1, 0, 2 * height] : [1, 0, 0, 1, 0, height];
  const tile: Item[] = [item, ...[right, down, multiply(right, down)].map((transform): Item => ({ type: 'group', transform, items: [item] }))];
  return { type: 'pattern', tile, width: 2 * width, height: 2 * height, transform };
}
