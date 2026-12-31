// Shadows, glows, reflections and soft edges, from DrawingML's terms to those of scenes.
import { resolveColor, type Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import type { Effects, Reflection, Shadow } from '../model.ts';
import { expandedShadow, secondShadow } from '../shadow.ts';
import { multiply, translation, type Effect, type Matrix, type Rect } from '../../paint/scene.ts';
import type { PaintEnvironment } from './environment.ts';
import { ANCHORS } from './fill.ts';

const RADIANS = Math.PI / 180;

// Points. PowerPoint offers up to 150; a canvas asked for a thousand times that works for minutes.
const soft = (radius: number): number => Math.min(400, Math.max(0, radius));

// The standard deviation of a shadow or a reflection is a third of its blur, as measured in PowerPoint 2021; that of a scene's half of it.
const blurOf = (blur: number): number => soft((blur * 2) / 3);

// Behind and around all there is of a shape, its text as well. Some turn with the shape, and are given in its own
// coordinates; `turning` false asks for the others, which fall the same way however it is turned.
export function outerEffects({ outerShadow, reflection }: Effects, box: Rect, environment: PaintEnvironment, turning?: boolean): Effect[] {
  const effects: Effect[] = [], wanted = ({ rotateWithShape = true }: Pick<Shadow, 'rotateWithShape'>): boolean => turning === undefined || rotateWithShape === turning;
  if (reflection && wanted(reflection)) effects.push(reflectionEffect(reflection, box));
  const shadow = outerShadow && expandedShadow(outerShadow);
  if (shadow && wanted(shadow)) {
    const { dx, dy, transform } = placed(shadow, box), blur = blurOf(shadow.blur), color = resolveColor(shadow.color, environment.colors);
    const second = secondShadow(shadow);
    if (second) {
      const [r, g, b, alpha] = color, light = (channel: number) => Math.min(255, channel + 102);
      effects.push({ type: 'shadow', dx: dx * second, dy: dy * second, blur, color: [light(r), light(g), light(b), alpha] });
    }
    effects.push({ type: 'shadow', dx, dy, blur, color, ...(transform && { transform }) });
  }
  return effects;
}

// Of the shape only. Where an inner shadow falls to is the side that it is on: what is around the shape goes the other way.
export function innerEffects({ innerShadow, glow, softEdge, blur }: Effects, box: Rect, environment: PaintEnvironment): Effect[] {
  const color = (value: Parameters<typeof resolveColor>[0]): Rgba => resolveColor(value, environment.colors);
  const effects: Effect[] = [];
  if (innerShadow) {
    const { dx, dy } = placed(innerShadow, box);
    effects.push({ type: 'innerShadow', dx: -dx, dy: -dy, blur: blurOf(innerShadow.blur), color: color(innerShadow.color) });
  }
  if (blur?.radius) effects.push({ type: 'blur', radius: blurOf(blur.radius) });
  if (softEdge?.radius) effects.push({ type: 'softEdge', radius: soft(softEdge.radius) });
  if (glow?.radius) effects.push({ type: 'glow', radius: soft(glow.radius), color: color(glow.color) });
  return effects;
}

// How far a shadow is off, and how it is stretched and slanted about the corner or side it is tied to.
export function placed({ distance, direction, scaleX = 1, scaleY = 1, skewX = 0, skewY = 0, align = 'b' }: Omit<Shadow, 'color' | 'blur'>, box: Rect):
{ readonly dx: number; readonly dy: number; readonly transform?: Matrix } {
  const [across, down] = entryOf(ANCHORS, align) ?? [0.5, 1], x = box.x + box.width * across, y = box.y + box.height * down;
  const dx = distance * Math.cos(direction * RADIANS), dy = distance * Math.sin(direction * RADIANS);
  if (scaleX === 1 && scaleY === 1 && !skewX && !skewY) return { dx, dy };
  const stretch: Matrix = [scaleX, Math.tan(skewY * RADIANS), Math.tan(skewX * RADIANS), scaleY, 0, 0];
  return { dx, dy, transform: multiply(translation(x, y), multiply(stretch, translation(-x, -y))) };
}

function reflectionEffect(reflection: Reflection, box: Rect): Effect {
  const { dx, dy, transform = translation(0, 0) } = placed(reflection, box);
  const { blur, startAt, endAt, startOpacity, endOpacity } = reflection, height = (part: number): number => box.y + box.height * (1 - part);
  return { type: 'reflection', transform: multiply(translation(dx, dy), transform), blur: blurOf(blur), from: height(startAt), to: height(endAt), startOpacity, endOpacity };
}
