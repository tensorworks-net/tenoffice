// ShapeSheet USE("name") draws the shapes of a master as a fill, a line or the end of a line.
// The master's alignment box is the repeat distance. Its ink can extend beyond that box.
import type { Rgba } from '../../core/color.ts';
import type { Point } from '../../core/drawing/geometry/path.ts';
import { NOWHERE, transformRect, union } from '../../core/paint/bounds.ts';
import { invertMatrix, solid, translation, type Item, type Matrix, type Paint, type PathData, type Rect, type Scene } from '../../core/paint/scene.ts';
import { matrixOf, type PageSize } from '../resolve/pages.ts';
import type { PageSheets } from '../resolve/sheets.ts';
import { endScale, type CustomEnd } from './lines.ts';

export interface Motif {
  readonly flags: number;
  readonly width: number;
  readonly height: number;
  readonly pinX: number;
  readonly pinY: number;
  readonly scale: number;
  readonly items: Scene;
}

// Black in the master takes the chosen pattern color. The other colors are part of the design.
// Keep the shapes of a pattern out of selection, links and the page's shape index.
function colored(scene: Scene, ink: Rgba, paper?: Rgba): Scene {
  const recolor = (paint: Paint): Paint => {
    if (paint.type !== 'solid') return paint;
    const [r, g, b, alpha] = paint.color;
    if (r !== g || r !== b) return paint;
    const color = r === 0 ? ink : r === 255 ? paper : undefined;
    return color ? solid([color[0], color[1], color[2], color[3] * alpha]) : paint;
  };
  return scene.map((item): Item => {
    if (item.type === 'group') {
      const { source: _, link: _link, ...group } = item;
      return { ...group, items: colored(item.items, ink, paper) };
    }
    if (item.type === 'image') return item;
    return { ...item, ...(item.fill && { fill: recolor(item.fill) }), ...(item.stroke && { stroke: { ...item.stroke, paint: recolor(item.stroke.paint) } }) };
  });
}

const colors = new WeakMap<Motif, Map<string, Motif>>();
export function inked(pattern: Motif, ink: Rgba, paper?: Rgba): Motif {
  const key = ink.join(' ') + '/' + (paper?.join(' ') ?? '');
  let byInk = colors.get(pattern);
  if (!byInk) colors.set(pattern, byInk = new Map());
  const known = byInk.get(key);
  if (known) return known;
  const made = { ...pattern, items: colored(pattern.items, ink, paper) };
  if (byInk.size < 64) byInk.set(key, made);
  return made;
}

export function motifOf(sheets: PageSheets, page: PageSize, items: Scene): Motif | undefined {
  if (!items.length) return undefined;
  let box = NOWHERE;
  for (const view of sheets.shapes) {
    const width = view.number('Width') * page.scale, height = view.number('Height') * page.scale;
    const local = { x: Math.min(0, width), y: Math.min(0, height), width: Math.abs(width), height: Math.abs(height) };
    box = union(box, transformRect(matrixOf(view, page), local));
  }
  const { x, y, width, height } = box, single = sheets.shapes.length === 1 ? sheets.shapes[0] : undefined;
  const pinX = single ? single.number('PinX') * page.scale - x : width / 2;
  const pinY = single ? page.height - single.number('PinY') * page.scale - y : height / 2;
  if (![x, y, width, height, pinX, pinY, page.scale].every(Number.isFinite) || width < 1e-6 || height < 1e-6 || !(page.scale > 0)) return undefined;
  return {
    flags: Number(sheets.contents.attributes?.['PatternFlags']), width, height, pinX, pinY, scale: page.scale,
    items: [{ type: 'group', items, transform: translation(-x, -y) }],
  };
}

export function patternedFill(page: PageSize, inside: PathData, box: Rect, pattern: Motif, pin: Point): Item {
  const { flags, width, height, items } = pattern, fit = flags & 0x3000;
  const scale = flags & 0x4000 ? page.scale / pattern.scale : 1;
  if (!fit) {
    // Visio starts at the lower left in shape coordinates, so the tile turns and flips with the shape.
    const transform: Matrix = [scale, 0, 0, scale, box.x, box.y + box.height];
    return { type: 'path', path: inside, fill: { type: 'pattern', tile: items, width, height, transform }, rule: 'evenodd' };
  }
  const sx = fit === 0x2000 ? box.width / width : scale, sy = fit === 0x2000 ? box.height / height : scale;
  const transform: Matrix = [sx, 0, 0, sy, fit === 0x2000 ? box.x : pin[0] - pattern.pinX * sx, fit === 0x2000 ? box.y : pin[1] - pattern.pinY * sy];
  return { type: 'group', clip: inside, clipRule: 'evenodd', items: [{ type: 'group', items, transform }] };
}

// Inline ends face out of the line. Upright ends cancel every rotation and flip
// enclosing the shape. A scaled end is independent of both weight and arrow size.
export function patternedEnd(pattern: Motif, page: PageSize, linear: Matrix, weight: number, size: number): CustomEnd {
  const { flags, items, pinX, pinY } = pattern, upright = flags & 0x100 ? invertMatrix(linear) : undefined;
  const scale = flags & 0x400 ? page.scale / pattern.scale : (weight || 0.25) * endScale(size) / pattern.height;
  return {
    back: upright ? 0 : Math.max(0, pinX * scale),
    draw([x, y], dx, dy) {
      const [u, v, w, z] = upright ?? [dx, dy, -dy, dx], a = u * scale, b = v * scale, c = w * scale, d = z * scale;
      return { type: 'group', items, transform: [a, b, c, d, x - a * pinX - c * pinY, y - b * pinX - d * pinY] };
    },
  };
}
