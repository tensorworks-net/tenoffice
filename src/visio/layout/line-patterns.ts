// A custom line pattern is a master laid along a path. A copy can stay rigid,
// bend with the line, or stretch from one end to the other.
import { distance, flatten, type Point, type Polyline } from '../../core/drawing/geometry/path.ts';
import { IDENTITY, invertMatrix, multiply, transformPoint, type Item, type Matrix, type PathCommand, type PathData, type Scene, type Stroke } from '../../core/paint/scene.ts';
import type { PageSize } from '../resolve/pages.ts';
import type { Motif } from './patterns.ts';

// The perpendicular at each vertex. Where two pieces meet, their offsets have
// to meet too. Limit the miter at an acute turn, especially on a line that doubles back.
interface Station {
  readonly at: number;
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

function trackOf({ points, closed }: Polyline): Station[] {
  const n = points.length, path: Station[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = points[i]!, prev = points[i - 1] ?? (closed ? points[n - 1] : undefined);
    const next = points[i + 1] ?? (closed ? points[0] : undefined);
    const before = prev ? Math.hypot(x - prev[0], y - prev[1]) : 0, after = next ? Math.hypot(next[0] - x, next[1] - y) : 0;
    if (i) at += before;
    const a = prev && before ? (x - prev[0]) / before : 0, b = prev && before ? (y - prev[1]) / before : 0;
    const c = next && after ? (next[0] - x) / after : 0, d = next && after ? (next[1] - y) / after : 0;
    const divisor = Math.max(0.125, 1 + a * c + b * d);
    path.push({ at, x, y, nx: -(b + d) / divisor, ny: (a + c) / divisor });
  }
  if (closed && n > 1) path.push({ ...path[0]!, at: at + distance(points[n - 1]!, points[0]!) });
  return path;
}

// Locate a point by distance along the line. Art outside the design box may
// reach past the start or end, so extrapolate on the first and last piece.
function section(path: readonly Station[], at: number): number {
  let lo = 0, hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (path[mid]!.at <= at) lo = mid; else hi = mid;
  }
  return lo;
}

function across(path: readonly Station[], index: number, at: number, offset: number): Point {
  const a = path[index]!, b = path[index + 1]!, t = (at - a.at) / (b.at - a.at);
  const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
  return [x + (a.nx + (b.nx - a.nx) * t) * offset, y + (a.ny + (b.ny - a.ny) * t) * offset];
}

// A rigid copy sits on the tangent at its pin.
function pose(path: readonly Station[], at: number, sx: number, sy: number, { pinX, pinY }: Motif): Matrix {
  const i = section(path, at), a = path[i]!, b = path[i + 1]!, [x, y] = across(path, i, at, 0);
  const cos = (b.x - a.x) / (b.at - a.at), sin = (b.y - a.y) / (b.at - a.at);
  return [cos * sx, sin * sx, -sin * sy, cos * sy, x - cos * sx * pinX + sin * sy * pinY, y - sin * sx * pinX - cos * sy * pinY];
}

// Limit work for a minute repeat distance or a complex master. A line that
// cannot be patterned within these limits retains its ordinary stroke.
const MAX_COPIES = 20_000, MAX_COMMANDS = 1_000_000;
const costs = new WeakMap<Scene, number>();
function costOf(scene: Scene): number {
  let cost = costs.get(scene);
  if (cost === undefined) {
    cost = 1;
    for (const item of scene) cost += item.type === 'path' ? item.path.length : item.type === 'group' ? costOf(item.items) + (item.clip?.length ?? 0) : 1;
    costs.set(scene, cost);
  }
  return cost;
}

interface Bend {
  readonly path: readonly Station[];
  readonly start: number;
  readonly sx: number;
  readonly sy: number;
  readonly pinY: number;
  readonly pose: Matrix;
  readonly outlines: Map<PathData, Polyline[]>;
  readonly budget: { left: number };
}

