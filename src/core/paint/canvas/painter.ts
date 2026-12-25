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
  readonly crisp?: boolean;                // for the screen: borders and other straight lines on whole pixels, and at least one wide. Without it very thin ones are too pale to see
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

export function setStroke(context: Context, stroke: Stroke): void {
  const { width, cap, join, miterLimit, dash, dashOffset } = lineOf(stroke);
  context.lineWidth = width || 1 / (scaleOf(matrixOf(context)) || 1);
  context.lineCap = cap;
  context.lineJoin = join;
  context.miterLimit = miterLimit;
  context.setLineDash([...dash]);
  context.lineDashOffset = dashOffset;
}
