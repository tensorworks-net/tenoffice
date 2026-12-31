// Which rectangle the parts of a scene cover, so that a backend can skip what is out of sight and knows how large a
// layer has to be. The rectangles may be somewhat larger than what is painted, never smaller.
import { type Effect, type GroupItem, IDENTITY, invertMatrix, type Item, type Matrix, type PathData, type Rect, type Scene, type TextItem } from './scene.ts';

export const NOWHERE: Rect = { x: Infinity, y: Infinity, width: -Infinity, height: -Infinity };

export const isNowhere = (rect: Rect): boolean => !(rect.width >= 0 && rect.height >= 0);

export const inflate = ({ x, y, width, height }: Rect, by: number): Rect => ({ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by });

export const translated = (rect: Rect, dx: number, dy: number): Rect => ({ ...rect, x: rect.x + dx, y: rect.y + dy });

export function union(a: Rect, b: Rect): Rect {
  if (isNowhere(a)) return b;
  if (isNowhere(b)) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

export function intersection(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width >= 0 && height >= 0 ? { x, y, width, height } : NOWHERE;
}

export const intersects = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

export function transformRect(matrix: Matrix, rect: Rect): Rect {
  if (isNowhere(rect)) return NOWHERE;
  // The signs of the two coefficients on each axis tell us which corner
  // gives the minimum and maximum, including under skew and reflection.
  const [a, b, c, d, e, f] = matrix, { x, y } = rect, x2 = x + rect.width, y2 = y + rect.height;
  const left = a * (a < 0 ? x2 : x) + c * (c < 0 ? y2 : y) + e, right = a * (a < 0 ? x : x2) + c * (c < 0 ? y : y2) + e;
  const top = b * (b < 0 ? x2 : x) + d * (d < 0 ? y2 : y) + f, bottom = b * (b < 0 ? x : x2) + d * (d < 0 ? y : y2) + f;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Around points, as many as there may be.
export function pointBounds(points: Iterable<readonly [number, number]>): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of points) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return left <= right ? { x: left, y: top, width: right - left, height: bottom - top } : NOWHERE;
}

// Of the points and control points, which is around the curve or a little more.
export function pathBounds(path: PathData): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const command of path) {
    for (let i = 1; i < command.length; i += 2) {
      const x = command[i] as number, y = command[i + 1] as number;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return left <= right ? { x: left, y: top, width: right - left, height: bottom - top } : NOWHERE;
}

const known = new WeakMap<Item | Scene, Rect>();

function remembered<T extends Item | Scene>(of: T, compute: (of: T) => Rect): Rect {
  let bounds = known.get(of);
  if (!bounds) known.set(of, bounds = compute(of));
  return bounds;
}

export const sceneBounds = (scene: Scene): Rect => remembered(scene, () => {
  let bounds = NOWHERE;
  for (const item of scene) bounds = union(bounds, itemBounds(item));
  return bounds;
});

// In the coordinates the item is given in.
export function itemBounds(item: Item): Rect {
  switch (item.type) {
    case 'text': return textBounds(item);
    case 'image': return item.bounds;
    case 'path': return remembered(item, () => inflate(pathBounds(item.path), item.stroke ? strokeReach(item.stroke) : 0));
    case 'group': return remembered(item, groupBounds);
  }
}

// Glyphs reach beyond their line, most of all accents on capitals, italics and scripts with tall stacks.
const textBounds = ({ x, y, width, font: { size }, stroke }: TextItem): Rect =>
  inflate({ x: x - size * 0.5, y: y - size * 1.5, width: width + size, height: size * 2.2 }, stroke?.width ?? 0);

const strokeReach = ({ width, join = 'miter', miterLimit = 10, cap }: { width: number; join?: string; miterLimit?: number; cap?: string }): number =>
  (width / 2) * Math.max(join === 'miter' ? miterLimit : 1, cap === 'square' ? Math.SQRT2 : 1);

function groupBounds(group: GroupItem): Rect {
  const bounds = effectsBounds(group);
  return group.transform ? transformRect(group.transform, bounds) : bounds;
}

// Of a group with its effects, in its own coordinates.
export function effectsBounds(group: GroupItem): Rect {
  const { effects = [] } = group, content = contentBounds(group), blurs = effects.filter(({ type }) => type === 'blur');
  const itself = blurs.reduce((all, effect) => union(all, effectBounds(effect, content)), content); // of which the others are made
  return effects.reduce((all, effect) => union(all, effectBounds(effect, itself)), itself);
}

// Of what is in a group, in its own coordinates and without its effects.
export const contentBounds = ({ items, clip }: GroupItem): Rect => (clip ? intersection(pathBounds(clip), sceneBounds(items)) : sceneBounds(items));

// A glow is the group grown by a part of its radius and then blurred, and a soft edge takes away what is around the group, grown and
// blurred: as measured across the edges of rectangles in PowerPoint 2021, with radii from 5 to 30 points.
export const GLOW = { by: 0.45, blur: 1 / 3 }, SOFT_EDGE = { by: 0.9, blur: 2 / 3 };

// Where an effect paints, for a group that covers `content`. A blur is faint beyond twice its radius.
export function effectBounds(effect: Effect, content: Rect): Rect {
  switch (effect.type) {
    case 'shadow': return translated(inflate(transformRect(effect.transform ?? IDENTITY, content), effect.blur * 2), effect.dx, effect.dy);
    case 'glow': return inflate(content, (effect.spread ?? effect.radius * GLOW.by) + effect.radius * 2 * GLOW.blur);
    case 'blur': return inflate(content, effect.radius * 2);
    case 'reflection': return inflate(transformRect(effect.transform, content), effect.blur * 2);
    case 'innerShadow':
    case 'softEdge': return content;
  }
}

// The other way round: what of the group matters to what an effect paints in `visible`.
export function effectSource(effect: Effect, visible: Rect): Rect {
  switch (effect.type) {
    case 'shadow': return transformRect(invertMatrix(effect.transform ?? IDENTITY), translated(inflate(visible, effect.blur * 2), -effect.dx, -effect.dy));
    case 'innerShadow': return translated(inflate(visible, effect.blur * 2), -effect.dx, -effect.dy);
    case 'reflection': return transformRect(invertMatrix(effect.transform), inflate(visible, effect.blur * 2));
    case 'blur': return inflate(visible, effect.radius * 2);
    case 'glow': return inflate(visible, (effect.spread ?? effect.radius * GLOW.by) + effect.radius * 2 * GLOW.blur);
    case 'softEdge': return inflate(visible, (effect.spread ?? effect.radius * SOFT_EDGE.by) + effect.radius * 2 * SOFT_EDGE.blur);
  }
}
