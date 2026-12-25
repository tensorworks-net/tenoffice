// Bodies: boxes, cylinders, cones and pyramids, drawn face by face.
import type { Color } from '../../color.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import type { Fill, ShapeLook } from '../../drawing/model.ts';
import type { Item } from '../../paint/scene.ts';
import { boundsOf, polygon } from './lines.ts';
import { draw, ofLook, type Kit } from './look.ts';
import { hull, turning, type Point3, type Projection } from './projection.ts';

// How much light falls on the sides of a body.
export const LIGHT = { top: 0.88, front: 1, side: 0.72, below: 0.6 } as const;

const GAMMA = 2.2;                         // light is counted before it, colors are after it
const darker = (color: Color, by: number): Color => ({ ...color, changes: [...(color.changes ?? []), ['shade', by ** GAMMA]] });

// In steps of a hundredth, so that faces can share their looks.
export function shaded(look: ShapeLook, by: number): ShapeLook {
  const light = Math.round(by * 100) / 100, known = shades(look);
  let found = known.get(light);
  if (!found) known.set(light, found = inLight(look, light));
  return found;
}
const shades = ofLook(() => new Map<number, ShapeLook>());

function inLight(look: ShapeLook, by: number): ShapeLook {
  if (by === 1) return look;
  const { fill, style } = look;
  const own: Fill | undefined = fill?.type === 'solid' ? { type: 'solid', color: darker(fill.color, by) }
    : fill?.type === 'gradient' ? { ...fill, stops: fill.stops.map((stop) => ({ ...stop, color: darker(stop.color, by) })) } : fill;
  return { ...look, ...(own && { fill: own }), ...(style?.fill?.color && { style: { ...style, fill: { ...style.fill, color: darker(style.fill.color, by) } } }) };
}

// Pictures and patterns cannot be made darker, so a shade goes over them.
const isPainted = ({ fill }: ShapeLook): boolean => fill?.type === 'image' || fill?.type === 'pattern';

export function drawFace(kit: Kit, corners: readonly Point[], look: ShapeLook, light: number): Item[] {
  const path = polygon(corners), shade: Item[] = isPainted(look) && light < 1 ? [{ type: 'path', path, fill: { type: 'solid', color: [0, 0, 0, 1 - light] } }] : [];
  return [...draw(kit, path, shaded(look, light), { box: boundsOf(corners) }), ...shade];
}

export interface Body {
  readonly low: Point3;
  readonly high: Point3;
  readonly lying: boolean;                 // its length goes along x, not y
  readonly taper: readonly [number, number]; // how wide it is at its low and high end, of its full width: cones get thinner
}

type Corner = readonly [0 | 1, 0 | 1, 0 | 1];
const CORNERS: readonly Corner[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
// Which corners, counterclockwise as seen from outside.
const FACES: readonly (readonly [corners: readonly number[], light: number])[] = [
  [[5, 4, 7, 6], LIGHT.front],             // the back
  [[4, 5, 1, 0], LIGHT.below], [[4, 0, 3, 7], LIGHT.side], [[1, 5, 6, 2], LIGHT.side], [[3, 2, 6, 7], LIGHT.top], [[0, 1, 2, 3], LIGHT.front],
];

const SEEN = 0.01;                         // points²

export function drawBox(kit: Kit, body: Body, look: ShapeLook, projection: Projection): Item[] {
  const { low, high, lying, taper } = body, end = lying ? 0 : 1;
  const along = (at: Corner, axis: 0 | 1 | 2): number => {
    const from = low[axis], to = high[axis], place = at[axis] ? to : from, middle = (from + to) / 2;
    return axis === end ? place : middle + (place - middle) * taper[at[end]];
  };
  const places = CORNERS.map((at) => projection.at([along(at, 0), along(at, 1), along(at, 2)]));
  return FACES.flatMap(([corners, light]) => {
    const shown = corners.map((corner) => places[corner]!);
    return turning(shown) < -SEEN ? drawFace(kit, shown, look, light) : [];
  });
}

const SIDES = 32;
export const ROUND = [{ at: 0, color: [0, 0, 0, 0.3] }, { at: 0.35, color: [255, 255, 255, 0.12] }, { at: 0.6, color: [0, 0, 0, 0.02] }, { at: 1, color: [0, 0, 0, 0.4] }] as const;

export function drawRoundBody(kit: Kit, { low, high, lying, taper }: Body, look: ShapeLook, projection: Projection): Item[] {
  const across = lying ? 1 : 0, along = lying ? 0 : 1;
  const ring = (end: 0 | 1): Point[] => Array.from({ length: SIDES }, (_, i) => {
    const angle = (2 * Math.PI * i) / SIDES, at = end ? high[along] : low[along], half = taper[end] / 2;
    const a = (low[across] + high[across]) / 2 + Math.cos(angle) * half * (high[across] - low[across]), z = (low[2] + high[2]) / 2 + Math.sin(angle) * half * (high[2] - low[2]);
    return projection.at(lying ? [at, a, z] : [a, at, z]);
  });
  const ends = [ring(0), ring(1)] as const, body = hull(ends.flat()), box = boundsOf(body);
  // The end that is seen goes counterclockwise if it is the upper, clockwise if it is the right one.
  const [first, last] = ends.map(turning) as [number, number], seen = (lying ? last > SEEN : last < -SEEN) ? ends[1] : (lying ? first < -SEEN : first > SEEN) ? ends[0] : undefined;
  const to: Point = lying ? [box.x, box.y + box.height] : [box.x + box.width, box.y];
  return [
    ...draw(kit, polygon(body), look, { box }), { type: 'path', path: polygon(body), fill: { type: 'linear', from: [box.x, box.y], to, stops: ROUND } },
    ...(seen ? drawFace(kit, seen, look, LIGHT.top) : []),
  ];
}
