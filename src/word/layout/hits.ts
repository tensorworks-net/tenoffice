// What is under a point of a page besides text: drawings, and the lines of tables, which can be dragged. And where
// drawings and comments are, to draw handles and balloons at.
import type { Path } from '../../core/document/op.ts';
import { hitTest } from '../../core/drawing/paint/hit.ts';
import { invertMatrix, transformPoint, type Matrix } from '../../core/paint/scene.ts';
import { embeds, type RichText } from '../../core/text/text.ts';
import type { Table, WordEmbed } from '../model.ts';
import { areasOf, drawingsOf, tablesOf, type DrawingArea, type TableArea } from './areas.ts';
import type { WordLayout } from './layout.ts';
import { selectionRects, type PlacedRects } from './positions.ts';

const NEAR = 3; // points from a line that still count as on it

// The drawing in front at a point. One in a group comes with the path through its group. A shape without a fill is only
// hit on its line and its text.
export function drawingAt(layout: WordLayout, page: number, x: number, y: number): DrawingArea | undefined {
  return [...drawingsOn(layout, page)].findLast(({ area, frame, drawing }) => drawing.type !== 'group'
    && hitTest([{ ...drawing, frame }], ...transformPoint(invertMatrix(area.matrix), x, y), layout.context.environment, NEAR).length > 0);
}

export function* drawingsOn(layout: WordLayout, page: number): Generator<DrawingArea> {
  const laid = layout.pageAt(page);
  if (laid) for (const area of areasOf(layout.context, laid)) yield* drawingsOf(layout.context, laid, area);
}

export interface TableHit {
  readonly path: Path;                     // of the table
  readonly column?: number;                // the edge of a column: 0 is before the first
  readonly row?: number;                   // the lower edge of a row
  readonly matrix: Matrix;                 // from the table's corner to the page
}

export function tableEdgeAt(layout: WordLayout, page: number, x: number, y: number, near = NEAR): TableHit | undefined {
  return [...tablesOn(layout, page)].reverse().map((area) => edgeIn(area, x, y, near)).find((hit) => hit !== undefined);
}

export function* tablesOn(layout: WordLayout, page: number): Generator<TableArea> {
  const laid = layout.pageAt(page);
  if (laid) for (const area of areasOf(layout.context, laid)) yield* tablesOf(area);
}

function edgeIn({ table, path, matrix }: TableArea, x: number, y: number, near: number): TableHit | undefined {
  const [left, top] = transformPoint(invertMatrix(matrix), x, y), { grid: { edges, cells }, rows, width, height, format } = table;
  if (left < -near || left > width + near || top < -near || top > height + near) return undefined;
  const row = rows.find((candidate) => top >= candidate.y && top <= candidate.y + candidate.height);
  const across = format.props.rtl ? width - left : left, column = edges.findIndex((edge) => Math.abs(edge - across) <= near);
  // Not where a cell reaches over the edge.
  if (row && column >= 0 && !cells[row.row]!.some((cell) => cell.column < column
    && cell.column + cell.span > column)) return { path, column, matrix };
  const above = rows.find((candidate) => Math.abs(candidate.y + candidate.height - top) <= near);
  return above && { path, row: above.row, matrix };
}

// ---- comments ----

export interface CommentAnchor {
  readonly id: string;
  readonly path: Path;                     // the text the comment is on
  readonly from: number;
  readonly to: number;
}

const anchors = new WeakMap<RichText, readonly CommentAnchor[]>();

// What the comments in the body are on, in order. A comment on nothing has an empty range.
export function commentAnchors({ document: { body } }: WordLayout): readonly CommentAnchor[] {
  let found = anchors.get(body);
  if (!found) anchors.set(body, (found = [...findComments(body, ['body'])]));
  return found;
}

function* findComments(text: RichText, path: Path): Generator<CommentAnchor> {
  const open = new Map<string, number>();
  for (const { offset, embed: any } of embeds(text)) {
    const embed = any as WordEmbed;
    if (embed.type === 'commentStart') open.set(embed.id, offset);
    else if (embed.type === 'commentEnd') yield { id: embed.id, path, from: open.get(embed.id) ?? offset, to: offset };
    else if (embed.type === 'table') {
      for (const [r, { cells }] of (embed as Table).rows.entries()) for (const [c,
        { content }] of cells.entries()) yield* findComments(content, [...path, offset, 'rows', r, 'cells', c, 'content']);
    }
  }
}

export const commentRects = (layout: WordLayout, { path, from, to }: CommentAnchor): PlacedRects[] =>
  selectionRects(layout, path, from, Math.max(to, from + 1));
