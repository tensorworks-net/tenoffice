// Fills to paint. Everything is computed for a box, that of the shape before it is turned.
import { mixLight, resolveColor, toHex, type Rgba } from '../../color.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { inflate } from '../../paint/bounds.ts';
import { themedId } from '../../paint/themed.ts';
import { ellipticalArc } from '../geometry/arc.ts';
import { transformPath } from '../geometry/transform.ts';
import type { Fill, GradientFill, ImageFill, Insets } from '../model.ts';
import { rectPath, rotation, solid, translation, type GradientPaint, type GradientStop, type ImageFilter, type ImageItem, type Item, type Matrix, type Paint, type PathData, type PatternPaint, type Rect, type Scene } from '../../paint/scene.ts';
import type { PaintEnvironment } from './environment.ts';
import { patternPaint } from './patterns.ts';

// The paint of a fill in a box, or undefined if nothing is painted. `turned` is the shape's rotation, which a fill that
// does not turn with it has to undo.
export function fillPaint(fill: Fill | undefined, box: Rect, environment: PaintEnvironment, turned = 0): Paint | undefined {
  const { colors } = environment;
  switch (fill?.type) {
    case 'solid': return solid(resolveColor(fill.color, colors));
    case 'gradient': return aroundPoint(gradientPaint(fill, box, environment, fill.rotateWithShape === false ? turned : 0), box);
    case 'pattern': {
      const paint = patternPaint(fill.preset, resolveColor(fill.foreground, colors), resolveColor(fill.background, colors));
      return turned ? { ...paint, transform: rotation(-turned) } : paint; // never turns with the shape
    }
    case 'image': return imagePaint(fill, box, environment);
    default: return undefined;
  }
}

// A path filled. Pictures that are not tiled are cut out rather than made a pattern, which keeps them sharp.
export function fillItem(path: PathData, fill: Fill | undefined, box: Rect, environment: PaintEnvironment, turned = 0): Item | undefined {
  if (fill?.type === 'image' && !fill.tile) {
    const image = imageItem(fill, box, environment);
    return image && { type: 'group', clip: path, items: [image] };
  }
  if (fill?.type === 'gradient' && fill.path === 'shape' && !equal(path, rectPath(box))) {
    const paint = gradientPaint(fill, box, environment, turned);
    if (paint?.type === 'box' && isOpaque(paint.stops) && box.width > 0 && box.height > 0) return alongOutline(path, paint, box);
  }
  const paint = fillPaint(fill, box, environment, turned);
  return paint && { type: 'path', path, fill: paint };
}

export const inset = ({ x, y, width, height }: Rect, by: Insets | undefined): Rect => (by ? {
  x: x + by.left * width,
  y: y + by.top * height,
  width: Math.max(0, width * (1 - by.left - by.right)),
  height: Math.max(0, height * (1 - by.top - by.bottom)),
} : { x, y, width, height });

// ---- gradients ----

const RADIANS = Math.PI / 180;
const LEAST_TILE = 0.75;                   // points: nobody sees what is in smaller ones

function gradientPaint(fill: GradientFill, box: Rect, environment: PaintEnvironment, turned: number): Paint | undefined {
  const all = inset(box, fill.tile);
  if (all.width >= LEAST_TILE && all.height >= LEAST_TILE && !covers(all, box)) {
    const cell = { x: 0, y: 0, width: all.width, height: all.height }, { tile: _, ...whole } = fill, paint = gradientPaint(whole, cell, environment, turned);
    return paint && repeated({ type: 'path', path: rectPath(cell), fill: paint }, cell, fill.flip, all.x, all.y);
  }
  const stops = gradientStops(fill, environment);
  if (stops.length < 2) return stops[0] && solid(stops[0].color);
  if (!fill.path) return { type: 'linear', ...linearEnds(all, (fill.angle ?? 0) - turned, fill.scaled), stops };
  const focus = inset(box, fill.focus ?? MIDDLE);
  if (fill.path !== 'circle') return { type: 'box', bounds: all, focus, stops };

  // Circles growing from a point to the one around the box. A focus with a size is the point that parts what is left of it on both sides
  // of the box as the sides themselves are parted.
  const share = (from: number, size: number, start: number, length: number): number => start + (from === start ? 0 : (from - start) * length / (length - size));
  const center = middle(all), radius = Math.hypot(all.width, all.height) / 2, x = share(focus.x, focus.width, all.x, all.width), y = share(focus.y, focus.height, all.y, all.height);
  const dx = x - center[0], dy = y - center[1], away = Math.hypot(dx, dy), within = Math.min(1, (radius * 0.99) / away);
  if (isOpaque(stops) && within < 1) {
    return ringed(box, stops, (part) => {
      const [cx, cy, r] = [between(x, center[0], part), between(y, center[1], part), radius * part];
      return [['M', cx + r, cy], ...ellipticalArc(cx, cy, r, r, 0, 2 * Math.PI).map((curve) => ['C', ...curve] as const), ['Z']];
    });
  }
  return { type: 'radial', center, radius, ...(away > radius * 1e-4 && { focus: [center[0] + dx * within, center[1] + dy * within] as const }), stops };
}

