// A Visio gradient covers the geometry, including parts outside the shape's
// nominal rectangle. Which sections count depends on the kind of gradient.
import { resolveColor } from '../../core/color.ts';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { GradientFill } from '../../core/drawing/model.ts';
import type { PaintEnvironment } from '../../core/drawing/paint/environment.ts';
import { fillItem, gradientStops, linearEnds } from '../../core/drawing/paint/fill.ts';
import { inflate, isNowhere, NOWHERE, union } from '../../core/paint/bounds.ts';
import { invertMatrix, solid, transformPoint, type GradientStop, type Item, type Matrix, type Paint, type PathData, type Rect, type Stroke } from '../../core/paint/scene.ts';
import type { Outline } from '../resolve/geometry.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { reachOfEnd } from './lines.ts';

function area(outlines: readonly Outline[], part?: 'filled' | 'lined', matrix?: Matrix): Rect {
  let box = NOWHERE;
  for (const one of outlines) {
    if (part && !one[part]) continue;
    box = union(box, outlineBounds(matrix ? transformPath(one.path, matrix) : one.path));
  }
  return box;
}

// An outline can extend past the gradient when its fill and line both
// have one. Linear gradients reflect past either end of the painted area.
function mirrored(stops: readonly GradientStop[], count: number, before = 0): GradientStop[] {
  const blend: GradientStop[] = [];
  for (let i = 0; i < count; i++) {
    const back = (i - before) % 2 !== 0;
    for (let j = 0; j < stops.length; j++) {
      const { at, color } = stops[back ? stops.length - j - 1 : j]!;
      blend.push({ at: (i + (back ? 1 - at : at)) / count, color });
    }
  }
  return blend;
}

function paint(fill: GradientFill, box: Rect, stops: readonly GradientStop[], outside = 0): Paint | undefined {
  if (!stops.length || isNowhere(box)) return undefined;
  if (stops.length === 1) return solid(stops[0]!.color);
  const { x, y, width, height } = box;
  if (!fill.path) {
    const { from, to } = linearEnds(box, fill.angle ?? 0);
    const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy);
    if (length < 1e-7) return solid(stops[0]!.color);
    if (outside) {
      const n = Math.min(8, Math.ceil(outside / length));
      return { type: 'linear', from: [from[0] - n * dx, from[1] - n * dy], to: [to[0] + n * dx, to[1] + n * dy], stops: mirrored(stops, n * 2 + 1, n) };
    }
    return { type: 'linear', from, to, stops };
  }
  const left = fill.focus?.left ?? 0.5, top = fill.focus?.top ?? 0.5, cx = x + width * left, cy = y + height * top;
  const w = Math.max(left, 1 - left) * width, h = Math.max(top, 1 - top) * height;
  if (fill.path === 'circle') {
    const radius = Math.hypot(w, h), center = [cx, cy] as const;
    if (!radius) return solid(stops[0]!.color);
    if (outside && !(width && height)) {
      const n = Math.min(16, 1 + Math.ceil(outside / radius));
      return { type: 'radial', center, radius: n * radius, stops: mirrored(stops, n) };
    }
    // A radial line around a filled area stops at the circle. Use an
    // interior hard stop, since some backends merge stops at the very end.
    if (outside) return { type: 'radial', center, radius: 2 * radius, stops: [...stops.map(({ at, color }) => ({ at: at / 2, color })), { at: 0.5, color: [0, 0, 0, 0] }] };
    return { type: 'radial', center, radius, stops };
  }
  if (!width || !height) return undefined;
  const focus = { x: cx, y: cy, width: 0, height: 0 };
  const bounds = outside ? { x: cx - w, y: cy - h, width: w * 2, height: h * 2 } : box;
  return { type: 'box', bounds, focus, stops };
}

export function gradientFill(view: SheetView, fill: GradientFill, inside: PathData, outlines: readonly Outline[], linear: Matrix, environment: PaintEnvironment): Item | undefined {
  const classic = !view.is('FillGradientEnabled'), all = classic && fill.path !== 'rect';
  const upright = fill.rotateWithShape === false && (linear[0] !== 1 || linear[1] !== 0 || linear[2] !== 0 || linear[3] !== 1);
  const path = upright ? transformPath(inside, linear) : inside;
  const box = area(outlines, all ? undefined : 'filled', upright ? linear : undefined);
  if (isNowhere(box)) return undefined;
  let item: Item | undefined;
  if (classic && fill.path === 'circle' && box.width && box.height) {
    // Patterns 36–40 predate gradients with stops. They interpolate RGB
    // in an ellipse, reaching the opposite sides of the box on both axes.
    const x = fill.focus!.left, y = fill.focus!.top, w = Math.max(x, 1 - x) * box.width, h = Math.max(y, 1 - y) * box.height;
    const stops = fill.stops.map(({ at, color }) => ({ at, color: resolveColor(color, environment.colors) }));
    item = { type: 'path', path, rule: 'evenodd', fill: { type: 'radial', center: [0, 0], radius: 1, stops, transform: [w, 0, 0, h, box.x + x * box.width, box.y + y * box.height] } };
  } else if (fill.path === 'shape') item = fillItem(path, fill, box, environment);
  else {
    // Returning shadings (26 and 29) interpolate the actual channel
    // values. Only the one-way and box presets interpolate in light.
    const stops = classic && fill.stops.length === 3
      ? fill.stops.map(({ at, color }) => ({ at, color: resolveColor(color, environment.colors) }))
      : gradientStops(fill, environment);
    const brush = paint(fill, box, stops);
    if (brush) item = { type: 'path', path, fill: brush, rule: 'evenodd' };
  }
  return item && upright ? { type: 'group', transform: invertMatrix(linear), items: [item] } : item;
}

export function lineGradient(view: SheetView, fill: GradientFill, outlines: readonly Outline[], width: number, cap: Stroke['cap'], linear: Matrix, environment: PaintEnvironment, heads = false): Paint | undefined {
  const beside = !heads && view.is('FillGradientEnabled');
  const upright = beside && !fill.rotateWithShape && !fill.path;
  const box = area(outlines, beside ? 'lined' : undefined, upright ? linear : undefined);
  if (isNowhere(box)) return undefined;
  const by = beside ? 0 : Math.max(cap === 'round' ? width / 2 : width,
    reachOfEnd(view.number('BeginArrow'), view.number('BeginArrowSize', 2), width),
    reachOfEnd(view.number('EndArrow'), view.number('EndArrowSize', 2), width));
  const result = paint(fill, inflate(box, by), gradientStops(fill, environment), beside ? width / 2 : 0);
  if (!upright || result?.type !== 'linear') return result;
  const back = invertMatrix(linear);
  return { ...result, from: transformPoint(back, ...result.from), to: transformPoint(back, ...result.to) };
}
