// A canvas to draw a part of a scene on by itself, before it goes onto the real one as a whole.
import { inflate, intersection, transformRect } from '../bounds.ts';
import { memory, numberOf } from '../memory.ts';
import { imagesIn, type Rect, type Scene } from '../scene.ts';
import { type Context, matrixOf, type Painter, prepareForTexts } from './painter.ts';

export type Canvas = HTMLCanvasElement | OffscreenCanvas;
export type NewCanvas = (width: number, height: number) => Canvas;
// The one that browsers and their workers have by themselves. Node has none.
export const offscreen = (): NewCanvas | undefined => (typeof OffscreenCanvas === 'undefined' ? undefined : (width, height) => new OffscreenCanvas(width, height));

export interface Layer {
  readonly canvas: Canvas;
  readonly context: Context;
  readonly x: number;          // of its left top, in the pixels of the canvas it is for
  readonly y: number;
  readonly scale: number;      // its pixels to one of the other's: less than 1 when it would be too large
  readonly isWhole?: boolean;  // nothing is missing that is out of sight
}

// The largest canvas there is on an iPhone; one that is larger stays empty without a word. Safari has a limit for its sides.
const MOST_PIXELS = 1 << 24, LONGEST = 1 << 14;

// How much smaller a canvas has to be than what it shows, at most 1; and how large it is then.
export const scaleWithin = ({ width, height }: { readonly width: number; readonly height: number }, mostPixels = MOST_PIXELS): number =>
  Math.min(1, Math.sqrt(mostPixels / (width * height)), LONGEST / width, LONGEST / height);
export const scaled = (length: number, scale: number): number => Math.max(1, Math.floor(length * scale));

// All canvases that are kept for the next time: layers, tiles, recolored pictures. 128 MB of them, and for an animation as much as it
// may need on a canvas of this size, up to 256 MB: with less, what was made ready for it would be gone again before its turn.
let most = 1 << 25;
export const remembered = memory<Canvas>(() => most);
export function makeRoomFor({ width, height }: Canvas): void {
  most = Math.max(most, Math.min(20 * width * height, 1 << 26));
}

// What a canvas depends on besides the size and the place of what is on it.
export const looksOf = ({ images, fonts, crisp }: Painter, shown: Scene): string =>
  [crisp ? 'crisp' : '', numberOf(fonts), ...Array.from(imagesIn(shown), (id) => numberOf(images?.get(id)))].join(' ');

export function contextOf(canvas: Canvas): Context {
  const context = (canvas as HTMLCanvasElement).getContext('2d');
  if (!context) throw new Error('This canvas has no 2d context');
  return context;
}

// For drawing `area` of the painter's present coordinates, which stay in force on the layer. `margin` is added around
// it, in device pixels.
export function createLayer({ context, createCanvas }: Painter, area: Rect, margin = 0): Layer | undefined {
  const matrix = matrixOf(context);
  return newLayer(createCanvas, inflate(transformRect(matrix, area), margin + 1), (layer) => layer.transform(...matrix));
}

export function newLayer(createCanvas: NewCanvas, area: Rect, prepare?: (context: Context) => void, most = 1): Layer | undefined {
  const pixels = pixelsAround(area);
  if (!pixels) return undefined;
  const { x, y, width, height } = pixels, scale = Math.min(most, scaleWithin(pixels));
  const canvas = createCanvas(scaled(width, scale), scaled(height, scale));
  const context = contextOf(canvas);
  context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  prepareForTexts(context);
  prepare?.(context);
  return { canvas, context, x, y, scale };
}

// The smallest rectangle of whole pixels, if there is one. The last digits of a number do not make it a pixel larger: a layer of
// the whole canvas would be kept twice, for when it is painted there and for when it is on a layer itself.
const NOISE = 1e-3;                        // canvases have their transforms in single precision
function pixelsAround(area: Rect): Rect | undefined {
  const x = Math.floor(area.x + NOISE), y = Math.floor(area.y + NOISE);
  const width = Math.ceil(area.x + area.width - NOISE) - x, height = Math.ceil(area.y + area.height - NOISE) - y;
  return width > 0 && height > 0 && Number.isFinite(width * height) ? { x, y, width, height } : undefined;
}

