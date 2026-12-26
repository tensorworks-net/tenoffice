// The body behind a flat face: its outlines drawn out to the back (a:sp3d extrusionH), its beveled edge and the contour
// around it. Sides are flat pieces, each in the color that the light gives it. Those that face the viewer are painted, the
// farthest first; the face, which hides them where it is in front, comes after them.
import type { Rgba } from '../../../color.ts';
import { entryOf } from '../../../entries.ts';
import { pointBounds } from '../../../paint/bounds.ts';
import { solid, type GradientPaint, type Item, type Matrix, type Paint, type PathData } from '../../../paint/scene.ts';
import { areaOf, distance, flatten, isInside, offsetPolyline, type Point, type Polyline } from '../../geometry/path.ts';
import { dot, type Vector, type View } from './camera.ts';
import { colorIn, unit, veil, type Lit } from './light.ts';
import type { Bevel } from './scene.ts';

// A line around the body. Seen along it, with y downwards, the body is at its right, or at its left if `side` is -1.
interface Rim {
  readonly line: Polyline;
  readonly side: 1 | -1;
}

function rimsOf(outline: PathData): Rim[] {
  const lines = flatten(outline).filter(({ points }) => points.length > 1).map((line) => ({ line, box: pointBounds(line.points) }));
  return lines.map(({ line, box }) => {
    const [x, y] = line.points[0]!;
    const around = lines.filter((other) => other.line !== line && other.box.x <= box.x && other.box.y <= box.y && other.box.width >= box.width && other.box.height >= box.height).map((other) => other.line);
    return { line, side: (areaOf(line.points) >= 0) === (around.length > 0 && isInside(around, [x, y], 'evenodd')) ? -1 : 1 }; // a hole has the body around it
  });
}

// The way out of the body across the line from one point to the next.
const outward = ([x1, y1]: Point, [x2, y2]: Point, side: number): Vector => {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  return [((y2 - y1) / length) * side, ((x1 - x2) / length) * side, 0];
};

// ---- sides ----

// A flat piece of a side as it is seen: along the front from `corners[0]` to [1], and back at the back.
export interface Side {
  readonly corners: readonly [Point, Point, Point, Point];
  readonly normals: readonly [Vector, Vector]; // away from the body, where it starts and where it ends: the same unless it is part of a round side
  readonly toward: Vector;                 // the viewer
}

const ROUND = 0.8;                         // the cosine of the angle up to which neighbors are taken for a curve
// Which way a round side faces where two pieces of it meet. A straight one that goes over into a curve is the longer, and stays even.
const between = (one: Vector, length: number, next: Vector, nextLength: number): Vector =>
  (dot(one, next) < ROUND ? one : unit([one[0] * length + next[0] * nextLength, one[1] * length + next[1] * nextLength, 0]));
const lengthsOf = (points: readonly Point[]): number[] => points.map((point, i) => distance(point, points[(i + 1) % points.length]!));

// The outlines are at z = 0 and the body goes back from there.
export function sidesOf(outlines: readonly PathData[], extrusion: number, view: View): Side[] {
  const found: (Side & { readonly away: number })[] = [];
  for (const { line: { points }, side } of outlines.flatMap(rimsOf)) {
    const seen = points.map(([x, y]) => [view.at(x, y, 0), view.at(x, y, -extrusion)] as const), count = points.length;
    const normals = points.map((point, i) => outward(point, points[(i + 1) % count]!, side)), lengths = lengthsOf(points);
    for (const [i, [x, y]] of points.entries()) {
      const next = (i + 1) % count, [endX, endY] = points[next]!, normal = normals[i]!;
      const middle: Vector = [(x + endX) / 2, (y + endY) / 2, -extrusion / 2], toward = view.toward(...middle);
      if (!(dot(normal, toward) > 0)) continue;
      const [a, b] = seen[i]!, [c, d] = seen[next]!;
      found.push({ corners: [a, c, d, b], normals: [between(normal, lengths[i]!, normals.at(i - 1)!, lengths.at(i - 1)!), between(normal, lengths[i]!, normals[next]!, lengths[next]!)], toward, away: view.away(...middle) });
    }
  }
  return found.sort((one, other) => other.away - one.away);
}

export const sidePath = ({ corners: [a, b, c, d] }: Side): PathData => [['M', ...a], ['L', ...b], ['L', ...c], ['L', ...d], ['Z']];

// Neighbors overlap by a hair, so that nothing shines through between them; pieces of edges by more, for the outline cuts
// off what goes beyond it.
const SEAM = 0.4, EDGE_SEAM = 0.8;

