// Paints as fill and stroke styles.
import { type Rgba, toHex } from '../../color.ts';
import { intersection, itemBounds, pathBounds, transformRect } from '../bounds.ts';
import { boxFraction, colorAt, simplified } from '../gradient.ts';
import { type GradientPaint, IDENTITY, invertMatrix, type Matrix, multiply, type Paint, type PathData, type PathItem, type PatternPaint, type Rect, type Scene, type TextItem, translation } from '../scene.ts';
import { paint as paintItems } from '../canvas.ts';
import { drawCut } from './cut.ts';
import { type Canvas, composite, contextOf, layerOf, looksOf, remembered } from './layer.ts';
import { type Context, matrixOf, type Painter, placed } from './painter.ts';

type Style = string | CanvasGradient | CanvasPattern;

export const cssColor = (color: Rgba): string =>
  (color[3] >= 1 ? `#${toHex(color)}` : `rgba(${color.join(', ')})`);

// The style to set, or nothing for a gradient with a transform of its own, which canvas styles cannot have.
export function styleOf(painter: Painter, paint: Paint): Style | undefined {
  const simple = simplified(paint);
  switch (simple.type) {
    case 'solid': return cssColor(simple.color);
    case 'linear': return withStops(painter.context.createLinearGradient(...simple.from, ...simple.to), simple);
    case 'radial': return simple.transform ? undefined : radial(painter.context, simple);
    case 'box': return boxPattern(painter, simple);
    case 'pattern': return tilePattern(painter, simple);
  }
}

const radial = (context: Context, paint: GradientPaint & { type: 'radial' }): CanvasGradient =>
  withStops(context.createRadialGradient(...paint.focus ?? paint.center, 0, ...paint.center, paint.radius), paint);

function withStops(gradient: CanvasGradient, { stops }: GradientPaint): CanvasGradient {
  for (const { at, color } of stops) gradient.addColorStop(at, cssColor(color));
  return gradient;
}

// Fills the context's present path, which is `path` if that is given.
export function fillWith(painter: Painter, paint: Paint, rule: CanvasFillRule = 'nonzero', path?: PathData): void {
  const { context } = painter;
  if (path && paint.type === 'pattern' && isPicture(paint.tile) && fillWithOne(painter, path, paint, rule)) return;
  const style = styleOf(painter, paint);
  if (style) {
    context.fillStyle = style;
    context.fill(rule);
    return;
  }
  const simple = simplified(paint);
  if (simple.type === 'radial') {              // the path stays where it is when the transform changes under it
    context.save();
    context.transform(...simple.transform ?? IDENTITY);
    context.fillStyle = radial(context, simple);
    context.fill(rule);
    context.restore();
  }
}

// For what cannot be filled directly: draws that part of the item on a layer, in any color, and then lets the paint take
// its place.
export function withMask(painter: Painter, item: TextItem | PathItem, part: 'fill' | 'stroke', draw: (painter: Painter) => void): void {
  const paint = part === 'fill' ? item.fill : item.stroke?.paint;
  if (!paint) return;
  const layer = layerOf(painter, { of: item, as: part, shown: [item], area: itemBounds(item) }, (inner) => {
    const { context, visible } = inner;
    draw(inner);
    context.globalCompositeOperation = 'source-in';
    context.beginPath();
    context.rect(visible.x, visible.y, visible.width, visible.height);
    fillWith(inner, paint);
  });
  if (layer) composite(painter.context, layer);
}

// ---- patterns ----

const isPicture = ([item, ...others]: Scene): boolean => !!item && !others.length
  && (item.type === 'image' || (item.type === 'group' && !item.effects?.length && !item.blend && isPicture(item.items)));

// Where a single tile covers all there is to fill, as with most pictures, it needs no canvas of its own.
function fillWithOne(painter: Painter, path: PathData, { tile, width, height, transform = IDENTITY }: PatternPaint, rule: CanvasFillRule): boolean {
  const { context } = painter, bounds = pathBounds(path), area = transformRect(invertMatrix(transform), bounds), nearly = 1e-3 * Math.min(width, height);
  const x = Math.floor((area.x + nearly) / width) * width, y = Math.floor((area.y + nearly) / height) * height;
  if (!(area.x + area.width <= x + width + nearly && area.y + area.height <= y + height + nearly)) return false;
  context.save();
  drawCut(painter, path, rule, intersection(painter.visible, bounds), (inner) => { paintItems(placed(inner, multiply(transform, translation(x, y))), tile); });
  context.restore();
  return true;
}