interface Subject {
  readonly of: object;         // stays the same object for as long as it looks the same
  readonly as?: string;        // where there is more than one layer of it
  readonly shown: Scene;       // whose pictures are on it
  readonly area: Rect;         // what it covers, in the painter's coordinates
  readonly isCostly?: boolean; // to paint
  readonly room?: number;      // times the canvas: so large all of it is kept, seen or not. Default: 1
}

const met = new WeakSet<object>();

// A layer that `draw` draws on, or the one it drew on the last time, if everything about it is still the same but for a
// move by whole pixels. It has all of the subject, seen or not, unless that is larger than the canvas. Of what moves many things
// are new in every frame, as masks are, and keeping them would cost the place of what comes again.
export function layerOf(painter: Painter, { of, as = '', shown, area, isCostly, room = 1 }: Subject, draw: (painter: Painter) => void): Layer | undefined {
  const { context, createCanvas } = painter, { width, height } = context.canvas, matrix = matrixOf(context);
  const around = (part: Rect): Rect | undefined => pixelsAround(inflate(transformRect(matrix, part), 1));
  const all = around(area), visible = all && all.width * all.height <= room * width * height ? area : intersection(area, painter.visible);
  const pixels = visible === area ? all : around(visible);
  if (!pixels) return undefined;
  const { x, y } = pixels, [a, b, c, d, e, f] = matrix;
  const key = [as, a, b, c, d, (e - x).toFixed(3), (f - y).toFixed(3), pixels.width, pixels.height, looksOf(painter, shown)].join(' ');
  const isPassing = painter.isKept || (painter.moving && !isCostly && !met.has(of));
  const canvas = remembered(of, key, (weigh) => {
    const { canvas, context } = newLayer(createCanvas, pixels, (layer) => layer.transform(...matrix))!;
    weigh(canvas.width * canvas.height);
    draw({ ...painter, context, visible });
    return canvas;
  }, isPassing);
  met.add(of);
  return { canvas, context: contextOf(canvas), x, y, scale: scaleWithin(pixels), isWhole: visible === area };
}

// ---- for one frame ----

// What is only for this frame of an animation is drawn where the same was in the frame before. New canvases for each would take
// longer than what is drawn on them, and now and then a pause to clear them away.
const benches = new WeakMap<Canvas, { readonly canvases: Canvas[]; used: number }>();
export function beginFrame(page: Canvas): void {
  const bench = benches.get(page);
  if (bench) bench.used = 0;
  else benches.set(page, { canvases: [], used: 0 });
}

// Draws what is seen of `area` by itself, and puts it down as a whole.
export function drawApart(painter: Painter, area: Rect, draw: (painter: Painter) => void): void {
  const { context, page, createCanvas } = painter, matrix = matrixOf(context), visible = intersection(area, painter.visible);
  const pixels = pixelsAround(inflate(transformRect(matrix, visible), 1)), bench = benches.get(page);
  if (!pixels || !bench) return;
  const { x, y, width, height } = pixels, at = bench.used++;
  let canvas = bench.canvases[at];
  if (!canvas || canvas.width < width || canvas.height < height) canvas = bench.canvases[at] = createCanvas(Math.max(canvas?.width ?? 0, Math.ceil(width * 1.2)), Math.max(canvas?.height ?? 0, Math.ceil(height * 1.2)));
  const inner = contextOf(canvas);
  inner.save();
  inner.setTransform(1, 0, 0, 1, 0, 0);
  inner.clearRect(0, 0, width, height);
  inner.beginPath();
  inner.rect(0, 0, width, height);
  inner.clip();                            // or the next one would find what is drawn beside it
  inner.translate(-x, -y);
  inner.transform(...matrix);
  prepareForTexts(inner);
  draw({ ...painter, context: inner, visible });
  inner.restore();
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(canvas, 0, 0, width, height, x, y, width, height);
  context.restore();
}

export function composite(context: Context, { canvas, x, y, scale }: Layer): void {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  context.restore();
}
