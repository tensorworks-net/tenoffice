// A canvas to draw a part of a scene on by itself, before it goes onto the real one as a whole.
import { inflate, intersection, transformRect } from '../bounds.ts';
import type { Rect } from '../scene.ts';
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

export function contextOf(canvas: Canvas): Context {
  const context = (canvas as HTMLCanvasElement).getContext('2d');
  if (!context) throw new Error('This canvas has no 2d context');
  return context;
}

// For drawing `area` of the painter's present coordinates, which stay in force on the layer. `margin` is added around
// it, in device pixels.
export function createLayer({ context, createCanvas }: Painter, area: Rect, margin = 0): Layer | undefined {
  const matrix = matrixOf(context);
  const { x, y, width, height } = inflate(transformRect(matrix, area), margin + 1);
  return newLayer(createCanvas, { x, y, width, height }, (layer) => layer.transform(...matrix));
}

export function newLayer(createCanvas: NewCanvas, area: Rect, prepare?: (context: Context) => void): Layer | undefined {
  const x = Math.floor(area.x), y = Math.floor(area.y);
  const width = Math.ceil(area.x + area.width) - x, height = Math.ceil(area.y + area.height) - y;
  if (!(width > 0 && height > 0 && Number.isFinite(width * height))) return undefined;
  const scale = Math.min(1, Math.sqrt(MOST_PIXELS / (width * height)));
  const canvas = createCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const context = contextOf(canvas);
  context.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);
  prepare?.(context);
  return { canvas, context, x, y, scale };
}

export function composite(context: Context, { canvas, x, y, scale }: Layer): void {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  context.restore();
}
