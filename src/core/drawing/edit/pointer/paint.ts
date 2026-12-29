// The grips of selected drawings as a scene, and what is to be seen while dragging, as large at every zoom.
import type { Rgba } from '../../../color.ts';
import { rectPath, solid, type Item, type PathData, type PathItem, type Scene, type Stroke } from '../../../paint/scene.ts';
import type { Dragged } from './drag.ts';
import type { Grip, Grips } from './grips.ts';

export interface GripLook {
  readonly zoom?: number;                  // pixels for a unit
  readonly color?: Rgba;
  readonly size?: number;                  // of the grips, in times what a mouse needs
}

type At = readonly [x: number, y: number];
const BLUE: Rgba = [38, 110, 230, 1], WHITE: Rgba = [255, 255, 255, 1], YELLOW: Rgba = [255, 200, 40, 1], GREEN: Rgba = [40, 170, 80, 1], RED: Rgba = [230, 70, 60, 1], BLACK: Rgba = [50, 50, 50, 1];
const ROUND = 0.5523;                      // where the control points of a quarter of a circle are

const circle = ([x, y]: At, r: number): PathData => {
  const c = r * ROUND;
  return [
    ['M', x + r, y], ['C', x + r, y + c, x + c, y + r, x, y + r], ['C', x - c, y + r, x - r, y + c, x - r, y],
    ['C', x - r, y - c, x - c, y - r, x, y - r], ['C', x + c, y - r, x + r, y - c, x + r, y], ['Z'],
  ];
};
const square = ([x, y]: At, r: number): PathData => rectPath({ x: x - r, y: y - r, width: 2 * r, height: 2 * r });
const line = (from: At, to: At): PathData => [['M', ...from], ['L', ...to]];

// What each looks like: its form, how large, and with which fill.
const LOOKS: Readonly<Record<Grip['does'], readonly [form: typeof circle, radius: number, fill: Rgba | undefined]>> = {
  resize: [circle, 4, WHITE], rotate: [circle, 5, WHITE], adjust: [circle, 4, YELLOW], end: [circle, 4, WHITE], point: [square, 3, BLACK], part: [circle, 4, WHITE], crop: [square, 4, BLACK], pan: [circle, 4, undefined],
};
const HELD: Partial<Record<Grip['does'], Rgba>> = { end: GREEN, point: RED };

// What a finger takes one end of a selection by.
export const paintKnob = (at: At, [from, to]: readonly [At, At], radius: number, color: Rgba): Scene => [
  { type: 'path', path: line(from, to), stroke: { paint: solid(color), width: radius / 4 } }, { type: 'path', path: circle(at, radius), fill: solid(color) },
];

export function paintGrips({ outlines, grips }: Grips, dragged?: Partial<Omit<Dragged, 'edit'>> & { readonly edit?: unknown }, { zoom = 1, color = BLUE, size = 1 }: GripLook = {}): Scene {
  const pixel = 1 / zoom, stroke = (of: Rgba, more: Partial<Stroke> = {}): Stroke => ({ paint: solid(of), width: pixel, ...more }), dash = [3 * pixel, 3 * pixel];
  const draw = (path: PathData, more: Partial<PathItem>): Item => ({ type: 'path', path, ...more });
  const isShown = ({ does }: Grip): boolean => !dragged || does === 'end' || does === 'point' || does === 'crop'; // the others would only hide what comes of it
  const { box, lines = [], gaps = [], sites = [] } = dragged ?? {}, shown = grips.filter(({ grip }) => isShown(grip));
  return [
    ...[true, false].flatMap((dashed) => {
      const path = outlines.filter(({ isGroup = false }) => isGroup === dashed).flatMap(({ corners: [first, ...rest] }): PathData => [['M', ...first!], ...rest.map((corner) => ['L', ...corner] as const), ['Z']]);
      return path.length ? draw(path, { stroke: stroke(color, dashed ? { dash } : {}) }) : [];
    }),
    ...shown.flatMap(({ at, from }) => (from ? draw(line(from, at), { stroke: stroke(color) }) : [])),
    ...shown.flatMap(({ grip, at, isHeld }) => {
      const [form, radius, fill] = LOOKS[grip.does], isControl = grip.does === 'point' && grip.side;
      return fill ? draw(form(at, radius * size * pixel), { fill: solid((isHeld && HELD[grip.does]) || (isControl ? WHITE : fill)), stroke: stroke(isControl ? BLACK : color) }) : [];
    }),
    ...sites.map((at) => draw(circle(at, 3 * pixel), { fill: solid(BLACK), stroke: stroke(WHITE) })),
    ...lines.map(({ axis, at, from, to }) => draw(axis === 'x' ? line([at, from], [at, to]) : line([from, at], [to, at]), { stroke: stroke(RED, { dash }) })),
    ...gaps.map(({ axis, from, to, at }) => {
      const tick = 3 * pixel, place = (along: number, across: number): At => (axis === 'x' ? [along, across] : [across, along]);
      return draw([...line(place(from, at), place(to, at)), ...line(place(from, at - tick), place(from, at + tick)), ...line(place(to, at - tick), place(to, at + tick))], { stroke: stroke(RED) });
    }),
    ...(box ? [draw(rectPath(box), { fill: solid([color[0], color[1], color[2], 0.1]), stroke: stroke(color) })] : []),
  ];
}