export function paintSide(side: Side, light: (normal: Vector, toward: Vector) => Lit, color: Rgba): Item {
  const { corners: [[x, y], [endX, endY], , [backX, backY]], normals, toward } = side, [start, end] = normals.map((normal) => colorIn(light(normal, toward), color)) as [Rgba, Rgba];
  // Colors change along the side, straight across the way to its back.
  const depth = Math.hypot(backX - x, backY - y), across: Point = depth ? [(y - backY) / depth, (backX - x) / depth] : [0, 0], along = (endX - x) * across[0] + (endY - y) * across[1];
  const isEven = Math.abs(along) < 0.01 || start.every((value, i) => Math.abs(value - end[i]!) < 1);
  const fill: Paint = isEven ? solid(start) : { type: 'linear', from: [x, y], to: [x + across[0] * along, y + across[1] * along], stops: [{ at: 0, color: start }, { at: 1, color: end }] };
  return { type: 'path', path: sidePath(side), fill, stroke: { paint: fill, width: SEAM, join: 'round' } };
}

// Only the edges, those of the front, the back and between the corners of both.
export function wires(outlines: readonly PathData[], extrusion: number, view: View): PathData {
  return outlines.flatMap(rimsOf).flatMap(({ line: { points } }): PathData => {
    const ends = [0, -extrusion].flatMap((z): PathData => [...points.map(([x, y], i) => [i ? 'L' : 'M', ...view.at(x, y, z)] as const), ['Z']]);
    const corners = points.filter((point, i) => isCorner(points.at(i - 1)!, point, points[(i + 1) % points.length]!));
    return [...ends, ...corners.flatMap(([x, y]): PathData => [['M', ...view.at(x, y, 0)], ['L', ...view.at(x, y, -extrusion)]])];
  });
}

const isCorner = (before: Point, [x, y]: Point, after: Point): boolean => {
  const turn = Math.atan2(after[1] - y, after[0] - x) - Math.atan2(y - before[1], x - before[0]);
  return Math.cos(turn) < 0.9;
};

// ---- bevels ----

// How far the edge leans outwards on its way from the outside, 0, to the face, 1: in degrees, for one as high as it is wide.
// Measured in PowerPoint 2021 with one light from the front and one from the side. It goes on evenly from place to place.
type Profile = readonly (readonly [at: number, lean: number])[];
const arc = (from: number, to: number, end = to): Profile => [0.02, 0.08, 0.2, 0.4, 0.7, 1].map((at) => [from + (to - from) * at, (Math.asin(1 - at) * 180) / Math.PI] as const).filter(([at]) => at <= end); // a quarter of a circle
const PROFILES: Readonly<Record<string, Profile>> = {
  circle: arc(0, 1), angle: [[0, 45], [1, 45]], artDeco: [...arc(0, 0.33), ...arc(0.33, 1)], coolSlant: [[0, 80], [0.07, 67], [0.27, 63], [0.59, 0]],
  relaxedInset: [...arc(0, 1, 0.4), [0.5, 29], [0.5, -49], [0.68, -48], [0.77, -37], [0.87, -17], [1, 0]],
  cross: [[0, 65], [0.1, 0], [0.4, 0], [0.47, 44], [0.5, 80], [0.53, 42], [0.6, 0]],
  softRound: [[0, 85], [0.09, 74], [0.13, 59], [0.15, 0], [0.17, -36], [0.2, -50], [0.24, -59], [0.38, -53], [0.87, 0]],
  convex: [[0, 65], [0.02, 39], [0.06, 10], [0.11, 0], [0.33, 27], [0.81, 58], [0.88, 69], [0.9, 83], [0.92, 41], [0.97, 0]],
  slope: [[0, 80], [0.12, 78], [0.16, 66], [0.31, 0], [0.57, 0], [0.62, -19], [0.75, -76], [0.87, -76], [0.95, -22], [1, 0]],
  divot: [[0, 80], [0.17, 60], [0.3, 41], [0.55, 0], [0.85, 0], [0.86, 79], [0.88, 31], [0.92, 10], [1, 0]],
  riblet: [[0, 80], [0.14, 57], [0.46, 39], [0.65, 0], [0.87, 0], [0.9, 24], [0.92, 71], [0.97, 9], [1, 0]],
  hardEdge: [[0, 80], [0.16, 76], [0.2, 27], [0.24, 0], [0.62, 0], [0.64, -31], [0.66, -64], [0.7, -42], [0.77, -25], [0.92, 0]],
};
// Pieces of a round edge are no longer than the light on them stays nearly the same, but not of less than a point.
const TURN = (4 * Math.PI) / 180, SHORTEST = 1;
const MANY = 1500;                         // edges, beyond which nobody waits for them

