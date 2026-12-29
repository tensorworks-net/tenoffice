// The way of a line from one shape to another: straight pieces, up and down or across, with as few corners as there can be,
// around what stands in between. The lines that it may go along are those beside every shape, in the middle between two, and
// through the ends; of all ways along these the shortest is taken, where a corner counts as a long way.
import type { Rect } from '../../core/paint/scene.ts';

export type Point = readonly [x: number, y: number];
export type Side = 'left' | 'top' | 'right' | 'bottom';

export interface RouteEnd {
  readonly at: Point;
  readonly side?: Side;                    // of its shape that the line leaves from. Absent: any
  readonly box?: Rect;                     // of its shape, which the line does not go through
}

export interface RouteOptions {
  readonly around?: readonly Rect[];       // other shapes
  readonly apart?: number;                 // how far from shapes the line keeps
}

const STEPS: Readonly<Record<Side, Point>> = { left: [-1, 0], top: [0, -1], right: [1, 0], bottom: [0, 1] };
const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const CORNER = 60, CROSSING = 4000;        // points of way that a corner, or going through a shape, is as bad as
const BESIDE = 0.1, OFF_MIDDLE = 0.02;     // what a way costs more where it runs along a shape instead of between two
const CLOSE = 0.5;                         // and where it is closer to one than it should be
const MOST_AROUND = 40;                    // shapes that are gone around

const grown = ({ x, y, width, height }: Rect, by: number): Rect => ({ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by });
const isIn = ({ x, y, width, height }: Rect, [px, py]: Point): boolean => px > x + 0.01 && px < x + width - 0.01 && py > y + 0.01 && py < y + height - 0.01;
const goesThrough = (box: Rect, [ax, ay]: Point, [bx, by]: Point): boolean =>
  Math.max(ax, bx) > box.x + 0.01 && Math.min(ax, bx) < box.x + box.width - 0.01 && Math.max(ay, by) > box.y + 0.01 && Math.min(ay, by) < box.y + box.height - 0.01;

const lines = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b).filter((value, i, all) => !i || value - all[i - 1]! > 0.01);
function indexOf(all: readonly number[], value: number): number { let best = 0; for (const [i, one] of all.entries()) if (Math.abs(one - value) < Math.abs(all[best]! - value)) best = i; return best; }

// Shapes that are turned or round have places for lines inside of their boxes. From there it first goes out of the box.
function outOf({ at: [x, y], side, box, ...end }: RouteEnd): RouteEnd {
  if (!side || !box) return { at: [x, y], ...(side && { side }), ...(box && { box }), ...end };
  const at: Point = side === 'left' ? [Math.min(x, box.x), y] : side === 'right' ? [Math.max(x, box.x + box.width), y] : side === 'top' ? [x, Math.min(y, box.y)] : [x, Math.max(y, box.y + box.height)];
  return { at, side, box };
}

export function routeBetween(start: RouteEnd, end: RouteEnd, options: RouteOptions = {}): Point[] {
  const way = [start.at, ...wayBetween(outOf(start), outOf(end), options), end.at].filter((point, i, all) => i === 0 || Math.hypot(point[0] - all[i - 1]![0], point[1] - all[i - 1]![1]) > 0.02 || i === all.length - 1);
  return way.filter((point, i) => i === 0 || i === way.length - 1 || !isBetween(way[i - 1]!, point, way[i + 1]!));
}

// First it is looked for as if nothing were in the way, and then again around what it would go through. What a line goes nowhere near
// is not looked at, so this is quick on large pages.
function wayBetween(start: RouteEnd, end: RouteEnd, { around = [], apart = 9 }: RouteOptions): Point[] {
  // What an end stands in or at, a container, say, is not in the way
  const zoneOf = (box: Rect): Zone => ({ box, zone: grown(box, apart - 0.5) });
  let left = around.flatMap((box) => (isIn(box, start.at) || isIn(box, end.at) ? [] : [zoneOf(box)])), others: readonly Zone[] = [];
  for (;;) {
    const way = wayAmong(start, end, others, apart), hit = hitBy(way, left);
    if (!hit.length || others.length >= MOST_AROUND) return way;
    others = [...others, ...hit].slice(0, MOST_AROUND);
    left = left.filter((one) => !hit.includes(one));
  }
}
function hitBy(way: readonly Point[], zones: readonly Zone[]): readonly Zone[] {
  const xs = way.map(([x]) => x), ys = way.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys), near = zones.filter(({ zone }) => covers(zone, left, top, right, bottom));
  return near.filter(({ zone }) => way.some((point, i) => i > 0 && goesThrough(zone, way[i - 1]!, point)));
}
interface Zone { readonly box: Rect; readonly zone: Rect } // a shape, and all that is too close to it
// The same as `goesThrough` for two points that stand in order.
const covers = ({ x, y, width, height }: Rect, ax: number, ay: number, bx: number, by: number): boolean => bx > x + 0.01 && ax < x + width - 0.01 && by > y + 0.01 && ay < y + height - 0.01;

