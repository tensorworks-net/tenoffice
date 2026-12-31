// What is at a point of a page, and between places in texts and points: for selecting, dragging and writing. A filled shape
// is hit anywhere inside of its outline, one without a fill only near its line or on its text, and shapes in front hide
// those behind. On a board, where most have no fill, the inside of the smallest one is hit as well if nothing else is there.
import { get, type Path, type TextPosition } from '../../core/document/op.ts';
import { distanceTo, flatten, isInside, type Point, type Polyline } from '../../core/drawing/geometry/path.ts';
import { intoText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { inflate, NOWHERE, pointBounds, transformRect, union } from '../../core/paint/bounds.ts';
import { invertMatrix, multiply, transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import * as lines from '../../core/text/layout.ts';
import type { TextRange } from '../../core/text/edit/index.ts';
import type { Contents, VisioDocument, VisioShape } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { hiddenLayers, inPaintOrder, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { shapeText, textRect } from './paint.ts';

export interface Hit {
  readonly path: Path;                     // of the shape: ['pages', 0, 'shapes', 3, 'shapes', 1]. The group it is in is at the path without the last two
  readonly shape: string;                  // its id. '5.7' is what only the master of the shape at the path has
  readonly part: 'inside' | 'outline' | 'text';
  readonly offset?: number;                // 'text': the nearest place in it
}
export interface HitOptions { readonly tolerance?: number } // how near is on a line, in points: less when zoomed in. Default 3

const pageAt = (drawing: VisioDocument, path: Path): Contents | undefined => (path[0] === 'pages' || path[0] === 'masters' ? drawing[path[0]][path[1] as number] : undefined);

// The order is the reverse of painting. Keep it with the page, but only flatten outlines and measure text as far
// back as the pointer has reached. A group's own drawing may be behind its members, in front, or hidden altogether.
interface Target { readonly view: SheetView; area?: Area }
interface Area {
  readonly back: Matrix;
  readonly bounds: Rect;
  readonly outlines: Outlines;
  readonly layout?: TextLayout;
  readonly letters?: Rect;
  readonly picture?: Rect;
}
const targets = new WeakMap<PageSheets, { readonly environment: VisioEnvironment; readonly all: readonly Target[] }>();
function targetsOf(sheets: PageSheets, environment: VisioEnvironment): readonly Target[] {
  const known = targets.get(sheets);
  if (known?.environment === environment) return known.all;
  const all: Target[] = [], hidden = hiddenLayers(sheets);
  inPaintOrder(sheets, hidden, false, (view) => all.push({ view }));
  all.reverse();
  targets.set(sheets, { environment, all });
  return all;
}

// Only the winner needs a path. An inherited shape is reached through its enclosing master instance.
function pathOf(view: SheetView, page: Path): Path {
  const parent = view.parent ? pathOf(view.parent, page) : page;
  return view.index === undefined ? parent : [...parent, 'shapes', view.index];
}

// `page` is where it stands: ['pages', 0].
export function hitTest(drawing: VisioDocument, page: Path, x: number, y: number, environment: VisioEnvironment, { tolerance = 3 }: HitOptions = {}): Hit | undefined {
  const contents = pageAt(drawing, page);
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents), board = 'board' in contents && contents.board;
  let smallest: SheetView | undefined;
  for (const target of targetsOf(sheets, environment)) {
    const { view } = target, area = target.area ??= areaOf(view, size, environment);
    if (!contains(area.bounds, x, y, Math.max(0, tolerance))) continue;
    const point = transformPoint(area.back, x, y), part = hitShape(area, point, tolerance, environment);
    if (part) return { path: pathOf(view, page), shape: view.id, ...part };
    if (board && !view.parent && (!smallest || boxArea(view) < boxArea(smallest)) && isInside(area.outlines.hollow, point, 'evenodd')) smallest = view;
  }
  return smallest && { path: pathOf(smallest, page), shape: smallest.id, part: 'inside' };
}

const boxArea = (view: SheetView): number => Math.abs(view.number('Width') * view.number('Height'));
const contains = (box: Rect, x: number, y: number, by = 0): boolean =>
  x >= box.x - by && x <= box.x + box.width + by && y >= box.y - by && y <= box.y + box.height + by;

interface Outlines {
  readonly scale: number;
  readonly inside: readonly Polyline[];
  readonly hollow: readonly Polyline[];
  readonly along: readonly Polyline[];
  readonly halfWidth: number;
  readonly bounds: Rect;
}
const flat = new WeakMap<object, Outlines>();
function linesOf(view: SheetView, { scale }: PageSize): Outlines {
  const known = flat.get(view.identity);
  if (known?.scale === scale) return known;
  const inside: Polyline[] = [], hollow: Polyline[] = [], along: Polyline[] = [];
  const filled = view.is('FillPattern'), lined = view.number('LinePattern', 1) && view.number('LineColorTrans') < 1;
  const halfWidth = Math.max(0, view.number('LineWeight') * 36);
  let bounds = NOWHERE;
  for (const outline of outlinesOf(view, scale)) {
    for (const line of flatten(outline.path, 0.25)) {
      // A path without a closing edge casts no fill, even when the shape has one.
      if (outline.filled && line.closed) (filled ? inside : hollow).push(line);
      if (lined && outline.lined) along.push(line);
      bounds = union(bounds, pointBounds(line.points));
    }
  }
  const result = { scale, inside, hollow, along, halfWidth, bounds: inflate(bounds, halfWidth) };
  flat.set(view.identity, result);
  return result;
}

function areaOf(view: SheetView, page: PageSize, environment: VisioEnvironment): Area {
  const matrix = matrixOnPage(view, page), outlines = linesOf(view, page);
  const layout = shapeText(view, page, environmentFor(view.page.common.drawing, environment)), letters = layout && textRect(layout);
  const picture = view.type === 'picture' ? { x: 0, y: 0, width: view.number('Width') * page.scale, height: view.number('Height') * page.scale } : undefined;
  let bounds = outlines.bounds;
  if (picture) bounds = union(bounds, picture);
  if (layout && letters) bounds = union(bounds, transformRect(layout.matrix, letters));
  return { back: invertMatrix(matrix), bounds: transformRect(matrix, bounds), outlines, layout, letters, picture };
}

function hitShape({ outlines, layout, letters, picture }: Area, point: Point, tolerance: number, { fonts }: VisioEnvironment): Omit<Hit, 'path' | 'shape'> | undefined {
  const { inside, along, halfWidth } = outlines, near = along.length > 0 && distanceTo(along, point) <= tolerance + halfWidth;
  if (layout && letters) {
    const [x, y] = transformPoint(intoText(layout), ...point);
    if (contains(letters, x, y) && !(near && !isInside(inside, point, 'evenodd'))) return { part: 'text', offset: lines.blockOffsetAt(layout.block, x, y, fonts).offset };
  }
  if (near) return { part: 'outline' };
  return (picture && contains(picture, ...point)) || isInside(inside, point, 'evenodd') ? { part: 'inside' } : undefined;
}

// ---- texts ----

// The text of the shape at a path as it is laid out, and `matrix` leads from there to the page.
export function layoutAt(drawing: VisioDocument, path: Path, environment: VisioEnvironment): TextLayout | undefined {
  const at = path.at(-1) === 'text' ? path.slice(0, -1) : path, contents = pageAt(drawing, at), shape = get(drawing, at) as VisioShape | undefined, view = contents && shape && pageSheets(drawing, contents).get(shape.id);
  if (!view) return undefined;
  const size = sizeOf(drawing, contents), layout = shapeText(view, size, environmentFor(drawing, environment), undefined, undefined, true);
  return layout && { ...layout, matrix: multiply(matrixOnPage(view, size), layout.matrix) };
}

export interface Caret { readonly from: readonly [x: number, y: number]; readonly to: readonly [x: number, y: number]; readonly rtl?: boolean }

export function caretAt(drawing: VisioDocument, { path, offset, side = 1 }: TextPosition & { readonly side?: -1 | 1 }, environment: VisioEnvironment): Caret | undefined {
  const layout = layoutAt(drawing, path, environment), caret = layout && lines.blockCaretAt(layout.block, offset, environment.fonts, side);
  if (!layout || !caret) return undefined;
  const { x, y, width, height, rtl } = caret;
  return { from: transformPoint(layout.matrix, x, y), to: transformPoint(layout.matrix, x + width, y + height), ...(rtl && { rtl }) };
}

export function offsetAt(drawing: VisioDocument, path: Path, x: number, y: number, environment: VisioEnvironment): lines.TextPoint | undefined {
  const layout = layoutAt(drawing, path, environment);
  return layout && lines.blockOffsetAt(layout.block, ...transformPoint(intoText(layout), x, y), environment.fonts);
}

export function selectionRects(drawing: VisioDocument, { path, from, to }: TextRange, environment: VisioEnvironment): { readonly rects: readonly Rect[]; readonly matrix: Matrix } | undefined {
  const layout = layoutAt(drawing, path, environment);
  return layout && { rects: lines.blockSelectionRects(layout.block, from, to, environment.fonts), matrix: layout.matrix };
}

// A line up or down, to the place nearest `x`, which the caller keeps while the arrow is pressed again.
export function moveLine(drawing: VisioDocument, { path, offset, side = 1 }: TextPosition & { readonly side?: -1 | 1 }, direction: -1 | 1, environment: VisioEnvironment, x?: number): (lines.TextPoint & { readonly x: number }) | undefined {
  const layout = layoutAt(drawing, path, environment), all = layout?.block.parts.flatMap((part) => part.lines.map((line) => ({ part, line }))) ?? [], { fonts } = environment;
  const at = all.findIndex(({ part: { start, layout: own }, line }) => offset >= start && offset <= start + own.lines.at(-1)!.end && own.lines[lines.lineAt(own, offset - start, side)] === line), here = all[at], next = all[at + direction];
  if (!here || !next) return undefined;
  const goal = x ?? lines.caretAt(here.part.layout, offset - here.part.start, fonts, side).x, { part, line: { top, height } } = next, found = lines.offsetAt(part.layout, goal, top + height / 2, fonts);
  return { offset: part.start + found.offset, side: found.side, x: goal };
}

// The ends of the line that a place is in.
export function lineEdges(drawing: VisioDocument, { path, offset, side = 1 }: TextPosition & { readonly side?: -1 | 1 }, environment: VisioEnvironment): { readonly start: number; readonly end: lines.TextPoint } | undefined {
  const layout = layoutAt(drawing, path, environment), part = layout?.block.parts.findLast(({ start }) => offset >= start), line = part?.lines[lines.lineAt(part.layout, offset - part.start, side)];
  if (!part || !line) return undefined;
  const end = lines.endOf(line);
  return { start: part.start + Math.ceil(line.start), end: { offset: part.start + end.offset, side: end.side } };
}
