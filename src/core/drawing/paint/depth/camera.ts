// The cameras that look at shapes (a:camera), as mappings from space to the page. x and y are those of the page, z comes
// toward the viewer; a shape's face lies at z = 0 and its depth behind it.
//
// A camera far away turns, presses together and slants: a matrix can say what becomes of the page's plane. For one that is
// near, what is nearer is larger too, and only `at` can.
import type { Point } from '../../geometry/path.ts';
import { multiply, rotation, translation, type Matrix, type Rect } from '../../../paint/scene.ts';
import type { Depth, Turn } from './scene.ts';

export type Vector = readonly [x: number, y: number, z: number];

export interface View {
  readonly matrix?: Matrix;                // of the plane z = 0. Absent: no matrix does it
  at(x: number, y: number, z: number): Point;
  toward(x: number, y: number, z: number): Vector; // from there to the viewer, of any length
  onPlane(x: number, y: number): Point;    // the place on the plane z = 0 that is seen here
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

// How a shape in this box is seen, about its middle; undefined if straight on, where its depth is hidden behind it.
export function viewOf(depth: Depth | undefined, box: Rect): View | undefined {
  if (!depth) return undefined;
  const { camera, turn = TURNS[camera] ?? STRAIGHT, fieldOfView = FIELD } = depth, isTurned = turn.some((angle) => angle % 360 !== 0);
  const across = /Left/.test(camera) ? -1 : /Right/.test(camera) ? 1 : 0, down = /Top/.test(camera) ? -1 : /Bottom/.test(camera) ? 1 : 0, isAside = across !== 0 || down !== 0;
  if (/^legacyPerspective/.test(camera) && isAside) return view(turn, box, { eye: [across * (box.width / 2 + ASIDE), down * (box.height / 2 + ASIDE), FAR] });
  if (/^(legacyO|o)blique/.test(camera) && isAside) {
    const slant = SLANT / Math.hypot(across, down);
    return view(turn, box, { slant: [-across * slant, -down * slant] });
  }
  if (!isTurned) return undefined;
  return view(turn, box, camera.startsWith('perspective') ? { eye: [0, 0, Math.max(box.width, box.height) / 2 / Math.tan((Math.min(170, Math.max(1, fieldOfView)) * Math.PI) / 360)] } : {});
}

const FIELD = 45;                          // degrees
const SLANT = 0.5;                         // how much of the depth an oblique camera sees beside the shape
const ASIDE = 98.4, FAR = 708.7;           // where the old cameras stand: that far from a corner of the shape, and in front of it

// `slant`: how far a thing is moved for each point that it is nearer. `eye`: where the viewer is, from the middle of the box.
function view(turn: Turn, box: Rect, { slant: [slantX, slantY] = [0, 0], eye }: { readonly slant?: Point; readonly eye?: Vector }): View {
  const [across, down, near] = axes(turn), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const back = ([x, y, z]: Vector): Vector => sum(scaled(across, x), scaled(down, y), scaled(near, z));
  const along = back([-slantX, -slantY, 1]), viewer = eye && back(eye);
  const toward = (x: number, y: number, z: number): Vector => (viewer ? [viewer[0] - x + cx, viewer[1] - y + cy, viewer[2] - z] : along);
  const matrix: Matrix = [across[0] + slantX * near[0], down[0] + slantY * near[0], across[1] + slantX * near[1], down[1] + slantY * near[1], cx, cy];
  return {
    ...(!eye && { matrix: multiply(matrix, translation(-cx, -cy)) }),
    at: (x, y, z) => {
      const place: Vector = [x - cx, y - cy, z], u = dot(across, place), v = dot(down, place), w = dot(near, place);
      if (!eye) return [cx + u + slantX * w, cy + v + slantY * w];
      const share = eye[2] / Math.max(eye[2] - w, eye[2] / 20); // what is behind the viewer is not turned over
      return [cx + eye[0] + (u - eye[0]) * share, cy + eye[1] + (v - eye[1]) * share];
    },
    toward,
    onPlane: (x, y) => {
      const [u, v, w] = back([x - cx, y - cy, 0]), [dx, dy, dz] = toward(u + cx, v + cy, w);
      return [cx + u - (dx * w) / dz, cy + v - (dy * w) / dz];
    },
  };
}

// Where the page's directions to the right, down and toward the viewer lie in the shape's space. It is turned about the
// upright axis, then tilted, and at last turned in the plane, counterclockwise.
function axes([latitude, longitude, revolution]: Turn): readonly [Vector, Vector, Vector] {
  const [cos, sin] = rotation(longitude), [upright, lean] = rotation(latitude), [c, s] = rotation(revolution);
  const across: Vector = [cos, 0, -sin], down: Vector = [lean * sin, upright, lean * cos];
  return [sum(scaled(across, c), scaled(down, s)), sum(scaled(across, -s), scaled(down, c)), [upright * sin, -lean, upright * cos]];
}

export const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scaled = ([x, y, z]: Vector, by: number): Vector => [x * by, y * by, z * by];
const sum = (...all: readonly Vector[]): Vector => all.reduce(([x, y, z], [dx, dy, dz]) => [x + dx, y + dy, z + dz]);