function wayAmong(start: RouteEnd, end: RouteEnd, others: readonly Zone[], apart: number): Point[] {
  const [ax, ay] = start.at, [bx, by] = end.at, middle: Point = [(ax + bx) / 2, (ay + by) / 2];
  const own = [start.box, end.box].filter((box) => box !== undefined), isOnOther = own.length === 2 && (isIn(own[0]!, end.at) || isIn(own[1]!, start.at)), zones = [...(isOnOther ? [] : own.map((box): Zone => ({ box, zone: grown(box, apart - 0.5) }))), ...others], wide = [...own, ...others.map(({ box }) => box)].map((box) => grown(box, apart));
  const betweens = (from: 'x' | 'y', size: 'width' | 'height'): number[] => { // half way between the two shapes
    if (own.length < 2) return [];
    const [first, second] = [...own].sort((a, b) => a[from] - b[from]) as [Rect, Rect], gap = second[from] - first[from] - first[size];
    return gap > 0 ? [first[from] + first[size] + gap / 2] : [];
  };
  const freeX = [ax, bx, ...betweens('x', 'width')], freeY = [ay, by, ...betweens('y', 'height')];
  const xs = lines([...freeX, middle[0], ...wide.flatMap(({ x, width }) => [x, x + width])]), ys = lines([...freeY, middle[1], ...wide.flatMap(({ y, height }) => [y, y + height])]);
  const across = xs.length, count = across * ys.length, from = indexOf(ys, ay) * across + indexOf(xs, ax), to = indexOf(ys, by) * across + indexOf(xs, bx), pointAt = (node: number): Point => [xs[node % across]!, ys[Math.floor(node / across)]!];
  if (from === to) return [start.at, end.at];
  const extraAt = (all: readonly number[], free: readonly number[], between: number): number[] => all.map((value) => (free.some((one) => Math.abs(one - value) < 0.02) ? 0 : Math.abs(value - between) < 0.02 ? OFF_MIDDLE : BESIDE)), extraX = extraAt(xs, freeX, middle[0]), extraY = extraAt(ys, freeY, middle[1]);
  // What it costs to go from one place to the next, to the right (0) or down (1), is asked for more than once
  const costs = new Float64Array(count * 2).fill(-1), [endX, endY] = pointAt(to), left = (node: number): number => Math.abs(xs[node % across]! - endX) + Math.abs(ys[Math.floor(node / across)]! - endY);
  const step = (first: number, second: number, isAcross: boolean): number => {
    const at = first * 2 + (isAcross ? 0 : 1);
    if (costs[at]! >= 0) return costs[at]!;
    const [ax, ay] = pointAt(first), [bx, by] = pointAt(second), length = bx - ax + by - ay;
    let cost = length * (1 + (isAcross ? extraY[Math.floor(first / across)]! : extraX[first % across]!));
    for (const { box, zone } of zones) if (covers(zone, ax, ay, bx, by)) cost += covers(box, ax, ay, bx, by) ? CROSSING : length * CLOSE;
    return costs[at] = cost;
  };
  // A*: Dijkstra, but first where it is nearer to the end. Where one is and which way one came go together, for only then can
  // corners be counted
  const best = new Float64Array(count * 4).fill(Infinity), came = new Int32Array(count * 4).fill(-1), heap = new Heap();
  for (const [way, side] of SIDES.entries()) if (!start.side || start.side === side) { best[from * 4 + way] = 0; heap.push(from * 4 + way, left(from)); }
  let last = -1;
  for (let state = heap.pop(); state !== undefined; state = heap.pop()) {
    const { key } = state, node = Math.floor(key / 4), way = key % 4, cost = best[key]!;
    if (state.cost > cost + left(node) + 1e-6) continue;
    if (node === to) { last = key; break; }
    for (const [next, side] of SIDES.entries()) {
      if ((next + 2) % 4 === way || (node === from && next !== way)) continue; // not back
      const [dx, dy] = STEPS[side], column = node % across + dx, row = Math.floor(node / across) + dy;
      if (column < 0 || column >= across || row < 0 || row >= ys.length) continue;
      const other = row * across + column;
      let added = step(Math.min(node, other), Math.max(node, other), dx !== 0) + (next === way ? 0 : CORNER);
      if (other === to && end.side && (SIDES.indexOf(end.side) + 2) % 4 !== next) added += CORNER * 3; // it comes in from outside
      const at = other * 4 + next;
      if (cost + added < best[at]! - 1e-9) { best[at] = cost + added; came[at] = key; heap.push(at, cost + added + left(other)); }
    }
  }
  if (last < 0) return [start.at, end.at];
  const way: Point[] = [];
  for (let key = last; key >= 0; key = came[key]!) way.unshift(pointAt(Math.floor(key / 4)));
  return [start.at, ...way.slice(1, -1), end.at];
}

const isBetween = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point): boolean => (Math.abs(ax - bx) < 0.02 && Math.abs(bx - cx) < 0.02) || (Math.abs(ay - by) < 0.02 && Math.abs(by - cy) < 0.02);

class Heap {
  readonly #items: { readonly key: number; readonly cost: number }[] = [];

  push(key: number, cost: number): void {
    const items = this.#items, item = { key, cost };
    let at = items.length;
    items.push(item);
    while (at) { const up = (at - 1) >> 1; if (items[up]!.cost <= cost) break; items[at] = items[up]!; at = up; }
    items[at] = item;
  }

  pop(): { readonly key: number; readonly cost: number } | undefined {
    const items = this.#items, [first] = items, item = items.pop();
    if (!item || !items.length) return first;
    let at = 0;
    for (;;) {
      let down = 2 * at + 1;
      if (down >= items.length) break;
      if (down + 1 < items.length && items[down + 1]!.cost < items[down]!.cost) down++;
      if (items[down]!.cost >= item.cost) break;
      items[at] = items[down]!;
      at = down;
    }
    items[at] = item;
    return first;
  }
}
