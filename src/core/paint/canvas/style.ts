// Paints as fill and stroke styles.
import type { Rgba } from '../../color.ts';
import { intersection } from '../bounds.ts';
import { boxFraction, colorAt, simplified } from '../gradient.ts';
import type { Images } from '../images.ts';
import { type GradientPaint, IDENTITY, type Matrix, multiply, type Paint, type PatternPaint, type Rect } from '../scene.ts';
import { paint as paintItems } from '../canvas.ts';
import { composite, contextOf, createLayer } from './layer.ts';
import { type Context, matrixOf, type Painter } from './painter.ts';

type Style = string | CanvasGradient | CanvasPattern;

const hex = (value: number): string => Math.round(value).toString(16).padStart(2, '0');

export const cssColor = ([red, green, blue, alpha]: Rgba): string =>
  (alpha >= 1 ? `#${hex(red)}${hex(green)}${hex(blue)}` : `rgba(${red}, ${green}, ${blue}, ${alpha})`);

// The style to set, or nothing for a gradient with a transform of its own, which canvas styles cannot have.
export function styleOf(painter: Painter, paint: Paint): Style | undefined {
  const simple = simplified(paint);
  switch (simple.type) {
    case 'solid': return cssColor(simple.color);
    case 'linear': return withStops(painter.context.createLinearGradient(...simple.from, ...simple.to), simple);
    case 'radial': return simple.transform ? undefined : radial(painter.context, simple);
    case 'box': return remembered(painter, paint, 0, () => boxPattern(painter, simple));
    case 'pattern': return tilePattern(painter, simple);
  }
}

const radial = (context: Context, paint: GradientPaint & { type: 'radial' }): CanvasGradient =>
  withStops(context.createRadialGradient(...paint.focus ?? paint.center, 0, ...paint.center, paint.radius), paint);

function withStops(gradient: CanvasGradient, { stops }: GradientPaint): CanvasGradient {
  for (const { at, color } of stops) gradient.addColorStop(at, cssColor(color));
  return gradient;
}

// Fills the context's present path.
export function fillWith(painter: Painter, paint: Paint, rule: CanvasFillRule = 'nonzero'): void {
  const { context } = painter;
  const style = styleOf(painter, paint);
  if (style) {
    context.fillStyle = style;
    context.fill(rule);
  } else if (paint.type === 'radial') {        // the path stays where it is when the transform changes under it
    context.save();
    context.transform(...paint.transform ?? IDENTITY);
    context.fillStyle = radial(context, paint);
    context.fill(rule);
    context.restore();
  }
}

// For what cannot be filled directly: draws it on a layer, in any color, and then lets the paint take its place.
export function withMask(painter: Painter, bounds: Rect, paint: Paint, draw: (painter: Painter) => void): void {
  const area = intersection(bounds, painter.visible);
  const layer = createLayer(painter, area);
  if (!layer) return;
  const inner = { ...painter, context: layer.context, visible: area };
  draw(inner);
  layer.context.globalCompositeOperation = 'source-in';
  layer.context.beginPath();
  layer.context.rect(area.x, area.y, area.width, area.height);
  fillWith(inner, paint);
  composite(painter.context, layer);
}

// ---- patterns ----

// By the paint they were made for, at the size and with the pictures they were last needed.
const patterns = new WeakMap<Paint, { readonly size: number; readonly images: Images | undefined; readonly pattern: CanvasPattern }>();

function remembered({ images }: Painter, paint: Paint, size: number, make: () => CanvasPattern): CanvasPattern {
  let found = patterns.get(paint);
  if (found?.size !== size || found.images !== images) patterns.set(paint, found = { size, images, pattern: make() });
  return found.pattern;
}

function repeating(context: Context, canvas: HTMLCanvasElement | OffscreenCanvas, [a, b, c, d, e, f]: Matrix): CanvasPattern {
  const pattern = context.createPattern(canvas, 'repeat')!;
  pattern.setTransform({ a, b, c, d, e, f });
  return pattern;
}

const MOST_PIXELS = 4096;

function tilePattern(painter: Painter, paint: PatternPaint): CanvasPattern | string {
  const { tile, width, height, transform = IDENTITY } = paint;
  const [a, b, c, d] = multiply(matrixOf(painter.context), transform);
  const pixels = (length: number, scale: number) => Math.min(MOST_PIXELS, Math.max(1, Math.round(length * scale)));
  const across = pixels(width, Math.hypot(a, b)), down = pixels(height, Math.hypot(c, d));
  if (!(width > 0 && height > 0)) return 'transparent';
  return remembered(painter, paint, across * MOST_PIXELS * 2 + down, () => {
    const canvas = painter.createCanvas(across, down), context = contextOf(canvas);
    context.scale(across / width, down / height);
    paintItems({ ...painter, context, visible: { x: 0, y: 0, width, height } }, tile);
    return repeating(context, canvas, multiply(transform, [width / across, 0, 0, height / down, 0, 0]));
  });
}

// Drawn small and stretched to its bounds, which shows only where its corners are sharp. Repeating it keeps the edges
// from fading, for they are all of one color.
const BOX_PIXELS = 256, COLORS = 1024;

function boxPattern({ createCanvas }: Painter, { bounds, focus, stops }: GradientPaint & { type: 'box' }): CanvasPattern {
  const canvas = createCanvas(BOX_PIXELS, BOX_PIXELS), context = contextOf(canvas);
  const image = context.createImageData(BOX_PIXELS, BOX_PIXELS);
  const across = bounds.width / BOX_PIXELS, down = bounds.height / BOX_PIXELS;
  const colors = new Uint8ClampedArray(Array.from({ length: COLORS + 1 }, (_, i) => colorAt(stops, i / COLORS)).flatMap(([red, green, blue, alpha]) => [red, green, blue, alpha * 255]));
  const from = new Uint32Array(colors.buffer), to = new Uint32Array(image.data.buffer);
  for (let row = 0, at = 0; row < BOX_PIXELS; row++) {
    const y = bounds.y + (row + 0.5) * down;
    for (let column = 0; column < BOX_PIXELS; column++) to[at++] = from[Math.round(boxFraction(bounds, focus, bounds.x + (column + 0.5) * across, y) * COLORS)]!;
  }
  context.putImageData(image, 0, 0);
  return repeating(context, canvas, [across, 0, 0, down, bounds.x, bounds.y]);
}
