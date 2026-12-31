// Between places in the texts of a slide and points on it: carets, selections, moving from line to line. Paths are those
// of the whole presentation, as commands take and give them, so `selection.focus` is where the caret is and each of
// `TEXT.ranges(presentation, selection)` of slides/edit is a range to be marked. A sheet answers for its own shapes only.
import { samePath, type Path, type TextPosition } from '../../core/document/op.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame, TableFrame } from '../../core/drawing/model.ts';
import { asGroup } from '../../core/drawing/paint/drawing.ts';
import { intoText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import { multiply, transformPoint, translation, type Matrix, type Rect } from '../../core/paint/scene.ts';
import type { TextRange } from '../../core/text/edit/index.ts';
import * as lines from '../../core/text/layout.ts';
import { textLength } from '../../core/text/text.ts';
import type { Sheet } from '../resolve/index.ts';
import { environmentFor, type SlideEnvironment } from './environment.ts';
import { ownShapes } from './paint.ts';
import { environmentOf, placeOf, tableLayout, textAt, type TextPlace } from './text.ts';

// Where two places are the same offset, at the end of a line and the start of the next, `side` says which is meant.
export interface PlacedPosition extends TextPosition {
  readonly side: -1 | 1;
}
type Position = TextPosition & { readonly side?: -1 | 1 };

// ---- paths ----

export const textPath = (drawing: Path, cell: TextPlace['cell']): Path => [...drawing, ...(cell ? ['table', 'rows', cell.row, 'cells', cell.column] : []), 'text'];

// The drawing of the sheet that a path leads to or into, with the groups around it, and in which cell of it. The shapes that
// a diagram is shown as have paths too, [...diagram, 'shapes', 3, 'text'], and diagram/index.ts says whose texts they show.
function placeAt(sheet: Sheet, path: Path, environment?: SlideEnvironment): TextPlace | undefined {
  const start = [...sheet.path, 'shapes'], groups: Drawing[] = [];
  if (!samePath(path.slice(0, start.length), start)) return undefined;
  let rest = path.slice(start.length), drawing = ownShapes(sheet)[rest[0] as number];
  for (; drawing?.type === 'group' && rest[1] === 'children'; rest = rest.slice(2)) {
    groups.push(drawing);
    drawing = drawing.children[rest[2] as number];
  }
  if (drawing?.type === 'diagram' && rest[1] === 'shapes' && environment) {
    const around = asGroup(drawing, environmentFor(sheet, environment)), shape = around.children[rest[2] as number];
    return shape && { drawing: shape, groups: [...groups, around], shown: true };
  }
  const [, part, , row, , column] = rest;
  if (drawing && part === 'chart') return { drawing, ...(groups.length && { groups }), chart: rest.slice(2) };
  return drawing && { drawing, ...(groups.length && { groups }), ...(part === 'table' && { cell: { row: row as number, column: column as number } }) };
}

// The text at a path as it is laid out: `block.parts` are the paragraphs, and `matrix` leads from there to the slide.
export function layoutAt(sheet: Sheet, path: Path, environment: SlideEnvironment): TextLayout | undefined {
  const place = placeAt(sheet, path, environment);
  return place && textAt(place, sheet, environment);
}

// The paragraph a position is in, as it is laid out, and the matrix from there to the slide. core/math finds places within
// equations in it.
export interface PlacedParagraph {
  readonly start: number;                  // its offset in the text
  readonly layout: lines.ParagraphLayout;
  readonly matrix: Matrix;
}
export function placedParagraph(sheet: Sheet, { path, offset }: TextPosition, environment: SlideEnvironment): PlacedParagraph | undefined {
  const text = layoutAt(sheet, path, environment), part = text?.block.parts.findLast(({ start }) => start <= offset);
  return part && { start: part.start, layout: part.layout, matrix: multiply(text!.matrix, translation(part.x, part.y)) };
}

// ---- drawings ----

// Where a drawing is on the slide, whatever groups it is in and whether or not it says so itself.
export function frameAt(sheet: Sheet, path: Path): Frame | undefined {
  const place = placeAt(sheet, path);
  return place && placeOf(place, sheet);
}

// The upright box around it there.
export function boundsOf(sheet: Sheet, path: Path): Rect | undefined {
  const frame = frameAt(sheet, path);
  return frame && transformRect(frameMatrix(frame), { x: 0, y: 0, width: frame.width, height: frame.height });
}

// Where the rows and columns of a table are, for selecting and dragging their edges.
export function tableEdges(sheet: Sheet, path: Path, environment: SlideEnvironment): { readonly columns: readonly number[]; readonly rows: readonly number[] } | undefined {
  const place = placeAt(sheet, path), frame = place && placeOf(place, sheet);
  if (place?.drawing.type !== 'table' || !frame) return undefined;
  const { columns, rows } = tableLayout(place.drawing, environmentOf(place.drawing, sheet, environment));
  // The first column of a right-to-left table starts at its right edge.
  const width = columns.at(-1) ?? 0, rtl = place.drawing.table.rtl;
  return { columns: columns.map((at) => frame.x + (rtl ? width - at : at)), rows: rows.map((at) => frame.y + at) };
}

// ---- text ----

// A caret as a line on the slide from its top to its bottom: slanted in a shape that is turned.
export interface SlideCaret {
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
  readonly rtl?: boolean;
}

export function caretAt(sheet: Sheet, { path, offset, side = 1 }: Position, environment: SlideEnvironment): SlideCaret | undefined {
  const layout = layoutAt(sheet, path, environment), caret = layout && lines.blockCaretAt(layout.block, offset, environment.fonts, side);
  if (!layout || !caret) return undefined;
  const { x, y, width, height, rtl } = caret, at = (u: number, v: number) => transformPoint(layout.matrix, u, v);
  return { from: at(x, y), to: at(x + width, y + height), ...(rtl && { rtl }) };
}

// The place in the text at `path` that is nearest to a point, wherever that is: for dragging a selection out of the text.
// Which text is at a point says `hitTest`.
export function offsetAt(sheet: Sheet, path: Path, x: number, y: number, environment: SlideEnvironment): PlacedPosition | undefined {
  const place = placeAt(sheet, path, environment);
  return place && { path, ...nearestOffset(place, x, y, sheet, environment) };
}

export function nearestOffset(place: TextPlace, x: number, y: number, sheet: Sheet, environment: SlideEnvironment): lines.TextPoint {
  const layout = textAt(place, sheet, environment);
  const found = layout ? lines.blockOffsetAt(layout.block, ...transformPoint(intoText(layout), x, y), environment.fonts) : { offset: 0, side: 1 } as const;
  return layout && place.chart ? { ...found, offset: Math.min(found.offset, textLength(layout.text) - 1) } : found; // an empty title shows what it would be called
}

// The rectangles of selected text in its own coordinates, and the matrix that takes them to the slide.
export function selectionRects(sheet: Sheet, { path, from, to }: TextRange, environment: SlideEnvironment): { readonly rects: readonly Rect[]; readonly matrix: Matrix } | undefined {
  const layout = layoutAt(sheet, path, environment);
  return layout && { rects: lines.blockSelectionRects(layout.block, from, to, environment.fonts), matrix: layout.matrix };
}

// ---- from line to line ----

interface PlacedLine {
  readonly part: lines.BlockPart;
  readonly line: lines.Line;
}
const linesOf = ({ block }: TextLayout): PlacedLine[] => block.parts.flatMap((part) => part.lines.map((line) => ({ part, line })));
const lineWith = (all: readonly PlacedLine[], offset: number, side: -1 | 1): number => all.findIndex(({ part: { start, layout }, line }) =>
  offset >= start && offset <= start + layout.lines.at(-1)!.end && layout.lines[lines.lineAt(layout, offset - start, side)] === line);

// Where the line of a place begins and ends: Home and End.
export function lineEdges(sheet: Sheet, { path, offset, side = 1 }: Position, environment: SlideEnvironment): { readonly start: PlacedPosition; readonly end: PlacedPosition } | undefined {
  const layout = layoutAt(sheet, path, environment), all = layout ? linesOf(layout) : [], here = all[lineWith(all, offset, side)];
  if (!here) return undefined;
  const { part: { start }, line } = here, end = lines.endOf(line);
  return { start: { path, offset: start + Math.ceil(line.start), side: 1 }, end: { path, offset: start + end.offset, side: end.side } };
}

// Where lines begin after one offset of a text and before another, for whoever has it read aloud line by line.
export const lineStarts = (sheet: Sheet, path: Path, from: number, to: number, environment: SlideEnvironment): number[] =>
  (layoutAt(sheet, path, environment)?.block.parts ?? []).flatMap(({ start, lines }) => lines.map((line) => start + Math.ceil(line.start))).filter((offset) => offset > from && offset < to);

// A line up or down, to the place nearest `x`, which the caller keeps while the arrow is pressed again; from the last line
// of a cell to the one below. Nothing if there is no such line.
export function moveLine(sheet: Sheet, { path, offset, side = 1 }: Position, direction: -1 | 1, environment: SlideEnvironment, x?: number): (PlacedPosition & { readonly x: number }) | undefined {
  const place = placeAt(sheet, path, environment), layout = place && textAt(place, sheet, environment), all = layout ? linesOf(layout) : [], index = lineWith(all, offset, side);
  const { fonts } = environment, here = all[index];
  if (!place || !here) return undefined;
  const goal = x ?? lines.caretAt(here.part.layout, offset - here.part.start, fonts, side).x;
  const next = (line: PlacedLine | undefined, own: Path) => {
    if (!line) return undefined;
    const { part, line: { top, height } } = line, found = lines.offsetAt(part.layout, goal, top + height / 2, fonts);
    return { path: own, offset: part.start + found.offset, side: found.side, x: goal };
  };
  const { drawing, cell } = place, within = next(all[index + direction], path);
  if (within || !cell || drawing.type !== 'table') return within;
  const other = cellBeyond(drawing, cell, direction), beyond = other && textAt({ ...place, cell: other }, sheet, environment);
  return beyond && next(linesOf(beyond).at(direction > 0 ? 0 : -1), textPath(path.slice(0, -6), other));
}

// The cell above or below one, which may cover several rows and columns.
function cellBeyond({ table: { rows } }: TableFrame, { row, column }: NonNullable<TextPlace['cell']>, direction: -1 | 1): TextPlace['cell'] {
  const target = direction > 0 ? row + (rows[row]?.cells[column]?.rowSpan ?? 1) : row - 1;
  for (let up = target; up >= 0 && rows[target]; up--) {
    const found = rows[up]!.cells.findIndex(({ merged, rowSpan = 1, columnSpan = 1 }, at) => !merged && at <= column && column < at + columnSpan && target < up + rowSpan);
    if (found >= 0) return { row: up, column: found };
  }
  return undefined;
}
