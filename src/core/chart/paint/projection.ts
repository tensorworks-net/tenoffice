// Three dimensions on paper. A chart's space is a box: x to the right, y up, z away from who looks at it.
import type { Point } from '../../drawing/geometry/path.ts';
import type { Rect } from '../../paint/scene.ts';
import type { View3D } from '../model.ts';

export type Point3 = readonly [x: number, y: number, z: number];

export interface Projection {
  readonly size: Point3;                   // of the box
  readonly eye: Point3;                    // the direction to whoever looks
  readonly lamp: Point3;                   // and to the light, which comes over the right shoulder
  at(point: Point3): Point;
}

// Both directions, by the angles from which one looks. From straight above, the back is up.
export function directions(up: number, around: number): Pick<Projection, 'eye' | 'lamp'> {
  const [sinY, cosY, sinX, cosX] = [Math.sin(around), Math.cos(around), Math.sin(up), Math.cos(up)];
  const right = [cosY, 0, sinY], top = [-sinY * sinX, cosX, cosY * sinX], eye = [sinY * cosX, sinX, -cosY * cosX];
  return { eye: eye as unknown as Point3, lamp: eye.map((value, i) => (value + right[i]! + top[i]!) / Math.sqrt(3)) as unknown as Point3 };
}

export const USUAL_VIEW: View3D = { rotationX: 15, rotationY: 20, rightAngles: true };

const LOWEST = 0.05;     // so that a chart without any room has a height, too
const ROUNDS = 40, CAREFUL = 0.7; // after which nothing changes any more
const NEAREST = 1.25; // times half the diagonal of the box, so that nobody looks at it from within

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

export interface Room {
  readonly area: Rect;                     // for the box
  readonly seen?: number;                  // the height that the angle of view covers: that of the plot area with its labels. Absent: the area's
  readonly depth: number;                  // of the box, as a multiple of its width
  readonly height?: number;                // of a box that does not say it: as part of the height of a flat chart. Absent: as high as there is room for
}

// How high the box of a chart is whose series stand behind each other, as part of the height of a flat chart. `places` are the
// lengths between which the values stand: one for each category, or one less.
export const shareOfHeight = (places: number, rows: number, count: number): number => (count > 0 ? Math.max(Math.floor((places + rows) / 2), 1) / count : 1);

// Fits a box into a rectangle. At right angles the front stays a rectangle and the depth goes up and aside; otherwise the
// box is turned, and seen in perspective.
export function project(view: View3D, room: Room, slant = Math.sin): Projection {
  const up = radians(view.rotationX ?? 15), around = radians(view.rotationY ?? 20);
  return view.rightAngles ? { ...oblique(view, slant(Math.min(Math.max(up, 0), Math.PI / 2)), slant(around), room), lamp: directions(up, around).lamp } : turnedView(view, up, around, room);
}

function oblique(view: View3D, above: number, aside: number, room: Room): Omit<Projection, 'lamp'> {
  const { depth, area } = room, high = shapeOf(view, room);
  let width = area.width / (1 + depth * Math.abs(aside)), tall = area.height - depth * width * above;
  const least = area.height * 0.25;
  if (tall < least) { // a deep box on a low chart: all of it gets smaller
    width = (area.height - least) / (depth * above);
    tall = least;
  }
  if (high !== undefined) {
    width = area.width / (1 + depth * Math.abs(aside));
    const wanted = width * high, by = Math.min(1, area.height / (wanted + depth * width * above));
    width *= by;
    tall = wanted * by;
  }
  const deep = depth * width, across = width + deep * Math.abs(aside), all = tall + deep * above;
  const left = area.x + (area.width - across) / 2 + (aside < 0 ? deep * -aside : 0), bottom = area.y + (area.height + all) / 2;
  return { size: [width, tall, deep], eye: [aside, above, -1], at: ([x, y, z]) => [left + x + z * aside, bottom - y - z * above] };
}

// The height of the front in widths. Measured in PowerPoint's pictures of 60 charts whose walls were colored: a box that does
// not say how high it is has the proportions of its space, or a part of that height.
function shapeOf({ height }: View3D, { area, height: part }: Room): number | undefined {
  if (height !== undefined && height > 0) return height / 100;
  return part === undefined ? undefined : Math.max((part * area.height) / area.width, LOWEST);
}

// Lower the deeper it is.
const usualShape = (depth: number): number => 1 / (0.95 + 1.5 * depth);

// Who looks at it does so at the middle of the space, from as far away as the angle of view needs for the height of the plot
// area. The box is made as wide as the space and put in the middle; if it is too high then, it shrinks towards the middle.
function turnedView(view: View3D, up: number, around: number, room: Room): Projection {
  const { area, seen = area.height, depth } = room, { perspective = 30 } = view;
  const [sinY, cosY, sinX, cosX] = [Math.sin(around), Math.cos(around), Math.sin(up), Math.cos(up)];
  const { eye, lamp } = directions(up, around);
  const high = shapeOf(view, room) ?? usualShape(depth);
  const radius = Math.hypot(1, high, depth) / 2, angle = radians(Math.min(perspective / 2, 100)) / 2; // it has twice the angle of view
  const corners = [0, 1].flatMap((x) => [0, high].flatMap((y) => [0, depth].map((z): Point3 => [x, y, z])));
  let scale = area.width / 2, left = 0, top = 0; // the box' width, and where its middle is from the space's
  const flat = (point: Point3): Point => { // from the middle of the space
    const [x, y, z] = [(point[0] - 0.5) * scale, (point[1] - high / 2) * scale, (point[2] - depth / 2) * scale];
    const away = -(x * eye[0] + y * eye[1] + z * eye[2]), distance = angle > 0.001 ? Math.max(seen / 2 / Math.tan(angle), radius * scale * NEAREST) : Infinity;
    const by = distance === Infinity ? 1 : distance / (distance + away);
    return [(x * cosY + z * sinY + left) * by, (x * sinY * sinX - y * cosX - z * cosY * sinX + top) * by];
  };
  const outline = (): Rect => {
    const places = corners.map(flat), xs = places.map(([x]) => x), ys = places.map(([, y]) => y), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  };
  const middle = ({ y, height }: Rect): number => y + height / 2;
  for (let round = 0; round < ROUNDS; round++) {
    scale *= area.width / outline().width;
    const now = outline();
    left -= now.x + now.width / 2;
    top -= middle(now);
  }
  if (outline().height > area.height) for (let round = 0; round < ROUNDS; round++) {
    const by = area.height / outline().height;
    scale *= by;
    left *= by;
    top *= by;
    top -= middle(outline()) * CAREFUL;
  }
  // From very close by, moving the box changes it so much that this comes to no end: then what is seen of one in the middle is fitted in.
  const isIn = ({ x, y, width, height }: Rect): boolean => [[x, width, area.width], [y, height, area.height]].every(([from, long, all]) => 2 * from! >= -all! - 0.01 && 2 * (from! + long!) <= all! + 0.01);
  let page = 1, across = area.x + area.width / 2, down = area.y + area.height / 2;
  if (!isIn(outline())) {
    [scale, left, top] = [area.width / 2, 0, 0];
    const now = outline();
    page = Math.min(area.width / now.width, area.height / now.height);
    across -= (now.x + now.width / 2) * page;
    down -= middle(now) * page;
  }
  const size: Point3 = [scale * page, high * scale * page, depth * scale * page];
  return { size, eye, lamp, at: (point) => { const [x, y] = flat([point[0] / size[0], point[1] / size[0], point[2] / size[0]]); return [across + x * page, down + y * page]; } };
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