function repeating(context: Context, canvas: Canvas, [a, b, c, d, e, f]: Matrix): CanvasPattern {
  const pattern = context.createPattern(canvas, 'repeat')!;
  pattern.setTransform({ a, b, c, d, e, f });
  return pattern;
}

const MOST_PIXELS = 4096;
const ROOM = 4;                            // pixels: a tile that has fewer would be all lines if they were as wide as one

function tilePattern(painter: Painter, paint: PatternPaint): CanvasPattern | string {
  const { tile, width, height, transform = IDENTITY } = paint;
  const [a, b, c, d] = multiply(matrixOf(painter.context), transform);
  const pixels = (length: number, scale: number) => Math.min(MOST_PIXELS, Math.max(1, Math.round(length * scale)));
  const across = pixels(width, Math.hypot(a, b)), down = pixels(height, Math.hypot(c, d));
  if (!(width > 0 && height > 0)) return 'transparent';
  const canvas = remembered(paint, [across, down, looksOf(painter, tile)].join(' '), (weigh) => {
    const canvas = painter.createCanvas(across, down), context = contextOf(canvas);
    weigh(across * down);
    context.scale(across / width, down / height);
    paintItems({ ...painter, crisp: painter.crisp && Math.min(across, down) >= ROOM, context, visible: { x: 0, y: 0, width, height } }, tile);
    return canvas;
  });
  return repeating(painter.context, canvas, multiply(transform, [width / across, 0, 0, height / down, 0, 0]));
}

// Drawn small and stretched to its bounds, which shows only where its corners are sharp. Repeating it keeps the edges
// from fading, for they are all of one color.
const BOX_PIXELS = 256, COLORS = 1024;

function boxPattern({ context, createCanvas }: Painter, simple: GradientPaint & { type: 'box' }): CanvasPattern {
  const { bounds: { x, y, width, height }, focus, stops } = simple, across = width / BOX_PIXELS, down = height / BOX_PIXELS;
  // A tile is always the same size. Its colors and the focus relative
  // to the box determine its pixels, irrespective of page position.
  const key = ['box', (focus.x - x) / width, (focus.y - y) / height, focus.width / width, focus.height / height].join(' ');
  const canvas = remembered(stops, key, (weigh) => {
    const canvas = createCanvas(BOX_PIXELS, BOX_PIXELS);
    weigh(BOX_PIXELS * BOX_PIXELS);
    drawBoxes(contextOf(canvas), simple, across, down);
    return canvas;
  });
  return repeating(context, canvas, [across, 0, 0, down, x, y]);
}

function drawBoxes(context: Context, { bounds, focus, stops }: GradientPaint & { type: 'box' }, across: number, down: number): void {
  const image = context.createImageData(BOX_PIXELS, BOX_PIXELS);
  const colors = new Uint8ClampedArray(Array.from({ length: COLORS + 1 }, (_, i) => colorAt(stops, i / COLORS)).flatMap(([red, green, blue, alpha]) => [red, green, blue, alpha * 255]));
  const from = new Uint32Array(colors.buffer), to = new Uint32Array(image.data.buffer);
  // The distance from a rectangular focus is the larger of two independent
  // distances. Each row and column needs its divisions only once.
  const horizontal = new Float64Array(BOX_PIXELS);
  for (let i = 0; i < BOX_PIXELS; i++) horizontal[i] = Math.round(boxFraction(bounds.x, bounds.width, focus.x, focus.width, bounds.x + (i + 0.5) * across) * COLORS);
  for (let row = 0, at = 0; row < BOX_PIXELS; row++) {
    const vertical = Math.round(boxFraction(bounds.y, bounds.height, focus.y, focus.height, bounds.y + (row + 0.5) * down) * COLORS);
    for (let column = 0; column < BOX_PIXELS; column++) to[at++] = from[Math.max(horizontal[column]!, vertical)]!;
  }
  context.putImageData(image, 0, 0);
}