// The profile up to a place, which is 1 from now on.
function cut(profile: Profile, end: number): Profile {
  const next = profile.findIndex(([at]) => at > end);
  if (next < 1) return profile.map(([at, lean]) => [at / end, lean]);
  const [[from, lean], [to, other]] = [profile[next - 1]!, profile[next]!];
  return [...profile.slice(0, next).map(([at, lean]) => [at / end, lean] as const), [1, lean + ((other - lean) * (end - from)) / (to - from)]];
}

// The edges of a face, in its own coordinates, which `matrix` turns as they are on the page. `color` is what the face is
// painted with, if it is one opaque color; over anything else light and shade are laid. The edge starts at the outside of
// the line, if there is one of this width around the face: `isLine` is for the part that lies on that.
export function bevelItems(
  outline: PathData, { preset, width, height }: Bevel, matrix: Matrix, light: (normal: Vector) => Lit, { color, isPlain, line = 0, isLine }: { readonly color: Rgba; readonly isPlain: boolean; readonly line?: number; readonly isLine?: boolean },
): Item[] {
  const rims = rimsOf(outline), length = rims.reduce((sum, { line: { points } }) => sum + points.reduce((all, point, i) => all + distance(points.at(i - 1)!, point), 0), 0);
  if (!length || rims.reduce((sum, rim) => sum + rim.line.points.length, 0) > MANY) return [];
  // No wider than half of what there is: of a disc or a square that is its radius, of a stroke of a letter half its width.
  const area = Math.abs(rims.reduce((sum, rim) => sum + Math.abs(areaOf(rim.line.points)) * (areaOf(rim.line.points) >= 0 === rim.side > 0 ? 1 : -1), 0));
  const all = Math.min(width, (area / length) * (1 + (4 * Math.PI * area) / length ** 2) + line / 2), wide = isLine ? line : all, profile = entryOf(PROFILES, preset) ?? PROFILES['circle']!;
  if (!(all > 0) || !(width > 0)) return []; // a face that is only a line
  const leans = cut(profile, wide / all).map(([at, lean]) => [at, Math.atan((Math.tan((lean * Math.PI) / 180) * height) / width)] as const);
  const items = rims.flatMap(({ line: { points }, side }) => {
    const beside = (by: number): Point[] => (by ? offsetPolyline({ points, closed: true }, by * side).flatMap((command) => (command[0] === 'Z' ? [] : [command.slice(1) as unknown as Point])) : [...points]);
    const outer = beside(-line / 2), inner = beside(wide - line / 2);
    const normals = points.map((point, i) => outward(point, points[(i + 1) % points.length]!, side)), lengths = lengthsOf(points);
    return points.flatMap((_, i): Item[] => {
      const next = (i + 1) % points.length, meeting = (other: number): Vector => between(normals[i]!, lengths[i]!, normals.at(other)!, lengths.at(other)!), [start, end] = [meeting(i - 1), meeting(next)];
      const count = Math.max(1, Math.min(Math.ceil(Math.acos(Math.min(1, dot(start, end))) / TURN), Math.ceil(distance(outer[i]!, outer[next]!) / SHORTEST)));
      const on = (line: readonly Point[], at: number): Point => [line[i]![0] + (line[next]![0] - line[i]![0]) * at, line[i]![1] + (line[next]![1] - line[i]![1]) * at];
      return Array.from({ length: count }, (_, part): Item => {
        const from = part / count, to = (part + 1) / count, at = (from + to) / 2, [x, y] = on(outer, from);
        const [nx, ny] = count > 1 ? unit([start[0] + (end[0] - start[0]) * at, start[1] + (end[1] - start[1]) * at, 0]) : normals[i]!;
        const [px, py] = [matrix[0] * nx + matrix[2] * ny, matrix[1] * nx + matrix[3] * ny];
        const stops = leans.map(([at, lean]) => {
          const lit = light([px * Math.sin(lean), py * Math.sin(lean), Math.cos(lean)]);
          return { at, color: isPlain ? colorIn(lit, color) : veil(lit, color) };
        });
        const paint: GradientPaint = { type: 'linear', from: [x, y], to: [x - nx * wide, y - ny * wide], stops };
        const path: PathData = [['M', x, y], ['L', ...on(outer, to)], ['L', ...on(inner, to)], ['L', ...on(inner, from)], ['Z']];
        return { type: 'path', path, fill: paint, ...(isPlain && { stroke: { paint, width: EDGE_SEAM, join: 'round' } }) };
      });
    });
  });
  return isLine ? items : [{ type: 'group', items, clip: outline }];
}