const covers = (one: Rect, other: Rect): boolean => one.x <= other.x && one.y <= other.y && one.x + one.width >= other.x + other.width && one.y + one.height >= other.y + other.height;
const middle = ({ x, y, width, height }: Rect): readonly [number, number] => [x + width / 2, y + height / 2];
const between = (from: number, to: number, part: number): number => from + (to - from) * part;
const isOpaque = (stops: readonly GradientStop[]): boolean => stops.every(({ color }) => color[3] === 1);

// Boxes that grow from one outside of what they fill are drawn one by one, as no backend has a paint for them.
function aroundPoint(paint: Paint | undefined, box: Rect): Paint | undefined {
  if (paint?.type !== 'box' || !isOpaque(paint.stops) || covers(inflate(paint.bounds, 0.01), paint.focus)) return paint;
  const { bounds, focus, stops } = paint;
  return ringed(box, stops, (part) => rectPath({
    x: between(focus.x, bounds.x, part), y: between(focus.y, bounds.y, part), width: between(focus.width, bounds.width, part), height: between(focus.height, bounds.height, part),
  }));
}

// Outlines in the coordinates of the box, each filled with the color of its part of the way.
function ringed(box: Rect, stops: readonly GradientStop[], outline: (part: number) => PathData): PatternPaint {
  const width = box.width + 2 * EDGE, height = box.height + 2 * EDGE, x = box.x - EDGE, y = box.y - EDGE;
  return { type: 'pattern', tile: nested(rectPath({ x: 0, y: 0, width, height }), (part) => transformPath(outline(part), translation(-x, -y)), stops), width, height, transform: translation(x, y) };
}

const EDGE = 2;                            // that a tile is larger than what it fills, so that its neighbors do not shine through

// The outline of the shape itself, growing from the focus. If it is a rectangle, that is what a box gradient is.
function alongOutline(path: PathData, { bounds, focus, stops }: GradientPaint & { type: 'box' }, box: Rect): Item {
  const outline = (part: number): PathData => {
    const across = between(focus.width, bounds.width, part) / box.width, down = between(focus.height, bounds.height, part) / box.height;
    return transformPath(path, [across, 0, 0, down, between(focus.x, bounds.x, part) - box.x * across, between(focus.y, bounds.y, part) - box.y * down]);
  };
  // Only what lies upon it is cut out, for the edges of what is cut are not always smooth.
  const [first, ...rings] = nested(path, outline, stops);
  return { type: 'group', items: [first!, { type: 'group', clip: path, items: rings }] };
}

// Outlines painted one upon the other, from the last color to the first. What none of them reaches has the last.
function nested(all: PathData, outline: (part: number) => PathData, stops: readonly GradientStop[]): Item[] {
  const steps = Math.min(128, 16 + Math.ceil(changes(stops) / 3));
  return [{ type: 'path', path: all, fill: solid(stops.at(-1)!.color) }, ...Array.from({ length: steps }, (_, i): Item => {
    const part = 1 - (i + 1) / steps;
    return { type: 'path', path: outline(part + 0.5 / steps), fill: solid(colorAt(stops, part)) };
  })];
}

const changes = (stops: readonly GradientStop[]): number =>
  stops.slice(1).reduce((sum, { color }, i) => sum + change(stops[i]!.color, color), 0);
const change = (from: Rgba, to: Rgba): number => Math.max(...from.map((channel, k) => Math.abs(to[k]! - channel) * (k === 3 ? 255 : 1)));

