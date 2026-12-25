// A canvas to draw a part of a scene on by itself, before it goes onto the real one as a whole.
import { inflate, intersection, transformRect } from '../bounds.ts';
import { imagesIn } from '../images.ts';
import { memory, numberOf } from '../memory.ts';
import type { Rect, Scene } from '../scene.ts';
import { type Context, matrixOf, type Painter } from './painter.ts';

export type Canvas = HTMLCanvasElement | OffscreenCanvas;
export type NewCanvas = (width: number, height: number) => Canvas;

export interface Layer {
  readonly canvas: Canvas;
  readonly context: Context;
  readonly x: number;          // of its left top, in the pixels of the canvas it is for
  readonly y: number;
  readonly scale: number;      // its pixels to one of the other's: less than 1 when it would be too large
}

const MOST_PIXELS = 1 << 24;

// All canvases that are kept for the next time: layers, tiles, recolored pictures. 128 MB of them.
export const remembered = memory<Canvas>(1 << 25);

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

export function newLayer(createCanvas: NewCanvas, area: Rect, prepare?: (context: Context) => void): Layer | undefined {
  const pixels = pixelsAround(area);
  if (!pixels) return undefined;
  const { x, y, width, height } = pixels, scale = scaleFor(pixels);
  const canvas = createCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const context = contextOf(canvas);
  context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  prepare?.(context);
  return { canvas, context, x, y, scale };
}

const scaleFor = ({ width, height }: Rect): number => Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)));

// The smallest rectangle of whole pixels, if there is one.
function pixelsAround(area: Rect): Rect | undefined {
  const x = Math.floor(area.x), y = Math.floor(area.y);
  const width = Math.ceil(area.x + area.width) - x, height = Math.ceil(area.y + area.height) - y;
  return width > 0 && height > 0 && Number.isFinite(width * height) ? { x, y, width, height } : undefined;
}

interface Subject {
  readonly of: object;         // stays the same object for as long as it looks the same
  readonly as?: string;        // where there is more than one layer of it
  readonly shown: Scene;       // whose pictures are on it
  readonly area: Rect;         // what it covers, in the painter's coordinates
}

// A layer that `draw` draws on, or the one it drew on the last time, if everything about it is still the same but for a
// move by whole pixels. It has all of the subject, seen or not, unless that is larger than the canvas.
export function layerOf(painter: Painter, { of, as = '', shown, area }: Subject, draw: (painter: Painter) => void): Layer | undefined {
  const { context, createCanvas } = painter, { width, height } = context.canvas, matrix = matrixOf(context);
  const around = (part: Rect): Rect | undefined => pixelsAround(inflate(transformRect(matrix, part), 1));
  const all = around(area), visible = all && all.width * all.height <= width * height ? area : intersection(area, painter.visible);
  const pixels = visible === area ? all : around(visible);
  if (!pixels) return undefined;
  const { x, y } = pixels, [a, b, c, d, e, f] = matrix;
  const key = [as, a, b, c, d, (e - x).toFixed(3), (f - y).toFixed(3), pixels.width, pixels.height, looksOf(painter, shown)].join(' ');
  const canvas = remembered(of, key, (weigh) => {
    const { canvas, context } = newLayer(createCanvas, pixels, (layer) => layer.transform(...matrix))!;
    weigh(canvas.width * canvas.height);
    draw({ ...painter, context, visible });
    return canvas;
  });
  return { canvas, context: contextOf(canvas), x, y, scale: scaleFor(pixels) };
}

export function composite(context: Context, { canvas, x, y, scale }: Layer): void {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  context.restore();
}
