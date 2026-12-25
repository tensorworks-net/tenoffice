// The cameras that look at shapes (a:camera), as mappings from space to the page. x and y are those of the page, z comes
// toward the viewer; a shape's face lies at z = 0 and its depth behind it.
//
// A camera far away turns, presses together and slants: a matrix can say what becomes of the page's plane. For one that is
// near, what is nearer is larger too, and only `at` can.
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
  onPlane(x: number, y: number): Point;    // the place on the plane z = 0 that is seen here
  turned(direction: Vector): Vector;       // to the viewer's right, down and near, as the shape would be if it was not rotated
  upright(direction: Vector): Vector;      // the same of the shape itself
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

// How a shape in this frame is seen, about its middle. It is rotated on the page after the camera has looked at it.
export function viewOf(depth: Depth, box: Frame): View {
  const { camera, extrusion, turn = TURNS[camera] ?? STRAIGHT, fieldOfView = camera.includes('HeroicExtreme') ? WIDE_FIELD : FIELD } = depth, isTurned = turn.some((angle) => angle % 360 !== 0);
  const across = /Left/.test(camera) ? -1 : /Right/.test(camera) ? 1 : 0, down = /Top/.test(camera) ? -1 : /Bottom/.test(camera) ? 1 : 0, isAside = across !== 0 || down !== 0;
  if (/^(legacyO|o)blique/.test(camera) && isAside) {
    const slant = SLANT / Math.hypot(across, down);
    return view(turn, box, { slant: [-across * slant, -down * slant] });
  }
  return view(turn, box, isTurned && camera.startsWith('perspective') ? { eye: [0, 0, (FAR * Math.hypot(box.width, box.height, extrusion)) / Math.tan((Math.min(170, Math.max(1, fieldOfView)) * Math.PI) / 360)] } : {}, !isTurned);
}

const FIELD = 45, WIDE_FIELD = 80;         // degrees
// Measured in PowerPoint's pictures: how much of the depth an oblique camera sees beside the shape, and how far away one
// is that is near, for the size of the shape and half its field of view.
const SLANT = 0.31, FAR = 1.63;

// `slant`: how far a thing is moved for each point that it is nearer. `eye`: where the viewer is, from the middle of the box.
function view(turn: Turn, box: Frame, { slant: [slantX, slantY] = [0, 0], eye }: { readonly slant?: Point; readonly eye?: Vector }, isStraight = false): View {
  const [across, down, near] = axes(turn), [cos, sin] = rotation(box.rotation ?? 0), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const rotated = (x: number, y: number): Point => [x * cos - y * sin, x * sin + y * cos], upright = ([x, y, z]: Vector): Vector => [x * cos + y * sin, y * cos - x * sin, z];
  const own = (x: number, y: number, z: number): Vector => upright([x - cx, y - cy, z]), page = ([x, y, z]: Vector): Vector => [...rotated(x, y), z];
  const turned = (place: Vector): Vector => [dot(across, place), dot(down, place), dot(near, place)];
  const back = ([x, y, z]: Vector): Vector => sum(scaled(across, x), scaled(down, y), scaled(near, z));
  const along = page(back([-slantX, -slantY, 1])), viewer = eye && back(eye);
  const at = (x: number, y: number, z: number): Point => {
    const [u, v, w] = turned(own(x, y, z)), share = eye ? eye[2] / Math.max(eye[2] - w, eye[2] / 20) : 1; // what is behind the viewer is not turned over
    const [px, py] = eye ? rotated(eye[0] + (u - eye[0]) * share, eye[1] + (v - eye[1]) * share) : rotated(u + slantX * w, v + slantY * w);
    return [cx + px, cy + py];
  };
  const toward = (x: number, y: number, z: number): Vector => (viewer ? page(sum(viewer, scaled(own(x, y, z), -1))) : along);
  const [ox, oy] = at(0, 0, 0), [ax, ay] = at(1, 0, 0), [bx, by] = at(0, 1, 0);
  return {
    isStraight, ...(!eye && { matrix: [ax - ox, ay - oy, bx - ox, by - oy, ox, oy] }),
    at, toward, upright, away: (x, y, z) => (viewer ? Math.hypot(...toward(x, y, z)) : -dot([x, y, z], along)), turned: (direction) => turned(upright(direction)),
    onPlane: (x, y) => {
      const [u, v, w] = page(back(own(x, y, 0))), [dx, dy, dz] = toward(cx + u, cy + v, w);
      return [cx + u - (dx * w) / dz, cy + v - (dy * w) / dz];
    },
  };
}

// Where the directions to the viewer's right, down and toward him lie in the shape's space. It is turned about the
// upright axis, then tilted, and at last turned in the plane, counterclockwise.
export function axes([latitude, longitude, revolution]: Turn): readonly [Vector, Vector, Vector] {
  const [cos, sin] = rotation(longitude), [upright, lean] = rotation(latitude), [c, s] = rotation(revolution);
  const across: Vector = [cos, 0, -sin], down: Vector = [lean * sin, upright, lean * cos];
  return [sum(scaled(across, c), scaled(down, s)), sum(scaled(across, -s), scaled(down, c)), [upright * sin, -lean, upright * cos]];
}

export const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scaled = ([x, y, z]: Vector, by: number): Vector => [x * by, y * by, z * by];
const sum = (...all: readonly Vector[]): Vector => all.reduce(([x, y, z], [dx, dy, dz]) => [x + dx, y + dy, z + dz]);
