// The text in shapes and table cells: how large it is, how it is made to fit, and where it is on the slide.
import type { DiagramFrame, Drawing, Frame, Shape, TableFrame } from '../../core/drawing/model.ts';
import { letterOutlines, shapesIn } from '../../core/drawing/paint/drawing.ts';
import { withEditedCharts } from '../../core/drawing/object-charts.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import type { CellLayout, TableLayout } from '../../core/drawing/paint/table.ts';
import { grownFrame, shrinkToFit, textLayout, type TextLayout } from '../../core/drawing/paint/text.ts';
import { frameInParent, frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Path } from '../../core/document/op.ts';
import { multiply, type Matrix, type PathData } from '../../core/paint/scene.ts';
import { frameOf, resolveDrawing, type Sheet } from '../resolve/index.ts';
import { Memory, remember } from '../resolve/remember.ts';
import { environmentFor, isNumbered, type SlideEnvironment } from './environment.ts';
import { numberOf } from './paint.ts';

export interface Fit {
  readonly scale: number;
  readonly spacing: number;
}
const PLAIN: Fit = { scale: 1, spacing: 1 };

export const environmentOf = (drawing: Drawing, sheet: Sheet, environment: SlideEnvironment) =>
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
  readonly rows?: (table: TableFrame, sheet: Sheet) => readonly number[]; // where the rows of a table begin and the last ends, grown to take in their texts; none before tables can be painted
  readonly diagram?: (diagram: DiagramFrame, sheet: Sheet) => readonly Drawing[]; // SmartArt as it is drawn now, also if it has been edited
}
export const fitting = (environment: SlideEnvironment): Fitting => ({
  ...(environment.presets && { presets: environment.presets }), text: (shape, sheet) => fitText(shape, sheet, environment), shape: (shape, sheet) => fitShape(shape, sheet, environment),
  rows: (table, sheet) => tableLayout(table, environmentOf(table, sheet, environment)).rows,
  diagram: (diagram, sheet) => shapesIn(diagram, environmentFor(sheet, environment)),
});

// The outlines of a shape's letters, with its frame on the slide: `letters` of `mergeShapes` in core/drawing/edit.
export const lettersOf = (shape: Shape, frame: Frame, sheet: Sheet, environment: SlideEnvironment): PathData[] =>
  letterOutlines(resolveDrawing(shape, sheet), frame, environmentOf(shape, sheet, environment));

// ---- where a text is on the slide ----

// A text by what holds it: a shape, or the cell of a table. `groups` are those the drawing is in, from the outermost.
export interface TextPlace {
  readonly drawing: Drawing;
  readonly groups?: readonly Drawing[];
  readonly cell?: { readonly row: number; readonly column: number };
  readonly chart?: Path;                   // the text of one of its parts, from there: ['title', 'text']
  readonly shown?: true;                   // it is a shape of a diagram, the last of the groups: nothing on the slide is said for it
}

// Where a drawing is on the slide, whatever groups it is in.
export function placeOf({ drawing, groups = [] }: TextPlace, sheet: Sheet): Frame | undefined {
  const own = frameOf(drawing, sheet);
  return own && groups.reduceRight((frame, group) => (group.type === 'group' ? frameInParent(frame, group) : frame), own);
}

const layouts = new Memory<TextLayout | undefined>();
// Of a table as a whole: laying out one cell takes all of them.
export const tableLayout = remember((table: TableFrame, own: DrawingEnvironment): TableLayout => own.tables?.layoutTable(table, own) ?? NO_CELLS);
const NO_CELLS: TableLayout = { columns: [], rows: [], cells: [] };

// In a rectangular grid the cell number is its place in the list. Merges leave holes.
// Index a sparse layout once so that reading every cell for accessibility is linear too.
const sparseCells = remember(({ columns, cells }: TableLayout) => {
  const byPosition = new Map<number, CellLayout>(), width = columns.length - 1;
  for (const cell of cells) byPosition.set(cell.row * width + cell.column, cell);
  return byPosition;
});
export function laidCell(layout: TableLayout, row: number, column: number): CellLayout | undefined {
  const width = layout.columns.length - 1;
  if (column < 0 || column >= width || row < 0 || row >= layout.rows.length - 1) return undefined;
  const index = row * width + column, cell = layout.cells[index];
  return cell?.row === row && cell.column === column ? cell : sparseCells(layout).get(index);
}

// The text laid out as it is painted, with the way from it to the slide. In a group it is scaled as the group is.
export function textAt(place: TextPlace, sheet: Sheet, environment: SlideEnvironment): TextLayout | undefined {
  const { drawing, cell, chart, shown } = place, frame = placeOf(place, sheet), own = environmentOf(drawing, sheet, environment);
  if (!frame) return undefined;
  const { x, y, width, height, rotation, flipH, flipV } = frame;
  return layouts.get([drawing, own, cell?.row, cell?.column, chart?.join(), x, y, width, height, rotation, flipH, flipV], () => {
    if (drawing.type === 'shape') return textLayout(shown ? drawing : resolveDrawing(drawing, sheet), own, frame);
    if (chart) return textInChart(drawing, chart, frame, own);
    if (drawing.type !== 'table' || !cell) return undefined;
    const found = laidCell(tableLayout(drawing, own), cell.row, cell.column)?.text;
    return found && { ...found, matrix: multiply(tableMatrix(frame), found.matrix) };
  });
}

function textInChart(drawing: Drawing, path: Path, frame: Frame, own: DrawingEnvironment): TextLayout | undefined {
  const shown = withEditedCharts(drawing), chart = shown.type === 'chart' ? shown.chart : undefined, { width, height } = frame;
  const scene = chart && own.chart?.(chart, width, height, own), found = scene && own.chartText?.(chart, path, scene); // the scene is the one that is painted
  if (!found?.block) return undefined;
  const { block, matrix, text } = found;
  return { block, matrix: multiply(frameMatrix(frame), matrix), room: { x: 0, y: 0, width: block.width, height: block.height }, text };
}

// Tables are never turned.
export const tableMatrix = ({ x, y, width, height }: Frame): Matrix => frameMatrix({ x, y, width, height });
