// What all of the canvas backend works with.
import type { FontNames } from '../../fonts/css.ts';
import { transformRect } from '../bounds.ts';
import type { Images } from '../images.ts';
import { invertMatrix, lineOf, type Matrix, type PathData, type Rect, type Stroke } from '../scene.ts';
import type { NewCanvas } from './layer.ts';

export type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface PaintOptions {
  readonly images?: Images;                // from `loadImages`. A picture that is not there is not drawn
  readonly fonts?: FontNames;               // new ones after the page has loaded another font, or what is remembered stays as it was
  readonly visible?: Rect;                 // in the scene's coordinates, if less than the canvas needs painting
  readonly crisp?: boolean;                // for the screen: no line is thinner than a pixel, and borders are on whole ones. Without it thin lines are too pale to see
  readonly createCanvas?: NewCanvas;       // where there is no OffscreenCanvas
  readonly moving?: boolean;               // for the frames of an animation: fast, and a little less sharp where something is scaled
}

// What drawing needs at hand, passed down unchanged except for the part of the canvas that is visible.
export interface Painter extends PaintOptions {
  readonly context: Context;
  readonly visible: Rect;                  // in the coordinates that are now in force
  readonly createCanvas: NewCanvas;
  readonly base?: Matrix;                  // moving: of the scene itself, whatever moves in it
}

// Goes on in the coordinates that a transform leads to, until the context is restored.
export function placed(painter: Painter, transform: Matrix): Painter {
  painter.context.transform(...transform);
  return { ...painter, visible: transformRect(invertMatrix(transform), painter.visible) };
}

export function matrixOf(context: Context): Matrix {
  const { a, b, c, d, e, f } = context.getTransform();
  return [a, b, c, d, e, f];
}

// How many device pixels there are to a unit, more or less, if the transform is not uniform.
export const scaleOf = ([a, b, c, d]: Matrix): number => Math.sqrt(Math.abs(a * d - b * c));

export function trace(context: Context, path: PathData): void {
  context.beginPath();
  for (const command of path) {
    switch (command[0]) {
      case 'M': context.moveTo(command[1], command[2]); break;
      case 'L': context.lineTo(command[1], command[2]); break;
      case 'C': context.bezierCurveTo(command[1], command[2], command[3], command[4], command[5], command[6]); break;
      case 'Q': context.quadraticCurveTo(command[1], command[2], command[3], command[4]); break;
      case 'Z': context.closePath(); break;
    }
  }
}

// What draws a line, in pixels: how wide it is along `angle`, and across that.
export interface Pen {
  readonly along: number;
  readonly across: number;
  readonly angle: number;
}

// One that is nowhere thinner than a pixel, for lines that would be. Where a transform is not uniform they are so in one
// direction only.
export function penFor([a, b, c, d]: Matrix, width: number): Pen | undefined {
  const same = Math.hypot(a + d, b - c) / 2, turned = Math.hypot(a - d, b + c) / 2; // the parts of the transform that only turn, and turn over
  const along = (same + turned) * width, across = Math.abs(same - turned) * width;
  if (across >= 1) return undefined;
  return { along: Math.max(1, along), across: Math.max(1, across), angle: (Math.atan2(b - c, a + d) + Math.atan2(b + c, a - d)) / 2 };
}

// Strokes the context's present path, which stays where it is while the pen is another. Its dashes are longer by as much as
// the line is wider. The colors of a gradient would go with the pen, so there it is only as wide as that on average.
export function strokeWith(context: Context, stroke: Stroke, pen: Pen | undefined): void {
  setStroke(context, stroke);
  if (!pen) return context.stroke();
  const { along, across, angle } = pen, isPlain = typeof context.strokeStyle === 'string', width = isPlain ? 1 : Math.sqrt(along * across) / (scaleOf(matrixOf(context)) || 1);
  const grown = width / context.lineWidth, dash = context.getLineDash().map((length) => length * grown), offset = context.lineDashOffset * grown;
  context.save();
  if (isPlain) context.setTransform(Math.cos(angle) * along, Math.sin(angle) * along, -Math.sin(angle) * across, Math.cos(angle) * across, 0, 0);
  context.lineWidth = width;
  context.setLineDash(dash);
  context.lineDashOffset = offset;
  context.stroke();
  context.restore();
}

export function setStroke(context: Context, stroke: Stroke): void {
  const { width, cap, join, miterLimit, dash, dashOffset } = lineOf(stroke);
  context.lineWidth = width || 1 / (scaleOf(matrixOf(context)) || 1);
  context.lineCap = cap;
  context.lineJoin = join;
  context.miterLimit = miterLimit;
  context.setLineDash([...dash]);
  context.lineDashOffset = dashOffset;
}
