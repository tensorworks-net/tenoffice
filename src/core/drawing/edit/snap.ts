// Snapping: what a box that is being moved or resized could be aligned with. The result says by how much to correct it,
// and what to draw so that one sees with what it is aligned: lines, and the gaps that are now the same.
import type { Rect } from '../../paint/scene.ts';

export type Axis = 'x' | 'y';

export interface SnapLine {
  readonly axis: Axis;                     // 'x': an upright line at this x
  readonly at: number;
  readonly from: number;                   // from here to there it touches what is aligned
  readonly to: number;
}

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

export interface SnapOptions {
  readonly within?: Rect;                  // the slide: its edges and middle
  readonly guides?: readonly { readonly direction: 'horizontal' | 'vertical'; readonly at: number }[];
  readonly grid?: number;                  // where nothing else is near
  readonly tolerance?: number;             // in points on the page: divide by the zoom
  readonly edges?: { readonly x?: readonly number[]; readonly y?: readonly number[] }; // which parts of the box may snap: 0 its start, 0.5 its middle, 1 its end. When resizing, only the side that moves
}

const EXTENT = { x: 'width', y: 'height' } as const, OTHER = { x: 'y', y: 'x' } as const;
const EVERY = [0, 0.5, 1];
const end = (rect: Rect, axis: Axis): number => rect[axis] + rect[EXTENT[axis]];
const at = (rect: Rect, axis: Axis, share: number): number => rect[axis] + rect[EXTENT[axis]] * share;

export function snap(box: Rect, others: readonly Rect[], options: SnapOptions = {}): Snap {
  const dx = nearest(box, others, 'x', options), dy = nearest(box, others, 'y', options);
  const placed = { ...box, x: box.x + dx, y: box.y + dy };
  return {
    dx, dy,
    lines: [...linesOn('x', placed, others, options), ...linesOn('y', placed, others, options)],
    gaps: [...gapsOn('x', placed, others, options), ...gapsOn('y', placed, others, options)],
  };
}

// ---- how far ----

function nearest(box: Rect, others: readonly Rect[], axis: Axis, options: SnapOptions): number {
  const { tolerance = 5, edges, grid } = options, shares = edges?.[axis] ?? EVERY;
  let best = Infinity;
  const offer = (by: number): void => {
    if (Math.abs(by) < Math.abs(best)) best = by;
  };
  const stops = stopsOf(others, axis, options);
  for (const share of shares) for (const stop of stops) offer(stop - at(box, axis, share));
  if (!edges) for (const gap of evenPlaces(box, others, axis)) offer(gap - box[axis]);
  if (Math.abs(best) <= tolerance) return best;
  if (!grid || !shares.length) return 0;
  const edge = at(box, axis, shares[0]!);
  return Math.round(edge / grid) * grid - edge;
}

const stopsOf = (others: readonly Rect[], axis: Axis, { within, guides = [] }: SnapOptions): number[] => [
  ...[...others, ...(within ? [within] : [])].flatMap((other) => EVERY.map((share) => at(other, axis, share))),
  ...guides.flatMap((guide) => ((guide.direction === 'vertical') === (axis === 'x') ? guide.at : [])),
];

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

function linesOn(axis: Axis, box: Rect, others: readonly Rect[], options: SnapOptions): SnapLine[] {
  const across = OTHER[axis], lines = new Map<number, SnapLine>();
  const shares = options.edges?.[axis] ?? EVERY;
  const add = (stop: number, from: number, to: number): void => {
    const key = Math.round(stop * 100), known = lines.get(key);
    lines.set(key, { axis, at: stop, from: Math.min(from, known?.from ?? from), to: Math.max(to, known?.to ?? to) });
  };
  for (const stop of new Set(stopsOf(others, axis, options))) {
    if (!shares.some((share) => same(at(box, axis, share), stop))) continue;
    add(stop, box[across], end(box, across));
    for (const other of others) if (EVERY.some((share) => same(at(other, axis, share), stop))) add(stop, other[across], end(other, across));
    const { within, guides = [] } = options;
    if (within && (EVERY.some((share) => same(at(within, axis, share), stop)) || guides.some((guide) => same(guide.at, stop)))) add(stop, within[across], end(within, across));
  }
  return [...lines.values()].sort((a, b) => a.at - b.at);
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
