// The text in shapes and table cells: how large it is, how it is made to fit, and the ways between its offsets and places
// on the slide.
import type { Drawing, Frame, Shape } from '../../core/drawing/model.ts';
import { layoutTable } from '../../core/drawing/paint/table.ts';
import { textOutlines } from '../../core/drawing/paint/glyphs.ts';
import { grownFrame, intoText, paintText, shrinkToFit, textLayout, type TextLayout } from '../../core/drawing/paint/text.ts';
import { frameInParent, frameMatrix } from '../../core/drawing/geometry/transform.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import { multiply, transformPoint, type Matrix, type PathData, type Rect } from '../../core/paint/scene.ts';
import { blockCaretAt, blockOffsetAt, blockSelectionRects, type TextPoint } from '../../core/text/layout.ts';
import { frameOf, resolveDrawing, type Sheet } from '../resolve/index.ts';
import { Memory } from '../resolve/remember.ts';
import { environmentFor, isNumbered, type SlideEnvironment } from './environment.ts';
import { numberOf } from './paint.ts';

export interface Fit {
  readonly scale: number;
  readonly spacing: number;
}
const PLAIN: Fit = { scale: 1, spacing: 1 };

const environmentOf = (drawing: Drawing, sheet: Sheet, environment: SlideEnvironment) =>
  environmentFor(sheet, environment, sheet.slide && isNumbered(drawing) ? numberOf(sheet.presentation, sheet.slide) : undefined);

// The room that a shape's text takes, as large as it is meant to be or shrunk by `fit`.
export function measureText(shape: Shape, sheet: Sheet, environment: SlideEnvironment, fit: Fit = PLAIN): { readonly width: number; readonly height: number } {
  const resolved = resolveDrawing(shape, sheet), layout = textLayout(resolved, environmentOf(shape, sheet, environment), resolved.frame, fit);
  return { width: layout?.block.width ?? 0, height: layout?.block.height ?? 0 };
}

// How far the text has to shrink to stay in its shape: what `body.fit` of a shape that shrinks its text says.
export const fitText = (shape: Shape, sheet: Sheet, environment: SlideEnvironment): Fit => shrinkToFit(resolveDrawing(shape, sheet), environmentOf(shape, sheet, environment));

// The frame of a shape that is as high as its text needs.
export function fitShape(shape: Shape, sheet: Sheet, environment: SlideEnvironment): Frame {
  const resolved = resolveDrawing(shape, sheet);
  return grownFrame(resolved, environmentOf(shape, sheet, environment)) ?? resolved.frame ?? { x: 0, y: 0, width: 0, height: 0 };
}

// Both for `settled` and `fitEverything` of slides/edit, which do not bring layout along by themselves.
export interface Fitting {
  readonly presets?: SlideEnvironment['presets'];
  readonly text: (shape: Shape, sheet: Sheet) => Fit;
  readonly shape: (shape: Shape, sheet: Sheet) => Frame;
}
export const fitting = (environment: SlideEnvironment): Fitting => ({
  ...(environment.presets && { presets: environment.presets }), text: (shape, sheet) => fitText(shape, sheet, environment), shape: (shape, sheet) => fitShape(shape, sheet, environment),
});

// The outlines of a shape's letters, with its frame on the slide: `letters` of `mergeShapes` in core/drawing/edit.
export const lettersOf = (shape: Shape, frame: Frame, sheet: Sheet, environment: SlideEnvironment): PathData[] =>
  textOutlines(paintText(textLayout(resolveDrawing(shape, sheet), environmentOf(shape, sheet, environment), frame), shape.body), environment.fonts);

// ---- where a text is on the slide ----

// A text by what holds it: a shape, or the cell of a table. `groups` are those the drawing is in, from the outermost.
export interface TextPlace {
  readonly drawing: Drawing;
  readonly groups?: readonly Drawing[];
  readonly cell?: { readonly row: number; readonly column: number };
}

