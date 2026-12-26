// How far a drawing is seen beyond its box: by its shadow, its glow and its reflection, and because it is turned. That is the
// room that Word keeps free around one in a line of text (wp:effectExtent), which old formats leave to who opens them. In
// whole pixels, as Word has it; held against what it wrote into some 60 files that is right to a pixel or two.
import { inflate, transformRect, union } from '../../paint/bounds.ts';
import { IDENTITY, multiply, rotation, translation, type Rect } from '../../paint/scene.ts';
import type { Drawing, Frame, ShapeLook } from '../model.ts';
import type { Theme } from '../theme.ts';
import { placed } from './effects.ts';
import { DEFAULT_LINE_WIDTH } from './line.ts';

export interface Reach {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

const PIXEL = 0.75, NEARLY = 1e-6;
const pixels = (length: number): number => Math.max(0, Math.ceil(length / PIXEL - NEARLY)) * PIXEL;

// Undefined without any of these. Outlines alone do not count, but they widen what is around them.
export function reachOf(drawing: Drawing, theme: Pick<Theme, 'lines' | 'effects'> | undefined): Reach | undefined {
  const { frame, style, effects = theme?.effects[(style?.effect?.index ?? 0) - 1], line = theme?.lines[(style?.line?.index ?? 0) - 1] } = drawing as Drawing & ShapeLook;
  const { outerShadow, glow, reflection } = effects ?? {};
  if (!frame) return undefined;
  if (!outerShadow && !glow?.radius && !reflection) return turnedReach(frame);
  const { width, height } = frame, box = turnedBox(frame), half = line?.fill && line.fill.type !== 'none' ? (line.width ?? DEFAULT_LINE_WIDTH) / 2 : 0;
  let all: Rect = box;
  const add = (rect: Rect, by: number): void => { all = union(all, inflate(rect, by + half)); };
  if (glow) add(box, glow.radius);
  if (outerShadow) {
    const { dx, dy, transform = IDENTITY } = placed(outerShadow, box);
    add(transformRect(multiply(translation(dx, dy), transform), box), outerShadow.blur);
  }
  if (reflection) { // of the part next to the edge it stands on
    const { startAt, endAt, blur } = reflection, { dx, dy, transform = IDENTITY } = placed(reflection, box);
    add(transformRect(multiply(translation(dx, dy), transform), { ...box, y: box.y + box.height * (1 - endAt), height: box.height * (endAt - startAt) }), blur);
  }
  const beyond = (end: number, size: number): number => (end > size ? Math.max(0, pixels(end) + PIXEL - size) : 0); // to the next whole pixel after it
  return { left: pixels(-all.x), top: pixels(-all.y), right: beyond(all.x + all.width, width), bottom: beyond(all.y + all.height, height) };
}

const turnedBox = ({ width, height, rotation: degrees }: Frame): Rect =>
  (degrees ? transformRect(rotation(degrees, width / 2, height / 2), { x: 0, y: 0, width, height }) : { x: 0, y: 0, width, height });

export function turnedReach(frame: Frame): Reach | undefined {
  if (!frame.rotation) return undefined;
  const { x, y } = turnedBox(frame);
  return { top: -y, right: -x, bottom: -y, left: -x };
}
