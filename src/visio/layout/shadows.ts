// A shadow is positioned on the page, even inside a turned or mirrored
// group. Its origin depends on the painted area, including line ends.
import { resolveColor } from '../../core/color.ts';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { inflate, intersection, isNowhere, itemBounds, NOWHERE, transformRect, union } from '../../core/paint/bounds.ts';
import { invertMatrix, multiply, type Effect, type Matrix, type Rect, type Scene } from '../../core/paint/scene.ts';
import { colorAt } from '../resolve/colors.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { hiddenByLayer, hiddenWithMembers, INCH, matrixOf, type PageSize, type Printing } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';

// The conservative bounds for culling include e.g. a possible miter that
// extends ten half-widths. That extra space would move the shadow itself.
function ink(items: Scene, matrix: Matrix, labels = true): Rect {
  let all = NOWHERE;
  for (const item of items) {
    let area: Rect;
    switch (item.type) {
      case 'group': {
        if (item.opacity === 0) continue;
        const next = item.transform ? multiply(matrix, item.transform) : matrix;
        area = ink(item.items, next, labels);
        if (item.clip) area = intersection(area, outlineBounds(transformPath(item.clip, next)));
        break;
      }
      case 'path':
        if ((!item.stroke && !item.fill) || !item.path.length) continue;
        area = outlineBounds(transformPath(item.path, matrix));
        if (item.stroke) area = inflate(area, item.stroke.width / 2);
        break;
      case 'image':
        if (item.opacity === 0) continue;
        area = transformRect(matrix, item.bounds);
        break;
      case 'text': {
        if (!labels || (!item.fill && !item.stroke)) continue;
        // Keep horizontal overhang, but use a single Visio line around
        // the baseline rather than the full vertical clipping margin.
        const { x, width } = itemBounds(item), { size } = item.font;
        area = transformRect(matrix, { x, width, y: item.y - 0.8 * size, height: 1.2 * size });
        break;
      }
    }
    all = union(all, area);
  }
  return all;
}

export function shadowOf(view: SheetView, page: PageSize, linear: Matrix, items: Scene): Effect | undefined {
  const kind = view.number('ShapeShdwType'), sheet = kind ? view : view.uses(view.page.sheet);
  const unit = kind ? INCH : page.scale, prefix = kind ? 'ShapeShdw' : 'Shdw';
  const inverse = invertMatrix(linear), [a, b, c, d] = inverse;
  const right = sheet.number(prefix + 'OffsetX') * unit, below = -sheet.number(prefix + 'OffsetY') * unit;
  const dx = a * right + c * below, dy = b * right + d * below;
  const color = resolveColor(colorAt(view, 'ShdwForegnd', 'ShdwForegndTrans') ?? { rgb: '000000' });
  // Visio's blur is three standard deviations. Scene radii are two.
  const blur = kind ? Math.max(0, view.number('ShapeShdwBlur')) * (INCH * 2 / 3) : 0;
  if (kind === 3) return { type: 'innerShadow', dx, dy, blur, color };
  const factor = Math.min(2, sheet.number(prefix + 'ScaleFactor', 1));
  if (factor <= 0) return undefined;
  const oblique = (kind || sheet.number('ShdwType')) === 2;
  if (!oblique && factor === 1) return { type: 'shadow', dx, dy, blur, color };
  const box = ink(items, linear);
  if (isNowhere(box)) return undefined;
  let projected: Matrix;
  if (oblique) {
    // Project heights about the bottom edge. Past a right angle the
    // projection lies below that edge, and the base keeps its full width.
    const angle = sheet.number(prefix + 'ObliqueAngle'), x = factor * Math.sin(angle), y = factor * Math.cos(angle);
    if (Math.abs(y) < 1e-12) return undefined;
    const base = box.y + box.height;
    projected = [1, 0, -x, y, base * x, base * (1 - y)];
  } else {
    projected = [factor, 0, 0, factor, (1 - factor) * (box.x + box.width / 2), (1 - factor) * (box.y + box.height / 2)];
  }
  return { type: 'shadow', dx, dy, blur, color, transform: multiply(inverse, multiply(projected, linear)) };
}

// Visio places the mirror in page coordinates, against the outlines
// including half the line weight, even for a pen with no visible ink.
// A label and the effects can show up in the reflection without moving it.
export function reflected(view: SheetView, page: PageSize, linear: Matrix, items: Scene, size: number, hidden: ReadonlySet<string>, printing: Printing): Scene {
  let bounds = NOWHERE, ends = false;
  const include = (shape: SheetView, matrix: Matrix, depth: number): void => {
    if (depth && (shape.type === 'guide' || hiddenWithMembers(shape, printing))) return;
    const hiddenHere = depth && hiddenByLayer(shape, hidden, printing);
    const half = Math.max(0, shape.number('LineWeight')) * INCH / 2;
    for (const outline of hiddenHere || shape.type === 'group' && !shape.number('DisplayMode', 2) ? [] : outlinesOf(shape, page.scale)) {
      const box = outlineBounds(transformPath(outline.path, matrix));
      bounds = union(bounds, inflate(box, half));
    }
    if (!hiddenHere && (shape.is('BeginArrow') || shape.is('EndArrow'))) ends = true;
    if (depth < 50) for (const child of shape.shapes) include(child, multiply(matrix, matrixOf(child, page)), depth + 1);
  };
  include(view, linear, 0);
  if (isNowhere(bounds)) return items;
  if (ends) bounds = union(bounds, ink(items, linear, false));
  const bottom = bounds.y + bounds.height, from = bottom + view.number('ReflectionDist') * INCH / 2;
  const to = from - (from - bounds.y) * Math.min(1, size);
  if (!(from > to)) return items;
  const reflection: Effect = {
    type: 'reflection', transform: [1, 0, 0, -1, 0, 2 * from], from, to,
    blur: Math.max(0, view.number('ReflectionBlur')) * (INCH * 2 / 3),
    startOpacity: Math.max(0, Math.min(1, 1 - view.number('ReflectionTrans'))), endOpacity: 0,
  };
  if (linear[0] === 1 && linear[3] === 1 && !linear[1] && !linear[2]) return [{ type: 'group', effects: [reflection], items }];
  return [{ type: 'group', effects: [reflection], transform: invertMatrix(linear), items: [{ type: 'group', transform: linear, items }] }];
}
