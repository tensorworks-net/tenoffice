// Three dimensions on paper. A chart's space is a box: x to the right, y up, z away from who looks at it.
import type { Point } from '../../drawing/geometry/path.ts';
import type { Rect } from '../../paint/scene.ts';
import type { View3D } from '../model.ts';

export type Point3 = readonly [x: number, y: number, z: number];

export interface Projection {
  readonly size: Point3;                   // of the box
  readonly eye: Point3;                    // the direction to whoever looks
  at(point: Point3): Point;
}

export const USUAL_VIEW: View3D = { rotationX: 15, rotationY: 20, rightAngles: true };

const NEAREST = 1.25; // times half the diagonal of the box, so that nobody looks at it from within

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

// Fits a box into a rectangle; `depth` is a multiple of its width. At right angles the front stays a rectangle and the
// depth goes up and aside; otherwise the box is turned, and seen in perspective.
export function project(view: View3D, depth: number, area: Rect): Projection {
  const up = radians(view.rotationX ?? 15), around = radians(view.rotationY ?? 20);
  return view.rightAngles ? oblique(view, up, around, depth, area) : turnedView(view, up, around, depth, area);
}

function oblique({ height }: View3D, up: number, around: number, depth: number, area: Rect): Projection {
  const aside = Math.sin(around), above = Math.sin(Math.min(Math.max(up, 0), Math.PI / 2));
  let width = area.width / (1 + depth * Math.abs(aside)), tall = area.height - depth * width * above;
  const least = area.height * 0.25;
  if (tall < least) { // a deep box on a low chart: all of it gets smaller
    width = (area.height - least) / (depth * above);
    tall = least;
  }
  if (height !== undefined && height > 0) {
    const wanted = (width * height) / 100, by = Math.min(1, area.height / (wanted + depth * width * above));
    width *= by;
    tall = wanted * by;
  }
  const deep = depth * width, across = width + deep * Math.abs(aside), high = tall + deep * above;
  const left = area.x + (area.width - across) / 2 + (aside < 0 ? deep * -aside : 0), bottom = area.y + (area.height + high) / 2;
  return { size: [width, tall, deep], eye: [aside, above, -1], at: ([x, y, z]) => [left + x + z * aside, bottom - y - z * above] };
}

// A turned box that does not say how high it is gets lower the deeper it is, whatever space it has: measured in PowerPoint's
// pictures of four charts, from no depth to three quarters of the width. Its width fills the angle of view.
const automaticHeight = (depth: number): number => 1 / (0.95 + 1.5 * depth);

function turnedView({ height, perspective = 30 }: View3D, up: number, around: number, depth: number, area: Rect): Projection {
  const [sinY, cosY, sinX, cosX] = [Math.sin(around), Math.cos(around), Math.sin(up), Math.cos(up)];
  const eye: Point3 = [sinY * cosX, sinX, -cosY * cosX];
  const high = height !== undefined && height > 0 ? height / 100 : automaticHeight(depth);
  const radius = Math.hypot(1, high, depth) / 2, angle = radians(Math.min(perspective / 2, 100)) / 2; // it has twice the angle of view
  const distance = angle > 0.001 ? Math.max(0.5 / Math.tan(angle), radius * NEAREST) : Infinity;
  const flat = (point: Point3): Point => {
    const [x, y, z] = [point[0] - 0.5, point[1] - high / 2, point[2] - depth / 2];
    const away = -(x * eye[0] + y * eye[1] + z * eye[2]), by = distance === Infinity ? 1 : distance / (distance + away);
    return [(x * cosY + z * sinY) * by, -(-x * sinY * sinX + y * cosX + z * cosY * sinX) * by];
  };
  const corners = [0, 1].flatMap((x) => [0, high].flatMap((y) => [0, depth].map((z) => flat([x, y, z]))));
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, tall = Math.max(...ys) - top, scale = Math.min(area.width / width, area.height / tall);
  const dx = area.x + (area.width - width * scale) / 2 - left * scale, dy = area.y + (area.height - tall * scale) / 2 - top * scale;
  return {
    size: [scale, high * scale, depth * scale], eye,
    at: ([x, y, z]) => { const [px, py] = flat([x / scale, y / scale, z / scale]); return [dx + px * scale, dy + py * scale]; },
  };
}

// Positive if the corners go clockwise on the page.
export function turning(points: readonly Point[]): number {
  let sum = 0, before = points.at(-1);
  for (const point of points) {
    if (before) sum += before[0] * point[1] - point[0] * before[1];
    before = point;
  }
  return sum;
}

// The outline around points: Andrew's monotone chain.
export function hull(points: readonly Point[]): Point[] {
  const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (all: readonly Point[]): Point[] => {
    const kept: Point[] = [];
    for (const point of all) {
      while (kept.length > 1) {
        const [a, b] = kept.slice(-2) as [Point, Point];
        if ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]) > 0) break;
        kept.pop();
      }
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  return sorted.length < 3 ? sorted : [...chain(sorted), ...chain(sorted.toReversed())];
}
