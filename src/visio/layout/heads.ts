// What stands at the ends of lines on a board. There are fewer kinds than Visio has, and they are always as large, as they are in
// Excalidraw: so a board shows what it is going to be there.
import { flatten } from '../../core/drawing/geometry/path.ts';
import type { PathData } from '../../core/paint/scene.ts';

export type Head = 'arrow' | 'bar' | 'circle' | 'circle_outline' | 'triangle' | 'triangle_outline' | 'diamond' | 'diamond_outline'
  | 'cardinality_many' | 'cardinality_one_or_many' | 'cardinality_exactly_one' | 'cardinality_zero_or_one' | 'cardinality_zero_or_many';

// The number that each has in Visio's list, of which it is the likest there.
export const HEAD_NUMBERS: Readonly<Record<Head, number>> = {
  arrow: 12, triangle: 4, triangle_outline: 16, circle: 10, circle_outline: 20, diamond: 11, diamond_outline: 22, bar: 24,
  cardinality_exactly_one: 25, cardinality_many: 27, cardinality_one_or_many: 28, cardinality_zero_or_many: 29, cardinality_zero_or_one: 30,
};
// And for all numbers of that list, from 0 on, what they are here.
const BY_NUMBER: readonly (Head | undefined)[] = [
  undefined, 'arrow', 'triangle', 'arrow', 'triangle', 'triangle', 'triangle', 'arrow', 'triangle', 'bar', 'circle', 'diamond', 'arrow', 'triangle', 'triangle_outline', 'triangle_outline', 'triangle_outline', 'triangle_outline', 'triangle_outline', 'triangle_outline',
  'circle_outline', 'diamond_outline', 'diamond_outline', 'bar', 'bar', 'cardinality_exactly_one', 'cardinality_exactly_one', 'cardinality_many', 'cardinality_one_or_many', 'cardinality_zero_or_many', 'cardinality_zero_or_one',
  'cardinality_zero_or_one', 'cardinality_zero_or_one', 'cardinality_zero_or_one', 'diamond_outline', 'circle', 'circle', 'circle', 'diamond', 'triangle', 'triangle_outline', 'circle_outline', 'circle', 'arrow', 'arrow', 'arrow',
];
export const headOf = (number: number): Head | undefined => BY_NUMBER[Math.trunc(number)] ?? (number > 0 ? 'arrow' : undefined);

type Spot = readonly [x: number, y: number];
export interface HeadPart { readonly path: PathData; readonly filled?: 'line' | 'board' } // with the color of the line, or of what is behind it

const LONG: Readonly<Partial<Record<Head, number>>> = { arrow: 25, diamond: 12, diamond_outline: 12 }, USUAL = 15, LEAST = 1e-6;
const DEGREE = Math.PI / 180, WIDE = 25 * DEGREE, NARROW = 20 * DEGREE;

// The head at the beginning of a way, with its tip there. `unit` is how many points a unit of the board has, `width` that of the line in points.
export function headAt(head: Head, way: PathData, unit: number, width: number): HeadPart[] {
  const points = flatten(way, 0.2 * unit)[0]?.points ?? [], tip = points[0], total = points.reduce((sum, point, i) => (i ? sum + Math.hypot(point[0] - points[i - 1]![0], point[1] - points[i - 1]![1]) : 0), 0);
  if (!tip || total < LEAST) return [];
  const isDiamond = head.startsWith('diamond'), size = Math.min((LONG[head] ?? USUAL) * unit, total * (isDiamond ? 0.25 : 0.5)), along = pointAfter(points, size), far = Math.hypot(along[0] - tip[0], along[1] - tip[1]) || 1, cos = (along[0] - tip[0]) / far, sin = (along[1] - tip[1]) / far;
  // `x` along the line, away from the tip, in units of the size
  const at = (x: number, y: number): Spot => [tip[0] + (x * cos - y * sin) * size, tip[1] + (x * sin + y * cos) * size];
  const lines = (...all: readonly (readonly Spot[])[]): PathData => all.flatMap((spots) => spots.map((spot, i) => [i ? 'L' : 'M', ...spot] as const)), closed = (...spots: readonly Spot[]): PathData => [...lines(spots), ['Z']];
  const side = Math.tan(WIDE), bar = (x: number): PathData => lines([at(x, -side), at(x, side)]), foot = (): PathData => lines([at(0, -side), at(1, 0), at(0, side)]), ring = (x: number, radius: number): PathData => circle(at(x, 0), radius);
  switch (head) {
    case 'arrow': { const x = Math.cos(NARROW), y = Math.sin(NARROW); return [{ path: lines([at(x, -y), tip, at(x, y)]) }]; }
    case 'bar': return [{ path: lines([at(0, -1), at(0, 1)]) }];
    case 'triangle': case 'triangle_outline': return [{ path: closed(tip, at(Math.cos(WIDE), -Math.sin(WIDE)), at(Math.cos(WIDE), Math.sin(WIDE))), filled: head === 'triangle' ? 'line' : 'board' }];
    case 'diamond': case 'diamond_outline': return [{ path: closed(tip, at(1, -side * 1.2), at(2, 0), at(1, side * 1.2)), filled: head === 'diamond' ? 'line' : 'board' }];
    case 'circle': case 'circle_outline': return [{ path: circle(tip, Math.max(0.5 * unit, (size + width - 2 * unit) / 2)), filled: head === 'circle' ? 'line' : 'board' }];
    case 'cardinality_many': return [{ path: foot() }];
    case 'cardinality_one_or_many': return [{ path: foot() }, { path: bar(1.3) }];
    case 'cardinality_exactly_one': return [{ path: bar(0.6) }, { path: bar(1) }];
    case 'cardinality_zero_or_one': return [{ path: ring(1.4, size * 0.4), filled: 'board' }, { path: bar(0.6) }];
    case 'cardinality_zero_or_many': return [{ path: foot() }, { path: ring(1.4, size * 0.4), filled: 'board' }];
  }
}

function pointAfter(points: readonly Spot[], length: number): Spot {
  let left = length;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!, [bx, by] = points[i]!, long = Math.hypot(bx - ax, by - ay);
    if (long >= left && long > 0) return [ax + (bx - ax) * left / long, ay + (by - ay) * left / long];
    left -= long;
  }
  return points.at(-1)!;
}

const ROUND = 0.5523;                      // where the points of a curve stand that is nearly a quarter of a circle
const circle = ([x, y]: Spot, r: number): PathData => {
  const c = r * ROUND;
  return [['M', x + r, y], ['C', x + r, y + c, x + c, y + r, x, y + r], ['C', x - c, y + r, x - r, y + c, x - r, y], ['C', x - r, y - c, x - c, y - r, x, y - r], ['C', x + c, y - r, x + r, y - c, x + r, y], ['Z']];
};
