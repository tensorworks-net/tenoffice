// What is at a point of a page, and between places in texts and points: for selecting, dragging and writing. A filled shape
// is hit anywhere inside of its outline, one without a fill only near its line or on its text, and shapes in front hide
// those behind. On a board, where most have no fill, the inside of the smallest one is hit as well if nothing else is there.
import { get, type Path, type TextPosition } from '../../core/document/op.ts';
import { distanceTo, flatten, isInside, type Point, type Polyline } from '../../core/drawing/geometry/path.ts';
import { intoText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { inflate, intersection, NOWHERE, pointBounds, transformRect, union } from '../../core/paint/bounds.ts';
import { IDENTITY, invertMatrix, multiply, transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import * as lines from '../../core/text/layout.ts';
import type { TextRange } from '../../core/text/edit/index.ts';
import type { Contents, VisioDocument, VisioShape } from '../model.ts';
import { filledPath, outlinesOf, pictureClip } from '../resolve/geometry.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { atCentre, projectionOf, type Projection } from './depth.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { emptyGradient, gradientOf } from './fills.ts';
import { boardOf, hiddenLayers, inPaintOrder, matrixOnPage, onLockedLayer, sizeOf, type PageSize } from '../resolve/pages.ts';
import { shapeText, textRect } from './paint.ts';
import { pictureBounds } from './pictures.ts';

export interface Hit {
  readonly path: Path;                     // of the shape: ['pages', 0, 'shapes', 3, 'shapes', 1]. The group it is in is at the path without the last two
  readonly shape: string;                  // its id. '5.7' is what only the master of the shape at the path has
  readonly part: 'inside' | 'outline' | 'text';
  readonly offset?: number;                // 'text': the nearest place in it
}
export interface HitOptions {
  readonly tolerance?: number;             // how near is on a line, in points: less when zoomed in. Default 3
  readonly skipLockedLayers?: boolean;     // for selecting and dragging, where a locked shape lets the pointer through
}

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
  readonly picture?: { readonly bounds: Rect; readonly clip?: readonly Polyline[] };
  readonly textPoint?: (x: number, y: number) => Point;
  readonly sides?: readonly Polyline[];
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
export function hitTest(drawing: VisioDocument, page: Path, x: number, y: number, environment: VisioEnvironment, { tolerance = 3, skipLockedLayers }: HitOptions = {}): Hit | undefined {
  const contents = pageAt(drawing, page);
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents), board = 'board' in contents && contents.board;
  let smallest: SheetView | undefined;
  for (const target of targetsOf(sheets, environment)) {
    const { view } = target;
    if (skipLockedLayers && onLockedLayer(view)) continue;
    const area = target.area ??= areaOf(view, size, environment);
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
  const filled = view.is('FillGradientEnabled') ? gradientOf(view, 'Fill') : view.is('FillPattern');
  const lined = view.number('LinePattern', 1) && (view.is('LineGradientEnabled') ? gradientOf(view, 'Line') : view.number('LineColorTrans') < 1);
  const halfWidth = Math.max(0, view.number('LineWeight') * 36), board = boardOf(view);
  let bounds = NOWHERE;
  for (const outline of emptyGradient(view) ? [] : outlinesOf(view, scale)) {
    const lines = flatten(outline.path, 0.25);
    if (filled && outline.filled && !board) {
      const area = filledPath(outline);
      for (const line of area === outline.path ? lines : flatten(area, 0.25)) inside.push(line);
    }
    for (const line of lines) {
      if (board && outline.filled && line.closed) (filled ? inside : hollow).push(line);
      if (lined && outline.lined) along.push(line);
      bounds = union(bounds, pointBounds(line.points));
    }
  }
  const result = { scale, inside, hollow, along, halfWidth, bounds: inflate(bounds, halfWidth) };
  flat.set(view.identity, result);
  return result;
}

function areaOf(view: SheetView, page: PageSize, environment: VisioEnvironment): Area {
  const drawing = environmentFor(view.page.common.drawing, environment), projected = projectionOf(view, page, drawing), outlines = linesOf(view, page);
  const layout = shapeText(view, page, drawing), letters = layout && textRect(layout);
  let picture: Area['picture'];
  if (view.type === 'picture') {
    const { bounds, frame } = pictureBounds(view, page.scale), clip = pictureClip(view, page.scale);
    picture = clip ? { bounds, clip: flatten(clip, 0.25) } : { bounds: intersection(frame, bounds) };
  }
  if (projected) {
    const flat = view.is('KeepTextFlat'), label = flat ? projectionOf(view, page, drawing, true) : projected;
    const matrix = matrixOnPage(view, page);
    return projectedArea({ back: invertMatrix(matrix), bounds: outlines.bounds, outlines, layout, letters, picture }, projected, label, matrix, flat);
  }
  const matrix = matrixOnPage(view, page);
  let bounds = outlines.bounds;
  if (picture) bounds = union(bounds, picture.bounds);
  if (layout && letters) bounds = union(bounds, transformRect(layout.matrix, letters));
  return { back: invertMatrix(matrix), bounds: transformRect(matrix, bounds), outlines, layout, letters, picture };
}

const corners = ({ x, y, width, height }: Rect): Point[] => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];

// Work in page coordinates so even an edge-on face is selectable. Each
// side joins an edge on the front face to the same edge on the reverse.
function projectedArea(area: Area, plane: Projection, label: Projection | undefined, matrix: Matrix, flat: boolean): Area {
  const { outlines, picture, layout, letters } = area;
  const moved = (line: Polyline): Polyline => ({ closed: line.closed, points: line.points.map(([x, y]) => plane.at(x, y)) });
  const fills = picture ? picture.clip ?? [{ closed: true, points: corners(picture.bounds) }] : outlines.inside;
  const inside = fills.map(moved), along = outlines.along.map(moved), sides: Polyline[] = [];
  if (plane.thickness) for (const { points } of fills) {
    const front = points.map(([x, y]) => plane.at(x, y, 0)), back = points.map(([x, y]) => plane.at(x, y, -plane.thickness));
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % points.length;
      sides.push({ closed: true, points: [front[i]!, front[next]!, back[next]!, back[i]!] });
    }
  }
  let bounds = NOWHERE;
  for (const line of [...inside, ...along, ...sides]) bounds = union(bounds, pointBounds(line.points));
  bounds = inflate(bounds, outlines.halfWidth);
  const result: Area = { back: IDENTITY, bounds, outlines: { ...outlines, inside, along, bounds }, sides };
  if (!layout || !letters || (!flat && plane.back && plane.thickness)) return result;
  const points = corners(letters).map(([x, y]) => transformPoint(layout.matrix, x, y)).map((p) => label ? label.at(...p) : transformPoint(matrix, ...p));
  return { ...result, layout, letters, bounds: union(bounds, pointBounds(points)), textPoint: label ? label.from : (x, y) => transformPoint(area.back, x, y) };
}