// Where a drawing is on the slide, whatever groups it is in.
export function placeOf({ drawing, groups = [] }: TextPlace, sheet: Sheet): Frame | undefined {
  const own = frameOf(drawing, sheet);
  return own && groups.reduceRight((frame, group) => (group.type === 'group' ? frameInParent(frame, group) : frame), own);
}

const layouts = new Memory<TextLayout | undefined>();

// The text laid out as it is painted, with the way from it to the slide. In a group it is scaled as the group is.
export function textAt(place: TextPlace, sheet: Sheet, environment: SlideEnvironment): TextLayout | undefined {
  const { drawing, cell } = place, frame = placeOf(place, sheet), own = environmentOf(drawing, sheet, environment);
  if (!frame) return undefined;
  const { x, y, width, height, rotation, flipH, flipV } = frame;
  return layouts.get([drawing, own, cell?.row, cell?.column, x, y, width, height, rotation, flipH, flipV], () => {
    if (drawing.type === 'shape') return textLayout(resolveDrawing(drawing, sheet), own, frame);
    if (drawing.type !== 'table' || !cell) return undefined;
    const found = layoutTable(drawing, own).cells.find(({ row, column }) => row === cell.row && column === cell.column)?.text;
    return found && { ...found, matrix: multiply(tableMatrix(frame), found.matrix) };
  });
}

// Tables are never turned.
export const tableMatrix = ({ x, y, width, height }: Frame): Matrix => frameMatrix({ x, y, width, height });

// The caret before an offset, as a line on the slide from its top to its bottom: slanted in a shape that is turned.
export interface SlideCaret {
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
  readonly rtl?: boolean;
}

export function caretAt(place: TextPlace, offset: number, sheet: Sheet, environment: SlideEnvironment, side: -1 | 1 = 1): SlideCaret | undefined {
  const layout = textAt(place, sheet, environment), caret = layout && blockCaretAt(layout.block, offset, environment.fonts, side);
  if (!layout || !caret) return undefined;
  const { x, y, width, height, rtl } = caret, at = (u: number, v: number) => transformPoint(layout.matrix, u, v);
  return { from: at(x, y), to: at(x + width, y + height), ...(rtl && { rtl }) };
}

export function offsetAt(place: TextPlace, x: number, y: number, sheet: Sheet, environment: SlideEnvironment): TextPoint {
  const layout = textAt(place, sheet, environment);
  return layout ? blockOffsetAt(layout.block, ...transformPoint(intoText(layout), x, y), environment.fonts) : { offset: 0, side: 1 };
}

// The rectangles of a selection in the text's own coordinates, and the matrix that takes them to the slide.
export function selectionRects(place: TextPlace, from: number, to: number, sheet: Sheet, environment: SlideEnvironment): { readonly rects: readonly Rect[]; readonly matrix: Matrix } | undefined {
  const layout = textAt(place, sheet, environment);
  return layout && { rects: blockSelectionRects(layout.block, from, to, environment.fonts), matrix: layout.matrix };
}

// Where the rows and columns of a table are on the slide, for selecting and dragging their edges.
export function tableEdges(place: TextPlace, sheet: Sheet, environment: SlideEnvironment): { readonly columns: readonly number[]; readonly rows: readonly number[] } | undefined {
  const { drawing } = place, frame = placeOf(place, sheet);
  if (drawing.type !== 'table' || !frame) return undefined;
  const { columns, rows } = layoutTable(drawing, environmentOf(drawing, sheet, environment));
  return { columns: columns.map((at) => frame.x + at), rows: rows.map((at) => frame.y + at) };
}

// The upright box around a drawing on the slide.
export function boundsOf(place: TextPlace, sheet: Sheet): Rect | undefined {
  const frame = placeOf(place, sheet);
  return frame && transformRect(frameMatrix(frame), { x: 0, y: 0, width: frame.width, height: frame.height });
}
