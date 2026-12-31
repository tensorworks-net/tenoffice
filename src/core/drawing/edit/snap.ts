// Snapping: what a box that is being moved or resized could be aligned with. The result says by how much to correct it,
// and what to draw so that one sees with what it is aligned: lines, and the gaps that are now the same.
import type { Rect } from '../../paint/scene.ts';
import type { Point } from './transform.ts';

export type Axis = 'x' | 'y';

export interface SnapLine {
  readonly axis: Axis;                     // 'x': an upright line at this x
  readonly at: number;
  readonly from: number;                   // from here to there it touches what is aligned
  readonly to: number;
}

// A distance that there is twice: between two boxes, or how large one is.
export interface SnapGap {
  readonly axis: Axis;                     // 'x': a distance sideways
  readonly from: number;
  readonly to: number;
  readonly at: number;                     // where to draw it on the other axis
}

export interface Snap {
  readonly dx: number;
  readonly dy: number;
  readonly lines: readonly SnapLine[];
  readonly gaps: readonly SnapGap[];
}

export type SnapGuide =
  | { readonly direction: 'horizontal' | 'vertical'; readonly at: number }
  | { readonly direction: 'point'; readonly at: Point }
  | { readonly direction: 'angled'; readonly at: Point; readonly angle: number }; // clockwise radians

export interface SnapOptions {
  readonly within?: Rect;                  // the slide: its edges and middle
  readonly guides?: readonly SnapGuide[];
  readonly grid?: number;                  // where nothing else is near
  readonly tolerance?: number;             // in points on the page: divide by the zoom
  readonly edges?: { readonly x?: readonly number[]; readonly y?: readonly number[] }; // which parts of the box may snap: 0 its start, 0.5 its middle, 1 its end. When resizing, only the side that moves
  readonly sizes?: boolean;                // where one edge snaps, the box can become as large as another too
}

const EXTENT = { x: 'width', y: 'height' } as const, OTHER = { x: 'y', y: 'x' } as const;
const EVERY = [0, 0.5, 1];
const end = (rect: Rect, axis: Axis): number => rect[axis] + rect[EXTENT[axis]];
const at = (rect: Rect, axis: Axis, share: number): number => rect[axis] + rect[EXTENT[axis]] * share;

export function snap(box: Rect, others: readonly Rect[], options: SnapOptions = {}): Snap {
  const target = options.guides?.length ? snapTogether(box, options) : undefined;
  const dx = target?.[0] ?? nearest(box, others, 'x', options), dy = target?.[1] ?? nearest(box, others, 'y', options);
  const placed = { ...box, x: box.x + dx, y: box.y + dy }, sized = options.sizes ? { ...box, ...pulled(box, 'x', dx, options), ...pulled(box, 'y', dy, options) } : undefined;
  const gaps = (axis: Axis): SnapGap[] => (sized ? sizesOn(axis, sized, others, options) : gapsOn(axis, placed, others, options));
  return { dx, dy, lines: [...linesOn('x', placed, others, options), ...linesOn('y', placed, others, options)], gaps: [...gaps('x'), ...gaps('y')] };
}

// ---- how far ----

function nearest(box: Rect, others: readonly Rect[], axis: Axis, options: SnapOptions): number {
  const { tolerance = 5, edges, grid } = options, shares = edges?.[axis] ?? EVERY;
  let best = Infinity;
  const offer = (by: number): void => {
    if (Math.abs(by) < Math.abs(best)) best = by;
  };
  const places = shares.map((share) => at(box, axis, share)), extent = EXTENT[axis], side = sideOf(axis, options);
  for (const other of options.within ? [...others, options.within] : others) {
    const start = other[axis], size = other[extent];
    for (const place of places) { offer(start - place); offer(start + size / 2 - place); offer(start + size - place); }
    if (side && size && other !== options.within) offer(side * (size - box[extent]));
  }
  for (const guide of guidesOn(axis, options)) for (const place of places) offer(guide - place);
  if (!edges) for (const gap of evenPlaces(box, others, axis)) offer(gap - box[axis]);
  if (Math.abs(best) <= tolerance) return best;
  if (!grid || !shares.length) return 0;
  const edge = at(box, axis, shares[0]!);
  return Math.round(edge / grid) * grid - edge;
}

const guidesOn = (axis: Axis, { guides = [] }: SnapOptions): number[] => guides.flatMap((guide) => guide.direction === (axis === 'x' ? 'vertical' : 'horizontal') ? [guide.at] : []);

// Guide points and oblique lines constrain both axes together. Taking one
// coordinate independently would extend a point into two infinite lines.
function snapTogether(box: Rect, { guides, edges, tolerance = 5 }: SnapOptions): Point | undefined {
  let best: Point | undefined, distance = Infinity;
  for (const guide of guides ?? []) {
    if (guide.direction !== 'point' && guide.direction !== 'angled') continue;
    const [x, y] = guide.at, normal = guide.direction === 'angled' ? [-Math.sin(guide.angle), Math.cos(guide.angle)] as const : undefined;
    for (const along of edges?.x ?? EVERY) for (const down of edges?.y ?? EVERY) {
      const dx = x - at(box, 'x', along), dy = y - at(box, 'y', down);
      const dot = normal ? dx * normal[0] + dy * normal[1] : 0;
      const by = normal ? Math.abs(dot) : Math.hypot(dx, dy);
      if (by <= tolerance && by < distance) {
        best = normal ? [normal[0] * dot, normal[1] * dot] : [dx, dy];
        distance = by;
      }
    }
  }
  return best;
}

