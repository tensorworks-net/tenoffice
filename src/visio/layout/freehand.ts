// A stroke of a pen that is thicker where it was pressed, or, where nobody knows how hard it was, where it went slowly. What is
// drawn is its outline.
import { distance, type Point } from '../../core/drawing/geometry/path.ts';
import type { PathCommand, PathData } from '../../core/paint/scene.ts';

const FOLLOWS = 0.575;                     // of the way to the next point: a hand trembles, and its line should not
const WIDTH = 4.25, THIN = 0.6;            // the radius at full pressure, by the width of the line; how much of it goes by the pressure
const EASE = 0.275;                        // how fast the pressure that is made up follows how fast the pen is

const radiusAt = (pressure: number, width: number): number => width * WIDTH * Math.sin((Math.PI / 2) * (0.5 - THIN * (0.5 - pressure)));
const dot = ([x, y]: Point, r: number): PathData => { const c = r * 0.5523; return [['M', x + r, y], ['C', x + r, y + c, x + c, y + r, x, y + r], ['C', x - c, y + r, x - r, y + c, x - r, y], ['C', x - r, y - c, x - c, y - r, x, y - r], ['C', x + c, y - r, x + r, y - c, x + r, y], ['Z']]; };

// `pressures` from 0 to 1, one for each point. `width` is that of the line in points.
export function penStroke(points: readonly Point[], width: number, pressures?: readonly number[]): PathData {
  const path: Point[] = [], radii: number[] = [], full = width * WIDTH;
  let pressure = 0.5;
  for (const [i, point] of points.entries()) {
    const before = path.at(-1), isLast = i === points.length - 1, at: Point = before && !isLast ? [before[0] + (point[0] - before[0]) * FOLLOWS, before[1] + (point[1] - before[1]) * FOLLOWS] : point, gone = before ? distance(before, at) : 0;
    if (before && gone < full * 0.02 && !isLast) continue;
    if (pressures) pressure = pressures[i] ?? pressure;
    else if (before) { const speed = Math.min(1, gone / (full || 1)); pressure = Math.min(1, pressure + (1 - speed - pressure) * speed * EASE); }
    path.push(at);
    radii.push(Math.max(width * 0.2, radiusAt(Math.max(0, Math.min(1, pressure)), width)));
  }
  const first = path[0], last = path.at(-1);
  if (!first || !last) return [];
  if (path.length < 2 || path.every((point) => distance(point, first) < 1e-6)) return dot(first, radii[0]!);
  const left: Point[] = [], right: Point[] = [];
  for (const [i, [x, y]] of path.entries()) {
    const [px, py] = path[Math.max(0, i - 1)]!, [nx, ny] = path[Math.min(path.length - 1, i + 1)]!, r = radii[i]!, into = Math.hypot(x - px, y - py), out = Math.hypot(nx - x, ny - y);
    const ux = (into ? (x - px) / into : 0) + (out ? (nx - x) / out : 0), uy = (into ? (y - py) / into : 0) + (out ? (ny - y) / out : 0), long = Math.hypot(ux, uy);
    if (long < 0.6 && into && out) {       // it turns back on itself: round the end of the way there
      const from = Math.atan2(y - py, x - px);
      for (let k = 0; k <= 4; k++) { const angle = from - Math.PI / 2 + (Math.PI * k) / 4; left.push([x + r * Math.cos(angle), y + r * Math.sin(angle)]); }
      right.push([x + r * Math.cos(from + Math.PI / 2), y + r * Math.sin(from + Math.PI / 2)], [x + r * Math.cos(from - Math.PI / 2), y + r * Math.sin(from - Math.PI / 2)]);
      continue;
    }
    if (!long) continue;
    const across = (uy / long) * r, down = (-ux / long) * r;
    left.push([x + across, y + down]);
    right.push([x - across, y - down]);
  }
  return smooth([...left, ...cap(last, left.at(-1)!, radii.at(-1)!), ...right.reverse(), ...cap(first, right.at(-1)!, radii[0]!)]);
}

// Half a circle around an end, from a point of it on.
function cap([x, y]: Point, [fromX, fromY]: Point, r: number): Point[] {
  const from = Math.atan2(fromY - y, fromX - x);
  return Array.from({ length: 5 }, (_, i) => { const angle = from + (Math.PI * (i + 1)) / 6; return [x + r * Math.cos(angle), y + r * Math.sin(angle)] as const; });
}

const short = (value: number): number => Math.round(value * 100) / 100;

// A closed line that touches the middle of each side of a polygon, and bends toward its corners.
function smooth(points: readonly Point[]): PathData {
  const between = (a: Point, b: Point): Point => [short((a[0] + b[0]) / 2), short((a[1] + b[1]) / 2)], start = between(points.at(-1)!, points[0]!), out: PathCommand[] = [['M', ...start]];
  for (const [i, point] of points.entries()) out.push(['Q', short(point[0]), short(point[1]), ...between(point, points[(i + 1) % points.length]!)]);
  out.push(['Z']);
  return out;
}