function colorAt(stops: readonly GradientStop[], at: number): Rgba {
  const next = stops.findIndex((stop) => stop.at >= at), to = stops[next], from = stops[next - 1];
  if (!to) return stops.at(-1)!.color;
  const part = from ? (at - from.at) / (to.at - from.at) : 1;
  return to.color.map((channel, k) => (from ? from.color[k]! + (channel - from.color[k]!) * part : channel)) as unknown as Rgba;
}

const MIDDLE: Insets = { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 };

// Between two colors, there or there and back, Office mixes light, and leaves the one and reaches the other gently; three
// and more it mixes evenly, by their numbers, and also two that one can see through (all measured in PowerPoint's pictures
// of slides). The backends do the latter, so the former get stops in between.
const isOfTwoColors = (stops: readonly GradientStop[]): boolean =>
  isOpaque(stops) && stops[0]!.at === 0 && stops.at(-1)!.at === 1 && (stops.length === 2 || (stops.length === 3 && !change(stops[0]!.color, stops[2]!.color)));

// Repeated artwork often has hundreds of shapes with the same two
// colors. Share the sampled steps even when the shapes have different
// bounds. Use resolved colors so themes and overrides cannot alias.
const blends = new Map<string, readonly GradientStop[]>();
export function gradientStops(fill: GradientFill, environment: PaintEnvironment): readonly GradientStop[] {
  const own = fill.stops.map(({ at, color }) => ({ at, color: resolveColor(color, environment.colors) })).sort((a, b) => a.at - b.at);
  if (own.length < 2 || !isOfTwoColors(own)) return own;
  const key = `${own[0]!.color} ${own[1]!.color} ${own[1]!.at} ${own.length}`;
  const known = blends.get(key);
  if (known) return known;
  const stops = own.flatMap((stop, i) => (i ? inLight(own[i - 1]!, stop) : stop));
  if (blends.size >= 256) blends.clear();
  blends.set(key, stops);
  return stops;
}

// The stops after `from`, up to `to`.
function inLight(from: GradientStop, to: GradientStop): GradientStop[] {
  const pieces = Math.min(20, Math.max(1, Math.ceil(change(from.color, to.color) / 12)));
  return Array.from({ length: pieces }, (_, k): GradientStop => {
    const part = (k + 1) / pieces;
    return part === 1 ? to : { at: from.at + (to.at - from.at) * part, color: mixLight(from.color, to.color, lightAt(part)) };
  });
}

// How much of the second color's light there is at each tenth of the way, and evenly between them.
const LIGHT = [0, 0.037, 0.097, 0.2, 0.333, 0.5, 0.667, 0.8, 0.903, 0.963, 1];
function lightAt(part: number): number {
  const i = Math.min(LIGHT.length - 2, Math.floor(part * 10));
  return between(LIGHT[i]!, LIGHT[i + 1]!, part * 10 - i);
}

// Where a gradient at this angle starts and ends, so that it reaches the corners of the box. A scaled one goes at its
// angle in a square that is then stretched to the box: at 45° the middle color runs from corner to corner.
export function linearEnds({ x, y, width, height }: Rect, angle: number, scaled = false): { readonly from: readonly [number, number]; readonly to: readonly [number, number] } {
  let dx = Math.cos(angle * RADIANS), dy = Math.sin(angle * RADIANS);
  if (scaled && width > 0 && height > 0) {
    const across = dx * height, down = dy * width, length = Math.hypot(across, down);
    dx = across / length;
    dy = down / length;
  }
  const half = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
  const cx = x + width / 2, cy = y + height / 2;
  return { from: [cx - dx * half, cy - dy * half], to: [cx + dx * half, cy + dy * half] };
}

// ---- pictures ----

