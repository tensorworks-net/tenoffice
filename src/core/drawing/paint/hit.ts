// Which drawing is at a point, and what a selected one can be taken by.
import type { Drawing, Frame } from '../model.ts';
import { transformRect } from '../../paint/bounds.ts';
import { invertMatrix, transformPoint, type Rect } from '../../paint/scene.ts';
import { textLength } from '../../text/text.ts';
import { distanceTo, flatten, isInside, type Point } from '../geometry/path.ts';
import { resolveGeometry, resolveHandles, type ResolvedHandle } from '../geometry/shape.ts';
import { frameInParent, frameMatrix } from '../geometry/transform.ts';
import { viewOf } from './depth/camera.ts';
import { depthOf } from './depth/scene.ts';
import type { DrawingEnvironment } from './environment.ts';
import { DEFAULT_LINE_WIDTH } from './line.ts';
import { resolveLook } from './look.ts';
import { textBox } from './text.ts';

export interface Hit {
  readonly drawing: Drawing;
  readonly frame: Frame;                   // where it is on the page, whatever groups it is in
  readonly on: 'line' | 'fill' | 'text';
}

// The groups from the outermost to the drawing itself, which comes last. What is painted last is found first. A shape
// that is not filled is only hit on its line and, if it has any, on its text. `tolerance` is how far off a line one may be.
export function hitTest(drawings: readonly Drawing[], x: number, y: number, environment: DrawingEnvironment, tolerance = 3): readonly Hit[] {
  for (const drawing of drawings.toReversed()) {
    const hit = drawing.frame && hitDrawing(drawing, drawing.frame, x, y, environment, tolerance);
    if (hit?.length) return hit;
  }
  return [];
}

function hitDrawing(drawing: Drawing, frame: Frame, x: number, y: number, environment: DrawingEnvironment, tolerance: number): readonly Hit[] {
  if (drawing.hidden) return [];
  if (drawing.type === 'group') {
    for (const child of drawing.children.toReversed()) {
      const hit = child.frame && hitDrawing(child, frameInParent(child.frame, { frame, inner: drawing.inner }), x, y, environment, tolerance);
      if (hit?.length) return [{ drawing, frame, on: hit[0]!.on }, ...hit];
    }
    return [];
  }
  const depth = drawing.type === 'shape' || drawing.type === 'picture' ? depthOf(drawing.scene3d) : undefined; // only the face can be hit, not the body behind it
  const onPage = depth ? viewOf(depth, frame).onPlane(x, y) : [x, y] as const, point = transformPoint(invertMatrix(frameMatrix(frame)), ...onPage), { width, height } = frame;
  const on = drawing.type === 'shape' ? hitShape(drawing, frame, point, onPage, environment, tolerance) : inside({ x: 0, y: 0, width, height }, point) ? 'fill' : undefined;
  return on ? [{ drawing, frame, on }] : [];
}

const inside = (rect: Rect, [x, y]: Point): boolean => x >= rect.x && y >= rect.y && x <= rect.x + rect.width && y <= rect.y + rect.height;

function hitShape(shape: Extract<Drawing, { type: 'shape' }>, frame: Frame, point: Point, onPage: Point, environment: DrawingEnvironment, tolerance: number): Hit['on'] | undefined {
  const { paths } = resolveGeometry(shape.geometry, frame.width, frame.height, environment.presets), { fill, line } = resolveLook(shape, environment);
  if (textLength(shape.text ?? { blocks: [] }) > 1) {
    const { width, height, matrix } = textBox(shape, frame, environment);
    if (inside({ x: 0, y: 0, width, height }, transformPoint(invertMatrix(matrix), ...onPage))) return 'text';
  }
  const reach = Math.max(tolerance, (line?.value.width ?? DEFAULT_LINE_WIDTH) / 2);
  if (line?.value.fill && line.value.fill.type !== 'none' && paths.some(({ path, stroke }) => stroke && distanceTo(flatten(path), point) <= reach)) return 'line';
  const filled = shape.backgroundFill || (fill && fill.value.type !== 'none');
  return filled && paths.some(({ path, fill: mode }) => mode !== 'none' && isInside(flatten(path), point)) ? 'fill' : undefined;
}

// ---- handles ----

export interface SelectionHandles {
  readonly corners: readonly Point[];      // of the box, from the top left clockwise: the outline to draw
  readonly resize: readonly { readonly side: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'; readonly at: Point }[]; // sides as the drawing sees them, turned with it
  readonly rotate: Point;                  // `above` over the top side
  readonly adjust: readonly (Pick<ResolvedHandle, 'handle'> & { readonly at: Point })[];
}

const SIDES = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]] as const;

// Where a drawing can be taken, on the page. `frame` is that of `Hit`; for one in no group, its own.
export function selectionHandles(drawing: Drawing, frame: Frame, { presets }: Pick<DrawingEnvironment, 'presets'>, above = 20): SelectionHandles {
  const { flipH: _, flipV: __, ...upright } = frame, box = frameMatrix(upright), { width, height } = frame;
  const on = (x: number, y: number): Point => transformPoint(box, x * width, y * height);
  const own = frameMatrix(frame), geometry = (drawing.type === 'shape' || drawing.type === 'picture') && drawing.geometry;
  return {
    corners: [on(0, 0), on(1, 0), on(1, 1), on(0, 1)],
    resize: SIDES.map(([side, x, y]) => ({ side, at: on(x, y) })),
    rotate: transformPoint(box, width / 2, -above),
    adjust: geometry ? resolveHandles(geometry, width, height, presets).map(({ x, y, handle }) => ({ handle, at: transformPoint(own, x, y) })) : [],
  };
}

// The upright box around a drawing as it is turned.
export const boundsOf = (frame: Frame): Rect => transformRect(frameMatrix(frame), { x: 0, y: 0, width: frame.width, height: frame.height });