function hitShape({ outlines, layout, letters, picture, textPoint, sides }: Area, point: Point, tolerance: number, { fonts }: VisioEnvironment): Omit<Hit, 'path' | 'shape'> | undefined {
  const { inside, along, halfWidth } = outlines, near = along.length > 0 && distanceTo(along, point) <= tolerance + halfWidth;
  if (layout && letters) {
    const [x, y] = transformPoint(intoText(layout), ...(textPoint ? textPoint(...point) : point));
    if (contains(letters, x, y) && !(near && !isInside(inside, point, 'evenodd'))) return { part: 'text', offset: lines.blockOffsetAt(layout.block, x, y, fonts).offset };
  }
  if (near) return { part: 'outline' };
  const image = picture && contains(picture.bounds, ...point) && (!picture.clip || isInside(picture.clip, point, 'evenodd'));
  return image || isInside(inside, point, 'evenodd') || sides?.some((side) => isInside([side], point)) ? { part: 'inside' } : undefined;
}

// ---- texts ----

// The text of the shape at a path as it is laid out, and `matrix` leads from there to the page.
export function layoutAt(drawing: VisioDocument, path: Path, environment: VisioEnvironment): TextLayout | undefined {
  const at = path.at(-1) === 'text' ? path.slice(0, -1) : path, contents = pageAt(drawing, at), shape = get(drawing, at) as VisioShape | undefined, view = contents && shape && pageSheets(drawing, contents).get(shape.id);
  if (!view) return undefined;
  const size = sizeOf(drawing, contents), paint = environmentFor(drawing, environment), layout = shapeText(view, size, paint, undefined, undefined, true);
  if (!layout) return undefined;
  const plane = paint.space && projectionOf(view, size, paint, view.is('KeepTextFlat'));
  const matrix = plane ? atCentre(plane, view.number('Width') * size.scale / 2, view.number('Height') * size.scale / 2) : matrixOnPage(view, size);
  return { ...layout, matrix: multiply(matrix, layout.matrix) };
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
