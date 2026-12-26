// Between places in the text of a shape that is laid out and points on what the shape is in: the caret, what is selected, the nearest
// letter, the lines. `side` says which is meant where a line ends and the next begins at the same offset.
import type { Fonts } from '../../fonts/fonts.ts';
import { transformPoint, type Matrix, type Rect } from '../../paint/scene.ts';
import * as lines from '../../text/layout.ts';
import { intoText, type TextLayout } from './text.ts';

type PlacedText = Pick<TextLayout, 'block' | 'matrix'>; // in a shape, or in a chart

type Side = -1 | 1;
export interface PlacedOffset {
  readonly offset: number;
  readonly side: Side;
}

// A caret as a line from its top to its bottom: slanted in a shape that is turned.
export interface TextCaret {
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
  readonly rtl?: boolean;
}

export function caretIn({ block, matrix }: PlacedText, offset: number, fonts: Fonts, side: Side = 1): TextCaret | undefined {
  const caret = lines.blockCaretAt(block, offset, fonts, side);
  if (!caret) return undefined;
  const { x, y, width, height, rtl } = caret;
  return { from: transformPoint(matrix, x, y), to: transformPoint(matrix, x + width, y + height), ...(rtl && { rtl }) };
}

// The place nearest to a point, wherever that is.
export const offsetIn = (layout: PlacedText, x: number, y: number, fonts: Fonts): PlacedOffset => lines.blockOffsetAt(layout.block, ...transformPoint(intoText(layout), x, y), fonts);

// Rectangles in the text, and the matrix that takes them to what the shape is in.
export const selectedIn = ({ block, matrix }: PlacedText, from: number, to: number, fonts: Fonts): { readonly rects: readonly Rect[]; readonly matrix: Matrix } =>
  ({ rects: lines.blockSelectionRects(block, from, to, fonts), matrix });

// ---- lines ----

interface PlacedLine {
  readonly part: lines.BlockPart;
  readonly line: lines.Line;
}
const linesOf = ({ block }: PlacedText): PlacedLine[] => block.parts.flatMap((part) => part.lines.map((line) => ({ part, line })));
const lineWith = (all: readonly PlacedLine[], offset: number, side: Side): number => all.findIndex(({ part: { start, layout }, line }) =>
  offset >= start && offset <= start + layout.lines.at(-1)!.end && layout.lines[lines.lineAt(layout, offset - start, side)] === line);

// Home and End.
export function lineEdgesIn(layout: PlacedText, offset: number, side: Side = 1): { readonly start: PlacedOffset; readonly end: PlacedOffset } | undefined {
  const all = linesOf(layout), here = all[lineWith(all, offset, side)];
  if (!here) return undefined;
  const { part: { start }, line } = here, end = lines.endOf(line);
  return { start: { offset: start + Math.ceil(line.start), side: 1 }, end: { offset: start + end.offset, side: end.side } };
}

// Where lines begin after one offset and before another, for whoever has it read aloud line by line.
export const lineStartsIn = ({ block: { parts } }: PlacedText, from: number, to: number): number[] =>
  parts.flatMap(({ start, lines }) => lines.map((line) => start + Math.ceil(line.start))).filter((offset) => offset > from && offset < to);

// A line up or down, to the place nearest `x`, which the caller keeps while the arrow is pressed again. Nothing if there is none.
export function besideLineIn(layout: PlacedText, offset: number, side: Side, direction: -1 | 1, fonts: Fonts, x?: number): (PlacedOffset & { readonly x: number }) | undefined {
  const all = linesOf(layout), index = lineWith(all, offset, side), here = all[index], next = here && all[index + direction];
  if (!next) return undefined;
  const goal = x ?? lines.caretAt(here.part.layout, offset - here.part.start, fonts, side).x, { part, line: { top, height } } = next;
  const found = lines.offsetAt(part.layout, goal, top + height / 2, fonts);
  return { offset: part.start + found.offset, side: found.side, x: goal };
}
