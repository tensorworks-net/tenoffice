// Shadows, glows, reflections and soft edges, from DrawingML's terms to those of scenes.
import { resolveColor, type Rgba } from '../../color.ts';
import type { Effects, Frame, Reflection, Shadow } from '../model.ts';
import { multiply, rotation, translation, type Effect, type Matrix, type Rect } from '../../paint/scene.ts';
import { parseXml, child, type XmlElement } from '../../package/xml.ts';
import type { PaintEnvironment } from './environment.ts';

const RADIANS = Math.PI / 180;

const ANCHORS: Readonly<Record<string, readonly [number, number]>> = {
  tl: [0, 0], t: [0.5, 0], tr: [1, 0], l: [0, 0.5], ctr: [0.5, 0.5], r: [1, 0.5], bl: [0, 1], b: [0.5, 1], br: [1, 1],
};

// Behind and around all there is of a shape, its text as well. Some turn with the shape, and are given in its own
// coordinates; `turning` false asks for the others, which fall the same way however it is turned.
export function outerEffects({ outerShadow, reflection }: Effects, box: Rect, environment: PaintEnvironment, turning?: boolean): Effect[] {
  const effects: Effect[] = [], wanted = ({ rotateWithShape = true }: Pick<Shadow, 'rotateWithShape'>): boolean => turning === undefined || rotateWithShape === turning;
  if (reflection && wanted(reflection)) effects.push(reflectionEffect(reflection, box));
  if (outerShadow && wanted(outerShadow)) {
    const { dx, dy, transform } = placed(outerShadow, box);
    effects.push({ type: 'shadow', dx, dy, blur: outerShadow.blur, color: resolveColor(outerShadow.color, environment.colors), ...(transform && { transform }) });
  }
  return effects;
}

// Of the shape only.
export function innerEffects({ innerShadow, glow, softEdge, blur }: Effects, box: Rect, environment: PaintEnvironment): Effect[] {
  const color = (value: Parameters<typeof resolveColor>[0]): Rgba => resolveColor(value, environment.colors);
  const effects: Effect[] = [];
  if (innerShadow) {
    const { dx, dy } = placed(innerShadow, box);
    effects.push({ type: 'innerShadow', dx, dy, blur: innerShadow.blur, color: color(innerShadow.color) });
  }
  if (blur?.radius) effects.push({ type: 'blur', radius: blur.radius });
  if (softEdge?.radius) effects.push({ type: 'softEdge', radius: softEdge.radius });
  if (glow?.radius) effects.push({ type: 'glow', radius: glow.radius, color: color(glow.color) });
  return effects;
}

// How far a shadow is off, and how it is stretched and slanted about the corner or side it is tied to.
function placed({ distance, direction, scaleX = 1, scaleY = 1, skewX = 0, skewY = 0, align = 'b' }: Omit<Shadow, 'color' | 'blur'>, box: Rect):
{ readonly dx: number; readonly dy: number; readonly transform?: Matrix } {
  const [across, down] = ANCHORS[align] ?? [0.5, 1], x = box.x + box.width * across, y = box.y + box.height * down;
  const dx = distance * Math.cos(direction * RADIANS), dy = distance * Math.sin(direction * RADIANS);
  if (scaleX === 1 && scaleY === 1 && !skewX && !skewY) return { dx, dy };
  const stretch: Matrix = [scaleX, Math.tan(skewY * RADIANS), Math.tan(skewX * RADIANS), scaleY, 0, 0];
  return { dx, dy, transform: multiply(translation(x, y), multiply(stretch, translation(-x, -y))) };
}

function reflectionEffect(reflection: Reflection, box: Rect): Effect {
  const { dx, dy, transform = translation(0, 0) } = placed(reflection, box);
  const { blur, startAt, endAt, startOpacity, endOpacity } = reflection;
  return { type: 'reflection', transform: multiply(translation(dx, dy), transform), blur, from: startAt, to: endAt, startOpacity, endOpacity };
}

// ---- bevels ----

const bevels = new Map<string, number>();

// Edges that stand out are only hinted at: light from the upper left, and shade at the lower right.
export function bevelEffects(scene3d: string | undefined, frame: Frame | undefined): Effect[] {
  if (!scene3d) return [];
  let width = bevels.get(scene3d);
  if (width === undefined) bevels.set(scene3d, width = bevelWidth(scene3d));
  if (!width) return [];
  const [x, y] = lightFrom(frame?.rotation ?? 0), blur = width, off = width / 3;
  return [
    { type: 'innerShadow', dx: x * off, dy: y * off, blur, color: [255, 255, 255, 0.5] },
    { type: 'innerShadow', dx: -x * off, dy: -y * off, blur, color: [0, 0, 0, 0.35] },
  ];
}

const lightFrom = (degrees: number): readonly [number, number] => {
  const [a, b] = rotation(-degrees);
  return [a - b, b + a].map((value) => value * Math.SQRT1_2) as [number, number];
};

function bevelWidth(xml: string): number {
  let root: XmlElement;
  try {
    root = parseXml(`<x>${xml}</x>`);
  } catch {
    return 0;
  }
  const bevel = child(root, 'a:sp3d', 'a:bevelT');
  return bevel ? Math.min(12, Number(bevel.attributes['w'] ?? 76_200) / 12_700) : 0;
}