// Split long edges at every vertex of the guide. Mapping endpoints alone
// would straighten a long piece of a border, or even collapse a closed loop.
function bentPath(outline: PathData, frame: Matrix, bend: Bend): PathData {
  const { path, start, sx, sy, pinY, pose, outlines, budget } = bend;
  if (budget.left < 0) return [];
  let parts = outlines.get(outline);
  if (!parts) outlines.set(outline, parts = flatten(outline, 0.1 / Math.max(sx, sy)));
  const back = invertMatrix(multiply(pose, frame)), commands: PathCommand[] = [];
  for (const { points, closed } of parts) {
    let index = 0, previous = 0, offset = 0;
    for (let j = 0; j < points.length + (closed ? 1 : 0); j++) {
      const [x, y] = transformPoint(frame, ...(points[j] ?? points[0]!)), at = start + x * sx, side = (y - pinY) * sy;
      const next = section(path, at);
      budget.left -= 1 + (j ? Math.abs(next - index) : 0);
      if (budget.left < 0) return [];
      if (j && next !== index) {
        const step = next < index ? -1 : 1;
        for (let k = index; k !== next; k += step) {
          const knot = path[step < 0 ? k : k + 1]!;
          if (knot.at === previous || knot.at === at) continue;
          const by = offset + (side - offset) * (knot.at - previous) / (at - previous);
          commands.push(['L', ...transformPoint(back, knot.x + knot.nx * by, knot.y + knot.ny * by)]);
        }
      }
      const point = across(path, next, at, side);
      commands.push([j ? 'L' : 'M', ...transformPoint(back, ...point)]);
      previous = at;
      offset = side;
      index = next;
    }
    if (closed) commands.push(['Z']);
  }
  return commands;
}

// Keep the group's coordinate system so that strokes, fills, clipping, and
// opacity remain attached to the artwork. Text and pictures stay on the tangent.
function bent(scene: Scene, frame: Matrix, bend: Bend): Scene {
  return scene.map((item): Item => {
    if (item.type === 'path') return { ...item, path: bentPath(item.path, frame, bend) };
    if (item.type !== 'group') return item;
    const inside = item.transform ? multiply(frame, item.transform) : frame;
    return { ...item, items: bent(item.items, inside, bend), ...(item.clip && { clip: bentPath(item.clip, inside, bend) }) };
  });
}

function repeats(line: PathData, pattern: Motif, scale: number): Scene | undefined {
  const { flags, items, width, pinX, pinY } = pattern, mode = flags & 0x30;
  const copies: Item[] = [], budget = { left: MAX_COMMANDS }, cost = costOf(items);
  let count = 0;
  for (const part of flatten(line)) {
    if (part.points.length < 2) continue;
    const path = trackOf(part), length = path.at(-1)!.at;
    const n = mode === 0x20 ? 1 : Math.max(1, Math.round(length / (width * scale)));
    count += n;
    if (!(length > 0) || !Number.isFinite(length) || !(count <= MAX_COPIES && count * cost <= MAX_COMMANDS)) return undefined;
    const stride = length / n, sx = stride / width, sy = scale, bend = (mode === 0 || mode === 0x20) && path.length > 2;
    const outlines = new Map<PathData, Polyline[]>();
    for (let i = 0; i < n; i++) {
      const start = i * stride, transform = pose(path, start + pinX * sx, bend ? sy : sx, sy, pattern);
      const tile = bend ? bent(items, IDENTITY, { path, start, sx, sy, pinY, pose: transform, outlines, budget }) : items;
      if (budget.left < 0) return undefined;
      copies.push({ type: 'group', transform, items: tile });
    }
  }
  return copies.length ? copies : undefined;
}

// Line jumps and trimming are already in the path here. Leave the ends alone.
export function patternedLine(drawn: Item[], stroke: Stroke, page: PageSize, pattern: Motif): Item[] {
  const [line] = drawn;
  if (line?.type !== 'path' || line.stroke !== stroke) return drawn;
  const scale = pattern.flags & 0x40 ? page.scale / pattern.scale : (stroke.width || 0.25) / pattern.height;
  if (!(scale > 0) || !Number.isFinite(scale)) return drawn;
  const copies = repeats(line.path, pattern, scale);
  if (!copies) return drawn;
  const beads = (pattern.flags & 0x30) === 0x30;
  return [...(beads ? [line] : []), { type: 'group', items: copies }, ...drawn.slice(1)];
}
