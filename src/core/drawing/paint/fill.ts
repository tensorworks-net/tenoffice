// Fills to paint. Everything is computed for a box, that of the shape before it is turned.
import { mixLight, resolveColor, type Rgba } from '../../color.ts';
import type { Fill, GradientFill, ImageFill, Insets } from '../model.ts';
import { rectPath, rotation, solid, type GradientStop, type ImageFilter, type ImageItem, type Item, type Matrix, type Paint, type PathData, type Rect } from '../../paint/scene.ts';
import type { PaintEnvironment } from './environment.ts';
import { patternPaint } from './patterns.ts';

// The paint of a fill in a box, or undefined if nothing is painted. `turned` is the shape's rotation, which a fill that
// does not turn with it has to undo.
export function fillPaint(fill: Fill | undefined, box: Rect, environment: PaintEnvironment, turned = 0): Paint | undefined {
  const { colors } = environment;
  switch (fill?.type) {
    case 'solid': return solid(resolveColor(fill.color, colors));
    case 'gradient': return gradientPaint(fill, box, environment, fill.rotateWithShape === false ? turned : 0);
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

function gradientPaint(fill: GradientFill, box: Rect, environment: PaintEnvironment, turned: number): Paint | undefined {
  const own = fill.stops.map(({ at, color }) => ({ at, color: resolveColor(color, environment.colors) })).sort((a, b) => a.at - b.at);
  if (own.length < 2) return own[0] && solid(own[0].color);
  const stops = inLight(own);
  const all = inset(box, fill.tile);
  if (!fill.path) return { type: 'linear', ...linearEnds(all, (fill.angle ?? 0) - turned, fill.scaled), stops };
  const focus = inset(box, fill.focus ?? MIDDLE);
  if (fill.path !== 'circle') return { type: 'box', bounds: all, focus, stops };

  // Circles growing from the middle of the focus to the one around the box.
  const center = [all.x + all.width / 2, all.y + all.height / 2] as const, radius = Math.hypot(all.width, all.height) / 2;
  const dx = focus.x + focus.width / 2 - center[0], dy = focus.y + focus.height / 2 - center[1], away = Math.hypot(dx, dy);
  if (away < radius * 1e-4) return { type: 'radial', center, radius, stops };
  const within = Math.min(1, (radius * 0.999) / away);
  return { type: 'radial', center, radius, focus: [center[0] + dx * within, center[1] + dy * within], stops };
}

const MIDDLE: Insets = { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 };

// Between two colors Office mixes light, and leaves the one and reaches the other gently (measured in PowerPoint's
// pictures of slides). The backends mix numbers evenly, so they get stops in between.
function inLight(stops: readonly GradientStop[]): GradientStop[] {
  return stops.flatMap((stop, i): GradientStop[] => {
    const next = stops[i + 1];
    if (!next || next.at === stop.at) return [stop];
    const change = Math.max(...stop.color.map((channel, k) => Math.abs(next.color[k]! - channel) * (k === 3 ? 255 : 1)));
    const pieces = Math.min(12, Math.max(1, Math.ceil(change / 12)));
    return Array.from({ length: pieces }, (_, k) => {
      const part = k / pieces;
      return { at: stop.at + (next.at - stop.at) * part, color: k ? mixLight(stop.color, next.color, part * part * (3 - 2 * part)) : stop.color };
    });
  });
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
  const image = fill.svg ?? fill.media;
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

const ALIGN: Readonly<Record<string, readonly [number, number]>> = {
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
  const crop = fill.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const width = Math.max(0.75, size.width * (tile.scaleX ?? 1) * (1 - crop.left - crop.right));
  const height = Math.max(0.75, size.height * (tile.scaleY ?? 1) * (1 - crop.top - crop.bottom));
  const cell = { x: 0, y: 0, width, height };
  const image = imageItem(fill, cell, environment, cell);
  if (!image) return undefined;

  // Where tiles are mirrored, two or four make up one that repeats.
  const flipX = tile.flip === 'x' || tile.flip === 'xy', flipY = tile.flip === 'y' || tile.flip === 'xy';
  const mirrored = (transform: Matrix): Item => ({ type: 'group', transform, items: [image] });
  const items: Item[] = [image];
  if (flipX) items.push(mirrored([-1, 0, 0, 1, 2 * width, 0]));
  if (flipY) items.push(mirrored([1, 0, 0, -1, 0, 2 * height]));
  if (flipX && flipY) items.push(mirrored([-1, 0, 0, -1, 2 * width, 2 * height]));
  const [across, down] = ALIGN[tile.align ?? 'tl'] ?? [0, 0];
  const x = box.x + (box.width - width) * across + (tile.x ?? 0), y = box.y + (box.height - height) * down + (tile.y ?? 0);
  return { type: 'pattern', tile: items, width: flipX ? width * 2 : width, height: flipY ? height * 2 : height, transform: [1, 0, 0, 1, x, y] };
}

// One color to stand for a paint where only one can be used.
export function averageColor(paint: Paint): Rgba | undefined {
  if (paint.type === 'solid') return paint.color;
  if (paint.type === 'pattern') return undefined;
  const sum = (stops: readonly GradientStop[], i: number): number => stops.reduce((total, { color }) => total + color[i]!, 0) / stops.length;
  return [sum(paint.stops, 0), sum(paint.stops, 1), sum(paint.stops, 2), sum(paint.stops, 3)];
}
