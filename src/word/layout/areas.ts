// The texts on a page and where each is: columns of the body, cells, headers, notes, frames, text in shapes. With them
// go paths, which say where in the document a text is. Everything that finds its way between points on a page and
// positions in the document (positions.ts, hits.ts) starts from these.
import type { Path } from '../../core/document/op.ts';
import { frameInParent, frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import { textBox } from '../../core/drawing/paint/text.ts';
import { IDENTITY, multiply, translation, type Matrix, type Rect } from '../../core/paint/scene.ts';
import { blockStarts } from '../../core/text/text.ts';
import type { InlineDrawing } from '../model.ts';
import type { Context } from './context.ts';
import { drawingInLine } from './objects.ts';
import { framed, shapeText, type Size } from './shapes.ts';
import { cellMatrix } from './tables.ts';
import type { FloatFragment, LaidPage, StoryFragment, TableFragment } from './types.ts';
import { inBlock } from './within.ts';

export interface TextArea {
  readonly kind: 'body' | 'header' | 'footer' | 'note' | 'cell' | 'frame' | 'shape';
  readonly path: Path;                     // of the text. Boxes that are linked share that of the first,
  readonly part?: number;                  // and this is which of them it is
  readonly fragment: StoryFragment;        // the part of it that is here
  readonly matrix: Matrix;                 // from the fragment's top left to the page
  readonly box: Rect;                      // what belongs to it when it is clicked, seen from there
  readonly parent?: TextArea;
}

export interface DrawingArea {
  readonly path: Path;                     // of the drawing itself: [… 'drawing'], or a child of it in a group
  readonly drawing: Drawing;
  readonly frame: Frame;                   // in the text it is anchored in, whatever groups it is in
  readonly matrix: Matrix;                 // from its own box, 0, 0 to its size, to the page
  readonly area: TextArea;                 // the text it is anchored in
  readonly offset: number;                 // where in that
  readonly inline: boolean;
}

export interface TableArea {
  readonly path: Path;
  readonly table: TableFragment;
  readonly matrix: Matrix;
}

// All texts on a page, those further back first, each before the ones inside it.
export function* areasOf(context: Context, page: LaidPage): Generator<TextArea> {
  for (const area of rootsOf(context, page)) yield* inside(context, page, area);
}

function* inside(context: Context, page: LaidPage, area: TextArea): Generator<TextArea> {
  yield area;
  for (const child of childrenOf(context, page, area)) yield* inside(context, page, child);
}

// Those that are in no other.
export function* rootsOf(context: Context, page: LaidPage): Generator<TextArea> {
  const { header, footer, body, bands, notes, turn = IDENTITY } = page, whole = ({ width, height }: Size): Rect =>
    ({ x: 0, y: 0, width, height });
  for (const [kind, part] of [['header', header], ['footer', footer]] as const) {
    if (part) yield { kind, path: ['headers', part.id], fragment: part.content,
      matrix: translation(part.content.x, part.content.y), box: whole(part.content) };
  }
  for (const [i, { columns }] of bands.entries()) {
    const last = i === bands.length - 1, { body: text } = context.document;
    for (const own of columns) {
      // A page that an edit elsewhere has not changed is kept as it was, with the text as it was then: only the number of its first
      // block is right. Offsets in what is before it are those in the text of today.
      const column = own.text === text ? own : { ...own, text };
      const height = last ? Math.max(body.y + body.height - column.y, column.height) : column.height;
      yield { kind: 'body', path: ['body'], fragment: column, matrix: multiply(turn, translation(column.x, column.y)),
        box: { x: 0, y: 0, width: column.width, height } };
    }
  }
  const starts = notes.length ? blockStarts(context.document.body) : undefined;
  for (const { place: { block, path }, content } of notes) {
    yield { kind: 'note', path: ['body', ...inBlock(starts![block]!, path), 'content'], fragment: content,
      matrix: multiply(turn, translation(content.x, content.y)), box: whole(content) };
  }
}

// The texts right inside another: its cells, frames, and those of its shapes.
function* childrenOf(context: Context, page: LaidPage, area: TextArea): Generator<TextArea> {
  for (const table of tablesOf(area)) yield* cellsOf(table, area);
  for (const float of area.fragment.floats) if (float.content) yield frameArea(float, float.content, area);
  for (const place of drawingsOf(context, page, area)) {
    const text = shapeArea(context, page, place);
    if (text) yield text;
  }
}

// The text in a drawing, if it is a shape with one.
export function shapeArea(context: Context, page: LaidPage, { drawing, path, frame, area }: DrawingArea): TextArea | undefined {
  if (drawing.type !== 'shape') return undefined;
  const room = textBox(drawing, frame, context.environment), text = shapeText(context, drawing, room, page.facts);
  if (!text) return undefined;
  const { content } = text, turned = text.matrix[0] === 0, matrix = multiply(area.matrix, multiply(room.matrix, text.matrix));
  const boxes = context.source.linked(drawing), part = boxes.findIndex(({ shape }) => shape === drawing);
  return {
    kind: 'shape', path: [...(boxes[0]?.path ?? path), 'text'], ...(boxes.length && { part }), fragment: content, parent: area,
    matrix: multiply(matrix, translation(content.x, content.y)),
    box: { x: -content.x, y: -content.y, width: turned ? room.height : room.width, height: turned ? room.width : room.height },
  };
}

export const frameArea = ({ x, y, width, height }: FloatFragment, content: StoryFragment, area: TextArea): TextArea => ({
  kind: 'frame', path: area.path, fragment: content, matrix: multiply(area.matrix, translation(x + content.x, y + content.y)),
  box: { x: 0, y: 0, width, height }, parent: area,
});

export function* tablesOf({ fragment, path, matrix }: TextArea): Generator<TableArea> {
  const starts = blockStarts(fragment.text);
  for (const [i, block] of fragment.blocks.entries()) {
    if (block.type === 'table') yield { path: [...path, starts[fragment.from.block + i]!], table: block,
      matrix: multiply(matrix, translation(block.x, block.y)) };
  }
}

export function* cellsOf({ table, path, matrix }: TableArea, parent: TextArea): Generator<TextArea> {
  for (const row of table.rows) {
    for (const cell of row.cells) {
      const { content, turn, width, height } = cell;
      yield {
        kind: 'cell', path: [...path, 'rows', cell.row, 'cells', cell.cell, 'content'], fragment: content, parent,
        matrix: multiply(matrix, multiply(translation(cell.x, cell.y), multiply(cellMatrix(cell), translation(content.x, content.y)))),
        box: { x: -content.x, y: -content.y, width: turn ? height : width, height: turn ? width : height },
      };
    }
  }
}

// The drawings of a text, those in groups after their group.
export function* drawingsOf(context: Context, page: LaidPage, area: TextArea): Generator<DrawingArea> {
  const { fragment, path } = area, starts = blockStarts(fragment.text);
  const all = ({ drawing }: InlineDrawing, offset: number, box: Rect, inline: boolean): Generator<DrawingArea> =>
    nested({ path: [...path, offset, 'drawing'], drawing, frame: framed(drawing, box), area, offset, inline });
  const floating = function* (behind: boolean): Generator<DrawingArea> {
    const wanted = (float: FloatFragment): boolean => float.drawing !== undefined && (float.behind === true) === behind;
    for (const float of fragment.floats.filter(wanted).toSorted((a, b) => a.z - b.z)) {
      yield* all(float.drawing!, starts[fragment.from.block + float.block]! + float.offset, float, false);
    }
  };
  yield* floating(true);
  for (const [i, block] of fragment.blocks.entries()) {
    if (block.type !== 'paragraph') continue;
    const { lines } = block.layout, top = block.y + block.textTop - lines[block.first]!.top;
    for (const line of lines.slice(block.first, block.last)) {
      for (const { kind, embed, start, x, y, width, height } of line.fragments) {
        if (kind !== 'object' || embed?.type !== 'drawing') continue;
        const box = drawingInLine(context, embed as InlineDrawing, { x: block.x + x, y: top + line.top + y, width, height }, page.facts);
        yield* all(embed as InlineDrawing, starts[fragment.from.block + i]! + start, box, true);
      }
    }
  }
  yield* floating(false);
}

function* nested(place: Omit<DrawingArea, 'matrix'>): Generator<DrawingArea> {
  const { drawing, frame, path, area } = place;
  yield { ...place, matrix: multiply(area.matrix, frameMatrix(frame)) };
  if (drawing.type !== 'group') return;
  for (const [i, child] of drawing.children.entries()) {
    if (child.frame) yield* nested({ ...place, path: [...path, 'children', i], drawing: child,
      frame: frameInParent(child.frame, { frame, inner: drawing.inner }) });
  }
}
