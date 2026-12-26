// The geometry that arranging drawings needs beyond ../geometry/transform.ts: frames kept in whole units, the way into a
// group, and from a drawing on whatever level to the page.
import type { Drawing, Frame, Group } from '../model.ts';
import { frameInParent, isSideways, NO_FRAME, type GroupFrames } from '../geometry/transform.ts';
import { get, type Path } from '../../document/op.ts';
import { transformRect } from '../../paint/bounds.ts';
import { rotation as turned, transformPoint, type Rect } from '../../paint/scene.ts';

export type Point = readonly [x: number, y: number];

// Files count in EMU and in 60,000ths of a degree. Frames are kept to that, so that writing them changes nothing.
export const wholeUnits = (points: number): number => Math.round(points * 12700) / 12700 || 0;
const wholeAngle = (degrees: number): number => ((Math.round(degrees * 60_000) / 60_000) % 360 + 360) % 360;

// A frame as it is stored: in whole units, and saying only what is not the default.
export const tidy = ({ x, y, width, height, rotation = 0, flipH, flipV }: Frame): Frame => ({
  x: wholeUnits(x), y: wholeUnits(y), width: wholeUnits(width), height: wholeUnits(height),
  ...(wholeAngle(rotation) && { rotation: wholeAngle(rotation) }), ...(flipH && { flipH }), ...(flipV && { flipV }),
});

export const middle = ({ x, y, width, height }: Rect): Point => [x + width / 2, y + height / 2];
export const around = ([x, y]: Point, width: number, height: number): Rect => ({ x: x - width / 2, y: y - height / 2, width, height });
export const rectOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

export const turn = ([x, y]: Point, degrees: number): Point => transformPoint(turned(degrees), x, y);

// The upright box around a turned one.
export const boundsOf = (frame: Frame): Rect => (frame.rotation ? transformRect(turned(frame.rotation, ...middle(frame)), rectOf(frame)) : rectOf(frame));

// The opposite of `frameInParent`: the frame in the group for something that is to look like `outer` where the group is.
export function frameInGroup(outer: Frame, { frame = NO_FRAME, inner }: GroupFrames): Frame {
  const ratio = (to: number, from: number): number => (to && from ? to / from : 1);
  const scaleX = ratio(inner.width, frame.width), scaleY = ratio(inner.height, frame.height);
  const [centerX, centerY] = middle(frame), [x, y] = middle(outer);
  const [dx, dy] = turn([x - centerX, y - centerY], -(frame.rotation ?? 0));
  const difference = (outer.rotation ?? 0) - (frame.rotation ?? 0);
  const rotation = !frame.flipH === !frame.flipV ? difference : -difference, sideways = isSideways(rotation);
  const [innerX, innerY] = middle(inner);
  return {
    ...around([innerX + (frame.flipH ? -dx : dx) * scaleX, innerY + (frame.flipV ? -dy : dy) * scaleY], outer.width * (sideways ? scaleY : scaleX), outer.height * (sideways ? scaleX : scaleY)),
    rotation,
    flipH: !outer.flipH !== !frame.flipH,
    flipV: !outer.flipV !== !frame.flipV,
  };
}

// ---- levels ----

const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && (value as Drawing).type === 'group';

// The groups that what is at a path is in, the innermost first, with their paths.
export function groupsAround(document: unknown, path: Path): { readonly path: Path; readonly group: Group }[] {
  const groups = [];
  for (let depth = path.length - 1; depth > 0; depth--) {
    if (path[depth] !== 'children') continue;
    const above = path.slice(0, depth), group = get(document, above);
    if (isGroup(group)) groups.push({ path: above, group });
  }
  return groups;
}

export const toPage = (document: unknown, path: Path, frame: Frame): Frame =>
  groupsAround(document, path).reduce((inner, { group }) => frameInParent(inner, group), frame);

export const fromPage = (document: unknown, path: Path, frame: Frame): Frame =>
  groupsAround(document, path).reduceRight((outer, { group }) => frameInGroup(outer, group), frame);
