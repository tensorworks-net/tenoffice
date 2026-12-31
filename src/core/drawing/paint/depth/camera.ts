// The cameras that look at shapes (a:camera), as mappings from space to the page. x and y are those of the page, z comes
// toward the viewer; a shape's face lies at z = 0 and its depth behind it.
//
// A camera far away turns, presses together and slants: a matrix can say what becomes of the page's plane. For one that is
// near, what is nearer is larger too, and only `at` can.
import { entryOf } from '../../../entries.ts';
import type { Point } from '../../geometry/path.ts';
import type { Frame } from '../../model.ts';
import { rotation, type Matrix } from '../../../paint/scene.ts';
import type { Depth, Turn } from './scene.ts';

export type Vector = readonly [x: number, y: number, z: number];

export interface View {
  readonly isStraight: boolean;            // nothing is to be seen but the face, as it is
  readonly matrix?: Matrix;                // of the plane z = 0. Absent: no matrix does it
  at(x: number, y: number, z: number): Point;
  toward(x: number, y: number, z: number): Vector; // from there to the viewer, of any length
  away(x: number, y: number, z: number): number; // how far from the viewer, or from anywhere if he is far away
  onPlane(x: number, y: number, z?: number): Point; // the place on a face (normally z = 0) seen here
  toLight(direction: Vector): Vector;      // the same direction in the space where the lights have their places
}

const LEAN = 35.264; // of a cube of which one sees three sides alike
// Latitude, longitude and revolution. Cameras that are not here look straight at the shape.
const TURNS: Readonly<Record<string, Turn>> = {
  isometricLeftDown: [LEAN, 45, 0], isometricRightUp: [LEAN, 315, 0], isometricTopUp: [-LEAN, 315, 60], isometricTopDown: [-LEAN, 45, 300],
  isometricLeftUp: [-LEAN, 45, 0], isometricRightDown: [-LEAN, 315, 0], isometricBottomDown: [LEAN, 315, 300], isometricBottomUp: [LEAN, 45, 60],
  isometricOffAxis1Left: [18, 64, 0], isometricOffAxis1Right: [18, 334, 0], isometricOffAxis1Top: [301.3, 306.5, 57.6],
  isometricOffAxis2Left: [18, 26, 0], isometricOffAxis2Right: [18, 296, 0], isometricOffAxis2Top: [301.3, 53.5, 302.4],
  perspectiveLeft: [0, 20, 0], perspectiveRight: [0, 340, 0], perspectiveAbove: [340, 0, 0], perspectiveBelow: [20, 0, 0],
  perspectiveContrastingLeftFacing: [10.4, 43.9, 356.4], perspectiveContrastingRightFacing: [10.4, 316.1, 3.6],
  perspectiveHeroicExtremeLeftFacing: [8.1, 34.5, 357.1], perspectiveHeroicExtremeRightFacing: [8.1, 325.5, 2.9],
  perspectiveRelaxedModerately: [324.8, 0, 0], perspectiveRelaxed: [309.6, 0, 0],
};
const STRAIGHT: Turn = [0, 0, 0];
export const turnOf = ({ camera, turn }: Depth): Turn => turn ?? entryOf(TURNS, camera) ?? STRAIGHT;

const FIELD = 45, WIDE_FIELD = 80;         // degrees
// Measured in PowerPoint's pictures: how much of the depth an oblique camera sees beside the shape, and how far away one
// is that is near, for the size of the shape and half its field of view. Old ones see half of it, as their files say (c3DSkewAmount).
const SLANT = 0.31, OLD_SLANT = 0.5, FAR = 1.63;
const STAGE_FAR = 0.8;                     // for a diagram, in the two files of whose thumbnails one can tell
const OLD_FAR = 9_000_000 / 12_700;        // points, for shapes of any size

