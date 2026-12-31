// How far a drawing is seen beyond its box: by its shadow, its glow and its reflection, and because it is turned. That is the
// room that Word keeps free around one in a line of text (wp:effectExtent), which old formats leave to who opens them. In
// whole pixels, as Word has it; held against what it wrote into some 60 files that is right to a pixel or two. One that lies on
// its side is measured from the box that it lies in, as wide as it is high; Word 2007 measured from it as it was before.
import { inflate, transformRect, union } from '../../paint/bounds.ts';
import { IDENTITY, multiply, translation, type Rect } from '../../paint/scene.ts';
import { DEFAULT_LINE_WIDTH, lyingBox, turnedBox, type Reach } from '../geometry/reach.ts';
import type { Drawing, ShapeLook } from '../model.ts';
import { expandedShadow, secondShadow } from '../shadow.ts';
import type { Theme } from '../theme.ts';
import { placed } from './effects.ts';

const PIXEL = 0.75, NEARLY = 1e-6;
const pixels = (length: number): number => Math.max(0, Math.ceil(length / PIXEL - NEARLY)) * PIXEL;

// How much of its outline is outside of its box: half, and all of a flat picture's.
export function outlineOf(drawing: Drawing, theme: Pick<Theme, 'lines'> | undefined): number {
  const { style, line = theme?.lines[(style?.line?.index ?? 0) - 1] } = drawing as Drawing & ShapeLook;
  if (!line?.fill || line.fill.type === 'none') return 0;
  return (line.width ?? DEFAULT_LINE_WIDTH) / (drawing.type === 'picture' && !/bevelT|extrusionH/.test(drawing.scene3d ?? '') ? 1 : 2);
}

// Undefined without any of these. Outlines alone do not count, but they widen what is around them.
export function reachOf(drawing: Drawing, theme: Pick<Theme, 'lines' | 'effects'> | undefined): Reach | undefined {
  const { frame, style, effects = theme?.effects[(style?.effect?.index ?? 0) - 1] } = drawing as Drawing & ShapeLook;
  const { outerShadow, glow, reflection } = effects ?? {};
  if (!frame || !(frame.rotation || outerShadow || glow?.radius || reflection)) return undefined;
  const from = lyingBox(frame), box = turnedBox(frame), half = outlineOf(drawing, theme);
  let all: Rect = box;
  const add = (rect: Rect, by: number): void => { all = union(all, inflate(rect, by + half)); };
  if (glow?.radius) add(box, glow.radius);
  if (outerShadow) {
    const { dx, dy, transform = IDENTITY } = placed(expandedShadow(outerShadow), box), second = secondShadow(outerShadow);
    add(transformRect(multiply(translation(dx, dy), transform), box), outerShadow.blur);
    if (second) add(transformRect(translation(dx * second, dy * second), box), outerShadow.blur);
  }
  if (reflection) { // of the part next to the edge it stands on
    const { startAt, endAt, blur } = reflection, { dx, dy, transform = IDENTITY } = placed(reflection, box);
    add(transformRect(multiply(translation(dx, dy), transform), { ...box, y: box.y + box.height * (1 - endAt), height: box.height * (endAt - startAt) }), blur);
  }
  const beyond = (end: number, size: number): number => (end > size + NEARLY ? pixels(end) + PIXEL - size : 0); // to the next whole pixel after it
  const reach = {
    left: pixels(from.x - all.x), top: pixels(from.y - all.y), right: beyond(all.x + all.width - from.x, from.width), bottom: beyond(all.y + all.height - from.y, from.height),
  };
  return Object.values(reach).some(Boolean) ? reach : undefined;
}
