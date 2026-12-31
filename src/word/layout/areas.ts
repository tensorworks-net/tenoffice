// The texts on a page and where each is: columns of the body, cells, headers, notes, frames, text in shapes. With them
// go paths, which say where in the document a text is. Everything that finds its way between points on a page and
// positions in the document (positions.ts, hits.ts) starts from these.
import { samePath, type Path } from '../../core/document/op.ts';
import { frameInParent, frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import { IDENTITY, multiply, translation, type Matrix, type Rect } from '../../core/paint/scene.ts';
import { blockStarts } from '../../core/text/text.ts';
import type { InlineDrawing } from '../model.ts';
import type { Context } from './context.ts';
import { drawingInLine } from './objects.ts';
import { framed, shapeTexts, type Size } from './shapes.ts';
import { cellMatrix } from './tables.ts';
import { turnMatrix, uprightFrame, type Turn } from './turn.ts';
import { START, type FloatFragment, type LaidPage, type ParagraphFragment, type StoryFragment, type TableFragment } from './types.ts';
import { inBlock } from './within.ts';

export interface TextArea {
  readonly kind: 'body' | 'header' | 'footer' | 'note' | 'cell' | 'frame' | 'shape' | 'chart';
  readonly path: Path;                     // of the text. Boxes that are linked share that of the first,
  readonly part?: number;                  // and this is which of them it is
  readonly column?: number;                // within a text box, in reading order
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
  for (const table of tablesOf(area)) for (const cell of cellsOf(table, area)) {
    if (cell.fragment.columns) yield* cellColumns(cell);
    else yield cell;
  }
  for (const float of area.fragment.floats) if (float.content) yield frameArea(float, float.content, area);
  for (const place of drawingsOf(context, page, area)) yield* shapeAreas(context, page, place);
}

// The text in a drawing, if it is a shape with one.
export function shapeAreas(context: Context, page: LaidPage, { drawing, path, frame, area }: DrawingArea): TextArea[] {
  if (drawing.type !== 'shape' || !context.drawings) return [];
  const room = context.drawings.textBox(drawing, frame, context.environment);
  const texts = shapeTexts(context, drawing, room, page.facts);
  if (!texts.length) return [];
  const boxes = context.source.linked(drawing), part = boxes.findIndex(({ shape }) => shape === drawing);
  return texts.map(({ content, matrix, seen }, column) => ({
    kind: 'shape', path: [...(boxes[0]?.path ?? path), 'text'], ...(boxes.length && { part }), ...(texts.length > 1 && { column }), fragment: content, parent: area,
    matrix: multiply(multiply(area.matrix, multiply(room.matrix, matrix)), translation(content.x, content.y)),
    box: { x: seen.x - content.x, y: -content.y, width: seen.width, height: matrix[0] === 0 ? room.width : room.height },
  }));
}

// All places of a text on a page. The titles and labels of a chart are not among `areasOf`, for no click leads into them before they are
// selected: only who has such a path already asks for one.
export function* areasWith(context: Context, page: LaidPage, path: Path): Generator<TextArea> {
  const at = path.lastIndexOf('chart'), own = path.slice(0, at);
  for (const area of areasOf(context, page)) {
    if (at < 0) { if (samePath(area.path, path)) yield area; continue; }
    if (area.path.length >= at || !area.path.every((key, i) => key === path[i])) continue;
    for (const place of drawingsOf(context, page, area)) {
      const found = samePath(place.path, own) ? chartArea(context, place, path) : undefined;
      if (found) yield found;
    }
  }
}

function chartArea({ environment, source }: Context, { drawing, frame: { width, height }, matrix, area }: DrawingArea, path: Path): TextArea | undefined {
  const chart = drawing.type === 'chart' || drawing.type === 'object' ? drawing.chart : undefined, scene = chart && environment.chart?.(chart, width, height, environment);
  const { text, block, matrix: inside } = (scene && environment.chartText?.(chart, path.slice(path.lastIndexOf('chart') + 1), scene)) ?? {};
  if (!text || !block || !inside) return undefined;
  const story = source.story(text), blocks = block.parts.flatMap(({ index, layout, lines, x, y }): ParagraphFragment | [] => {
    const format = story.format(index), first = layout.lines.indexOf(lines[0]!), { top, height } = lines.at(-1)!;
    return format.kind === 'paragraph' ? { type: 'paragraph', format, layout, first, last: first + lines.length, begins: first === 0, textTop: lines[0]!.top, x, y, width: block.width, height: top + height } : [];
  });
  return {
    kind: 'chart', path, parent: area, matrix: multiply(matrix, block.transform ? multiply(inside, block.transform) : inside), box: { x: 0, y: 0, width: block.width, height: block.height },
    fragment: { text, from: START, blocks, floats: [], x: 0, y: 0, width: block.width, height: block.height },
  };
}

export const frameArea = ({ x, y, width, height, turn }: FloatFragment, content: StoryFragment, area: TextArea): TextArea => ({
  kind: 'frame', path: area.path, fragment: content, parent: area,
  matrix: multiply(area.matrix, multiply(translation(x, y), multiply(turnMatrix(turn, width, height), translation(content.x, content.y)))),
  box: { x: 0, y: 0, width: turn ? height : width, height: turn ? width : height },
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

// A section in a table cell has its own columns. The cell itself owns the outer margins and the room below the text.
export function* cellColumns(cell: TextArea): Generator<TextArea> {
  const { matrix, box, fragment: { columns = [] } } = cell;
  for (const [column, fragment] of columns.entries()) {
    const before = columns[column - 1], after = columns[column + 1];
    const start = before ? (before.x + before.width + fragment.x) / 2 : box.x;
    const end = after ? (fragment.x + fragment.width + after.x) / 2 : box.x + box.width;
    yield { kind: 'cell', parent: cell, path: cell.path, column, fragment, matrix: multiply(matrix, translation(fragment.x, fragment.y)),
      box: { x: start - fragment.x, y: box.y - fragment.y, width: end - start, height: box.height } };
  }
}

// The drawings of a text, those in groups after their group.
export function* drawingsOf(context: Context, page: LaidPage, area: TextArea): Generator<DrawingArea> {
  const { fragment, path } = area, starts = blockStarts(fragment.text);
  const all = ({ drawing }: InlineDrawing, offset: number, box: Rect, inline: boolean, turn: Turn | undefined): Generator<DrawingArea> =>
    nested({ path: [...path, offset, 'drawing'], drawing, frame: turn ? uprightFrame(turn, framed(drawing, box)) : framed(drawing, box), area, offset, inline });
  const floating = function* (behind: boolean): Generator<DrawingArea> {
    const wanted = (float: FloatFragment): boolean => float.drawing !== undefined && (float.behind === true) === behind;
    for (const float of fragment.floats.filter(wanted).toSorted((a, b) => a.z - b.z)) {
      yield* all(float.drawing!, starts[fragment.from.block + float.block]! + float.offset, float, false, float.turn);
    }
  };
  yield* floating(true);
  for (const [i, block] of fragment.blocks.entries()) {
    if (block.type !== 'paragraph') continue;
    const { layout: { lines }, format: { turn } } = block, top = block.y + block.textTop - lines[block.first]!.top;
    for (const line of lines.slice(block.first, block.last)) {
      for (const { kind, embed, start, x, y, width, height } of line.fragments) {
        if (kind !== 'object' || embed?.type !== 'drawing') continue;
        const box = drawingInLine(context, embed as InlineDrawing, { x: block.x + x, y: top + line.top + y, width, height }, page.facts, turn);
        yield* all(embed as InlineDrawing, starts[fragment.from.block + i]! + start, box, true, (embed as InlineDrawing).rule ? undefined : turn);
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