// A picture where it is seen. Parts of it that are cropped away are neither drawn nor counted.
export function imageItem(fill: ImageFill, box: Rect, environment: PaintEnvironment, bounds = inset(box, fill.stretch)): ImageItem | undefined {
  const vector = fill.svg, themed = vector === undefined ? undefined : environment.themed?.(vector);
  const image = themed?.length ? themedId(vector!, themed.map(({ name, color }) => ({ name, rgb: toHex(resolveColor(color, environment.colors)) }))) : vector ?? fill.media;
  if (image === undefined || !(bounds.width > 0 && bounds.height > 0)) return undefined;
  const { crop } = fill;
  const filters = fill.changes?.flatMap((change): ImageFilter[] => {
    const color = (value: Parameters<typeof resolveColor>[0]): Rgba => resolveColor(value, environment.colors);
    switch (change.type) {
      case 'duotone': return [{ type: 'duotone', dark: color(change.colors[0]), light: color(change.colors[1]) }];
      case 'recolor': return [{ type: 'recolor', from: color(change.from), to: color(change.to) }];
      default: return [change];
    }
  });
  return {
    type: 'image', image, bounds,
    ...(crop && { crop: { x: crop.left, y: crop.top, width: 1 - crop.left - crop.right, height: 1 - crop.top - crop.bottom } }),
    ...(fill.opacity !== undefined && fill.opacity < 1 && { opacity: fill.opacity }),
    ...(filters?.length && { filters }),
  };
}

// Where the corners, sides and the middle of a box are, as shares of it.
export const ANCHORS: Readonly<Record<string, readonly [number, number]>> = {
  tl: [0, 0], t: [0.5, 0], tr: [1, 0], l: [0, 0.5], ctr: [0.5, 0.5], r: [1, 0.5], bl: [0, 1], b: [0.5, 1], br: [1, 1],
};

function imagePaint(fill: ImageFill, box: Rect, environment: PaintEnvironment): Paint | undefined {
  const { tile } = fill;
  if (!tile) {
    const whole = { x: 0, y: 0, width: box.width, height: box.height };
    const image = imageItem(fill, whole, environment);
    return image && { type: 'pattern', tile: [{ type: 'group', clip: rectPath(whole), items: [image] }], width: box.width, height: box.height, transform: [1, 0, 0, 1, box.x, box.y] };
  }
  const size = environment.images?.(fill.media ?? fill.svg ?? '') ?? { width: 72, height: 72 };
  const width = Math.max(LEAST_TILE, size.width * (tile.scaleX ?? 1)), height = Math.max(LEAST_TILE, size.height * (tile.scaleY ?? 1)); // what is left of a cropped one is as large as all of it
  const cell = { x: 0, y: 0, width, height };
  const image = imageItem(fill, cell, environment, cell);
  if (!image) return undefined;

  const [across, down] = entryOf(ANCHORS, tile.align ?? 'tl') ?? [0, 0];
  const x = box.x + (box.width - width) * across + (tile.x ?? 0), y = box.y + (box.height - height) * down + (tile.y ?? 0);
  return repeated(image, cell, tile.flip, x, y);
}

// One thing over and over, once at x and y. Where it is mirrored every other time, two or four make up a tile.
function repeated(item: Item, { width, height }: Pick<Rect, 'width' | 'height'>, flip: GradientFill['flip'], x: number, y: number): PatternPaint {
  const flipX = flip === 'x' || flip === 'xy', flipY = flip === 'y' || flip === 'xy';
  const mirrored = (transform: Matrix): Item => ({ type: 'group', transform, items: [item] });
  const tile: Item[] = [item];
  if (flipX) tile.push(mirrored([-1, 0, 0, 1, 2 * width, 0]));
  if (flipY) tile.push(mirrored([1, 0, 0, -1, 0, 2 * height]));
  if (flipX && flipY) tile.push(mirrored([-1, 0, 0, -1, 2 * width, 2 * height]));
  return { type: 'pattern', tile, width: flipX ? width * 2 : width, height: flipY ? height * 2 : height, transform: translation(x, y) };
}

// One color to stand for a paint where only one can be used.
const averageColor = (paint: Paint): Rgba | undefined =>
  (paint.type === 'solid' ? paint.color : paint.type === 'pattern' ? undefined : mean(paint.stops.map(({ color }) => color)));
export const mean = (colors: readonly Rgba[]): Rgba | undefined =>
  (colors.length ? [0, 1, 2, 3].map((i) => colors.reduce((sum, color) => sum + color[i]!, 0) / colors.length) as unknown as Rgba : undefined);

// The first color there is, that of a gradient being the mean of it.
export function firstColor(items: Scene): Rgba | undefined {
  for (const item of items) {
    const fill = item.type === 'path' || item.type === 'text' ? item.fill : undefined;
    const found = item.type === 'group' ? firstColor(item.items) : fill && averageColor(fill);
    if (found) return found;
  }
  return undefined;
}
