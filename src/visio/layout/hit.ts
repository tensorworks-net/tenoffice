// What is at a point of a page, and between places in texts and points: for selecting, dragging and writing. A filled shape
// is hit anywhere inside of its outline, one without a fill only near its line or on its text, and shapes in front hide
// those behind. On a board, where most have no fill, the inside of the smallest one is hit as well if nothing else is there.
import { get, type Path, type TextPosition } from '../../core/document/op.ts';
import { distanceTo, flatten, isInside, type Polyline } from '../../core/drawing/geometry/path.ts';
import { intoText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { invertMatrix, multiply, transformPoint, type Matrix, type Rect } from '../../core/paint/scene.ts';
import * as lines from '../../core/text/layout.ts';
import type { TextRange } from '../../core/text/edit/index.ts';
import type { Contents, VisioDocument, VisioShape } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { hiddenLayers, isHidden, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { shapeText } from './paint.ts';

export interface Hit {
  readonly path: Path;                     // of the shape: ['pages', 0, 'shapes', 3, 'shapes', 1]. The group it is in is at the path without the last two
  readonly shape: string;                  // its id. '5.7' is what only the master of the shape at the path has
  readonly part: 'inside' | 'outline' | 'text';
  readonly offset?: number;                // 'text': the nearest place in it
}
export interface HitOptions { readonly tolerance?: number } // how near is on a line, in points: less when zoomed in. Default 3

const pageAt = (drawing: VisioDocument, path: Path): Contents | undefined => (path[0] === 'pages' || path[0] === 'masters' ? drawing[path[0]][path[1] as number] : undefined);

// `page` is where it stands: ['pages', 0].
export function hitTest(drawing: VisioDocument, page: Path, x: number, y: number, environment: VisioEnvironment, { tolerance = 3 }: HitOptions = {}): Hit | undefined {
  const contents = pageAt(drawing, page);
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents), size = sizeOf(drawing, contents), hidden = hiddenLayers(sheets), own = environmentFor(drawing, environment);
  const find = (views: readonly SheetView[], shapes: readonly VisioShape[], path: Path): Hit | undefined => {
    for (let i = views.length - 1; i >= 0; i--) {
      const view = views[i]!, index = shapes.findIndex(({ id }) => id === view.id), at = index < 0 ? undefined : [...path, 'shapes', index];
      if (isHidden(view, hidden)) continue;
      const hit = find(view.shapes, view.shape?.shapes ?? [], at ?? path) ?? hitShape(view, x, y, size, tolerance, () => shapeText(view, size, own), environment);
      if (hit) return { path: at ?? path, ...hit };
    }
    return undefined;
  };
  const hit = find(sheets.shapes, contents.shapes, page);
  if (hit || !('board' in contents) || !contents.board) return hit;
  const around = sheets.shapes.filter((view) => !isHidden(view, hidden) && isInside(linesOf(view, size).hollow, transformPoint(invertMatrix(matrixOnPage(view, size)), x, y), 'evenodd'));
  const smallest = around.reduce<SheetView | undefined>((least, view) => (least && areaOf(least) < areaOf(view) ? least : view), undefined), index = smallest ? contents.shapes.findIndex(({ id }) => id === smallest.id) : -1;
  return smallest && index >= 0 ? { path: [...page, 'shapes', index], shape: smallest.id, part: 'inside' } : undefined;
}

const areaOf = (view: SheetView): number => Math.abs(view.number('Width') * view.number('Height'));

const flat = new WeakMap<object, { readonly scale: number; readonly inside: readonly Polyline[]; readonly hollow: readonly Polyline[]; readonly along: readonly Polyline[] }>();
function linesOf(view: SheetView, { scale }: PageSize) {
  let known = flat.get(view.identity);
  if (known?.scale !== scale) {
    const outlines = outlinesOf(view, scale), of = (which: 'filled' | 'lined'): readonly Polyline[] => outlines.filter((one) => one[which]).flatMap(({ path }) => flatten(path, 0.25)), isPainted = view.is('FillPattern') || view.is('FillGradientEnabled');
    flat.set(view.identity, known = { scale, inside: isPainted ? of('filled') : [], hollow: isPainted ? [] : of('filled'), along: of('lined') });
  }
  return known;
}

function hitShape(view: SheetView, x: number, y: number, page: PageSize, tolerance: number, textOf: () => TextLayout | undefined, { fonts }: VisioEnvironment): Omit<Hit, 'path'> | undefined {
  const matrix = matrixOnPage(view, page), point = transformPoint(invertMatrix(matrix), x, y), { inside, along } = linesOf(view, page), width = view.number('LineWeight') * 72;
  const near = along.length > 0 && distanceTo(along, point) <= tolerance + width / 2;
  const layout = textOf(), rect = layout && textRect(layout);
  if (layout && rect) {
    const [u, v] = transformPoint(invertMatrix(layout.matrix), ...point);
    if (u >= rect.x && u <= rect.x + rect.width && v >= rect.y && v <= rect.y + rect.height && !(near && !isInside(inside, point, 'evenodd'))) return { shape: view.id, part: 'text', offset: lines.blockOffsetAt(layout.block, ...transformPoint(intoText(layout), ...point), fonts).offset };
  }
  if (near) return { shape: view.id, part: 'outline' };
  const box = view.type === 'picture' && point[0] >= 0 && point[1] >= 0 && point[0] <= view.number('Width') * page.scale && point[1] <= view.number('Height') * page.scale;
  return box || isInside(inside, point, 'evenodd') ? { shape: view.id, part: 'inside' } : undefined;
}

function textRect({ block }: TextLayout): Rect | undefined {
  const all = block.parts.flatMap(({ x, y, lines: own }) => own.map((line) => ({ left: x + line.x, right: x + line.x + line.width, top: y + line.top, bottom: y + line.top + line.height })));
  if (!all.length || block.transform) return undefined;
  const x = Math.min(...all.map(({ left }) => left)), y = Math.min(...all.map(({ top }) => top));
  return { x, y, width: Math.max(...all.map(({ right }) => right)) - x, height: Math.max(...all.map(({ bottom }) => bottom)) - y };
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
