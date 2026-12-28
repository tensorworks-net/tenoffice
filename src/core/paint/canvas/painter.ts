// What all of the canvas backend works with.
import type { FontNames } from '../../fonts/css.ts';
import { transformRect } from '../bounds.ts';
import type { Images } from '../images.ts';
import { invertMatrix, lineOf, type Matrix, type PathData, type Rect, type Stroke } from '../scene.ts';
import type { Lasting } from './lasting.ts';
import type { NewCanvas } from './layer.ts';

export type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface PaintOptions {
  readonly images?: Images;                // from `loadImages`. A picture that is not there is not drawn
  readonly fonts?: FontNames;               // new ones after the page has loaded another font, or what is remembered stays as it was
  readonly visible?: Rect;                 // in the scene's coordinates, if less than the canvas needs painting
  readonly crisp?: boolean;                // for the screen: no line is thinner than a pixel, and borders are on whole ones. Not for thumbnails, which would get too dark
  readonly createCanvas?: NewCanvas;       // where there is no OffscreenCanvas
  readonly moving?: boolean;               // for the frames of an animation: fast, and a little less sharp where something is scaled
}

// What drawing needs at hand, passed down unchanged except for the part of the canvas that is visible.
export interface Painter extends PaintOptions {
  readonly context: Context;
  readonly visible: Rect;                  // in the coordinates that are now in force
  readonly createCanvas: NewCanvas;
  readonly base: Matrix;                   // of the scene itself, whatever moves in it
  readonly page: HTMLCanvasElement | OffscreenCanvas; // that the scene is painted on, where `context` may be that of a layer
  readonly isKept?: boolean;               // all that is drawn: then its parts need not be
  readonly lasting?: Lasting;              // what this painting has to do with those before and after it
  readonly isUncut?: boolean;              // `visible` is where a clip ends that has not been set: whoever draws keeps to it
}

type TextSettings = Pick<CanvasRenderingContext2D, 'textAlign' | 'textBaseline' | 'direction' | 'letterSpacing' | 'wordSpacing' | 'fontKerning' | 'fontVariantCaps' | 'textRendering'>;
export const canSpace = (context: Context): boolean => 'letterSpacing' in context;
// To ask takes a tenth of the time of setting the same once more, as nearly every one of ten thousand texts would.
export function set<K extends keyof TextSettings>(context: TextSettings, name: K, value: TextSettings[K]): void {
  if (context[name] !== value) context[name] = value;
}

// What nearly all texts have, for a context that is new, or before anything is saved on it: then it is there again whenever that is restored.
export function prepareForTexts(context: Context): void {
  set(context, 'textAlign', 'left');
  set(context, 'direction', 'ltr');
  if (!canSpace(context)) return;
  set(context, 'fontKerning', 'normal');
  set(context, 'textRendering', 'geometricPrecision');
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

// To fill a path or to clip by it no part of it needs to be closed, and Chromium looks at the whole path again for each that is: ten
// thousand in one, as the parts of a map, take a second.
export function trace(context: Context, path: PathData, isForLines = false): void {
  context.beginPath();
  for (const [i, command] of path.entries()) {
    switch (command[0]) {
      case 'M': context.moveTo(command[1], command[2]); break;
      case 'L': context.lineTo(command[1], command[2]); break;
      case 'C': context.bezierCurveTo(command[1], command[2], command[3], command[4], command[5], command[6]); break;
      case 'Q': context.quadraticCurveTo(command[1], command[2], command[3], command[4]); break;
      case 'Z': if (isForLines || (path[i + 1]?.[0] ?? 'M') !== 'M') context.closePath(); break;
    }
  }
}

// So the lines around them are drawn some at a time, where nobody sees it.
const LONG = 500;                          // commands
export function* inParts(path: PathData): Generator<PathData> {
  let from = 0;
  for (let i = LONG; i < path.length; i++) {
    if (path[i]![0] !== 'M' || i - from < LONG) continue;
    yield path.slice(from, i);
    from = i;
  }
  yield from ? path.slice(from) : path;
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

// Strokes the context's present path. Where a line is wider so as to be a pixel, its dashes are longer by as much. One whose
// width is only rounded keeps them, or they would be elsewhere at its end.
export function strokeWith(context: Context, stroke: Stroke, pen: Pen | undefined): void {
  if (!pen) {
    setStroke(context, stroke);
    return context.stroke();
  }
  const { along, across, angle } = pen, matrix = matrixOf(context), scale = scaleOf(matrix) || 1, { width, dash, dashOffset } = lineOf(stroke);
  // Where both directions have the same scale it is only another width. The colors of a gradient would go with a transform,
  // so a line that has them is as wide as the pen on average.
  const isWidth = isEven(matrix) || typeof context.strokeStyle !== 'string';
  const own = isWidth ? Math.sqrt(along * across) / scale : 1, given = width || 1 / scale, grown = isWidth ? Math.max(1, 1 / (given * scale)) : own / given;
  setStroke(context, { ...stroke, width: own, dash: dash.map((length) => length * grown), dashOffset: dashOffset * grown });
  if (isWidth) return context.stroke();
  context.save();
  context.setTransform(Math.cos(angle) * along, Math.sin(angle) * along, -Math.sin(angle) * across, Math.cos(angle) * across, 0, 0); // the path stays where it is
  context.stroke();
  context.restore();
}

const isEven = ([a, b, c, d]: Matrix): boolean => Math.min(Math.hypot(a - d, b + c), Math.hypot(a + d, b - c)) < 1e-6 * Math.hypot(a, b);

export function setStroke(context: Context, stroke: Stroke): void {
  const { width, cap, join, miterLimit, dash, dashOffset } = lineOf(stroke);
  context.lineWidth = width || 1 / (scaleOf(matrixOf(context)) || 1);
  context.lineCap = cap;
  context.lineJoin = join;
  context.miterLimit = miterLimit;
  context.setLineDash([...dash]);
  context.lineDashOffset = dashOffset;
}