// How a shape in this frame is seen, about its middle, or several of them (`isStage`) that stand in it together. It is
// rotated on the page after the camera has looked at it.
//
// The lights stand about the shape and turn with it, but with an old camera about the viewer. Turning in the
// plane takes these along as well.
export function viewOf(depth: Depth, box: Frame, isStage = false): View {
  const { camera, height, extrusion, zoom, fieldOfView = camera.includes('HeroicExtreme') ? WIDE_FIELD : FIELD } = depth, turn = turnOf(depth);
  const isTurned = turn.some((angle) => angle % 360 !== 0), isOblique = /^(legacyO|o)blique/.test(camera);
  const across = !isOblique ? 0 : camera.endsWith('Left') ? -1 : camera.endsWith('Right') ? 1 : 0, down = !isOblique ? 0 : camera.includes('Top') ? -1 : camera.includes('Bottom') ? 1 : 0;
  const slant = (camera.startsWith('legacy') ? OLD_SLANT : SLANT) / (Math.hypot(across, down) || 1), half = (Math.min(170, Math.max(1, fieldOfView)) * Math.PI) / 360;
  return view(turn, box, {
    slant: [-across * slant, -down * slant], isStraight: !isTurned && !across && !down && zoom === 1, zoom,
    distance: !isTurned ? 0 : camera.startsWith('perspective') ? ((isStage ? STAGE_FAR : FAR) * Math.hypot(box.width, box.height, isStage ? 0 : extrusion)) / Math.tan(half) : camera.startsWith('legacyP') ? OLD_FAR : 0,
    height, lights: axes(camera.startsWith('legacy') ? [turn[0], turn[1], 0] : STRAIGHT),
  });
}

interface Camera {
  readonly isStraight: boolean;
  readonly slant: Point;                   // how far a thing is moved for each point that it is nearer
  readonly distance: number;               // 0: far away
  readonly zoom: number;
  readonly height: number;                 // of the face, which has z = 0 for the rest of the program
  readonly lights: Axes;
}

function view(turn: Turn, box: Frame, { isStraight, slant: [slantX, slantY], distance, zoom, height, lights }: Camera): View {
  const space = axes(turn), [across, down, near] = space, [cos, sin] = rotation(box.rotation ?? 0), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const rotated = (x: number, y: number): Point => [x * cos - y * sin, x * sin + y * cos], page = ([x, y, z]: Vector): Vector => [...rotated(x, y), z];
  const upright = ([x, y, z]: Vector): Vector => [x * cos + y * sin, y * cos - x * sin, z], own = (x: number, y: number, z: number): Vector => upright([x - cx, y - cy, z + height]);
  const back = ([x, y, z]: Vector): Vector => page(sum(scaled(across, x), scaled(down, y), scaled(near, z)));
  const viewer = back([-slantX, -slantY, 1]); // the way to him, or where he is if that is times the distance
  const toward = (x: number, y: number, z: number): Vector => (distance ? sum(scaled(viewer, distance), [cx - x, cy - y, -z - height]) : viewer);
  const at = (x: number, y: number, z: number): Point => {
    const [u, v, w] = within(space, own(x, y, z)), larger = distance ? (zoom * distance) / Math.max(distance - w, distance / 20) : zoom; // what is behind the viewer is not turned over
    const [px, py] = rotated((u + slantX * w) * larger, (v + slantY * w) * larger);
    return [cx + px, cy + py];
  };
  const [ox, oy] = at(0, 0, 0), [ax, ay] = at(1, 0, 0), [bx, by] = at(0, 1, 0);
  return {
    isStraight, ...(!distance && { matrix: [ax - ox, ay - oy, bx - ox, by - oy, ox, oy] }),
    at, toward, toLight: (direction) => within(lights, upright(direction)), away: (x, y, z) => (distance ? Math.hypot(...toward(x, y, z)) : -dot([x, y, z], viewer)),
    onPlane: (x, y, z = 0) => {
      const [u, v, w] = sum(back(scaled(sum(own(x, y, 0), [0, 0, -height]), 1 / zoom)), [0, 0, -height]), [dx, dy, dz] = toward(cx + u, cy + v, w);
      return [cx + u - (dx * (w - z)) / dz, cy + v - (dy * (w - z)) / dz];
    },
  };
}

export type Axes = readonly [Vector, Vector, Vector];

// Where the directions to the viewer's right, down and toward him lie in the shape's space. It is turned about the
// upright axis, then tilted, and at last turned in the plane, counterclockwise.
export function axes([latitude, longitude, revolution]: Turn): Axes {
  const [cos, sin] = rotation(longitude), [upright, lean] = rotation(latitude), [c, s] = rotation(revolution);
  const across: Vector = [cos, 0, -sin], down: Vector = [lean * sin, upright, lean * cos];
  return [sum(scaled(across, c), scaled(down, s)), sum(scaled(across, -s), scaled(down, c)), [upright * sin, -lean, upright * cos]];
}

export const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scaled = ([x, y, z]: Vector, by: number): Vector => [x * by, y * by, z * by];
const sum = (...all: readonly Vector[]): Vector => all.reduce(([x, y, z], [dx, dy, dz]) => [x + dx, y + dy, z + dz]);
export const within = ([x, y, z]: Axes, vector: Vector): Vector => [dot(x, vector), dot(y, vector), dot(z, vector)];