// ---- the same sizes ----

// Which way the one edge that may snap leads out of the box, if its size is to be looked at.
function sideOf(axis: Axis, { sizes, edges }: SnapOptions): 1 | -1 | undefined {
  const [share, more] = edges?.[axis] ?? [];
  return sizes && more === undefined && (share === 0 || share === 1) ? (share ? 1 : -1) : undefined;
}

// The box with that edge moved.
function pulled(box: Rect, axis: Axis, by: number, options: SnapOptions): Partial<Rect> {
  const side = sideOf(axis, options), extent = EXTENT[axis];
  return side ? { [axis]: side > 0 ? box[axis] : box[axis] + by, [extent]: box[extent] + side * by } : {};
}

// How large the box is and the nearest of those that are as large.
function sizesOn(axis: Axis, box: Rect, others: readonly Rect[], options: SnapOptions): SnapGap[] {
  const extent = EXTENT[axis], across = OTHER[axis];
  if (!sideOf(axis, options)) return [];
  const away = (other: Rect): number => Math.hypot(at(other, 'x', 0.5) - at(box, 'x', 0.5), at(other, 'y', 0.5) - at(box, 'y', 0.5));
  const nearest = others.filter((other) => same(other[extent], box[extent])).reduce<Rect | undefined>((best, other) => (best && away(best) <= away(other) ? best : other), undefined);
  return nearest ? [nearest, box].map((one) => ({ axis, from: one[axis], to: end(one, axis), at: at(one, across, 0.5) })) : [];
}

// ---- the same distances ----

// The neighbors of a box along an axis: what lies beside it, not above or below.
const beside = (box: Rect, others: readonly Rect[], axis: Axis): Rect[] => {
  const across = OTHER[axis];
  return others.filter((other) => other[across] < end(box, across) && box[across] < end(other, across)).sort((a, b) => a[axis] - b[axis]);
};

// Where the box could start so that it is in the middle of two others, or as far from one as that is from the next.
function evenPlaces(box: Rect, others: readonly Rect[], axis: Axis): number[] {
  const row = beside(box, others, axis), size = box[EXTENT[axis]], places: number[] = [];
  for (let i = 0; i + 1 < row.length; i++) {
    const [first, second] = [row[i]!, row[i + 1]!], gap = second[axis] - end(first, axis);
    if (gap < 0) continue;
    if (gap >= size) places.push(end(first, axis) + (gap - size) / 2);
    places.push(end(second, axis) + gap, first[axis] - gap - size);
  }
  return places;
}

// ---- what to draw ----

const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;

// There may be thousands of others: those that are aligned are found in one go.
function linesOn(axis: Axis, box: Rect, others: readonly Rect[], options: SnapOptions): SnapLine[] {
  const { edges, within } = options, across = OTHER[axis], extent = EXTENT[axis], places = new Set((edges?.[axis] ?? EVERY).map((share) => at(box, axis, share)));
  return [...places].sort((a, b) => a - b).flatMap((place) => {
    const touches = ({ [axis]: start, [extent]: size }: Rect): boolean => same(start, place) || same(start + size / 2, place) || same(start + size, place);
    const aligned = others.filter(touches), isOnGuide = guidesOn(axis, options).some((guide) => same(guide, place));
    if (within && (isOnGuide || touches(within))) aligned.push(within);
    if (!aligned.length && !isOnGuide) return [];
    const [from, to] = aligned.reduce(([from, to], rect) => [Math.min(from, rect[across]), Math.max(to, end(rect, across))], [box[across], end(box, across)]);
    return [{ axis, at: place, from: from!, to: to! }];
  });
}

function gapsOn(axis: Axis, box: Rect, others: readonly Rect[], { edges }: SnapOptions): SnapGap[] {
  if (edges) return [];
  const across = OTHER[axis], row = [...beside(box, others, axis), box].sort((a, b) => a[axis] - b[axis]);
  const gaps = row.slice(1).map((next, i) => ({ before: row[i]!, next, size: next[axis] - end(row[i]!, axis) }));
  const own = gaps.filter(({ before, next, size }) => size > 0 && (before === box || next === box));
  return gaps.filter((gap) => own.some((one) => same(one.size, gap.size)) && gaps.some((other) => other !== gap && same(other.size, gap.size) && (own.includes(gap) || own.includes(other))))
    .map(({ before, next }) => {
      const from = Math.max(before[across], next[across]), to = Math.min(end(before, across), end(next, across));
      return { axis, from: end(before, axis), to: next[axis], at: (from + to) / 2 };
    });
}
