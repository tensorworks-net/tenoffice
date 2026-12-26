// What keys do to drawings that are selected in a Word document. All that is the same on slides and sheets is in core/drawing/edit, done
// by way of `inText`, for in a text a drawing hangs on an anchor or stands in the line. This is loaded when a document has drawings.
import { chain, get, type Edit } from '../../core/document/op.ts';
import { move } from '../../core/drawing/edit/arrange.ts';
import { nextDrawing, type Arrow, type StepOptions } from '../../core/drawing/edit/keys.ts';
import { remove } from '../../core/drawing/edit/lists.ts';
import { drawingAt, isLocked, type DrawingSelection, type Place } from '../../core/drawing/edit/places.ts';
import { pressDrawings, turnDrawings } from '../../core/drawing/edit/press.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { invertMatrix, transformPoint } from '../../core/paint/scene.ts';
import { caret as caretAt, paragraphEnd, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { isBefore, type Input, type KeyPress, type Press } from '../../core/text/edit/input/index.ts';
import { EMPTY_TEXT, type RichText } from '../../core/text/text.ts';
import { deleteDrawings, drawingPaths, inText, setAnchor } from '../edit/drawings.ts';
import { doInput } from '../edit/input.ts';
import type { WordLayout } from '../layout/layout.ts';
import { enterShape } from '../layout/positions.ts';
import type { AnchorPosition, InlineDrawing, WordDocument } from '../model.ts';
import { areaOf } from './moving.ts';
import { onText, textAt, type WordSelection } from './selection.ts';

// To the end of what is written in a shape, or to its first letter if nothing is yet. Boxes that are linked have one text.
export function writeIn(layout: WordLayout, { drawings: [first] }: DrawingSelection): TextEdit | undefined {
  const { document } = layout, shape = first && drawingAt(document, first.path);
  if (shape?.type !== 'shape' || shape.connector || isLocked(shape, 'text')) return undefined;
  const path = enterShape(layout, first!.path)?.path ?? [...first!.path, 'text'], text = get(document, path) as RichText | undefined;
  return { ops: text ? [] : [{ path, set: EMPTY_TEXT }], selection: caretAt(path, text ? paragraphEnd(text, text.blocks.length - 1) : 0) };
}

type WordEdit = Edit<WordSelection>;
const going = (selection: WordSelection | undefined): WordEdit | undefined => selection && { ops: [], selection };

// The first one after the caret, or of all.
export function firstDrawing(document: WordDocument, { focus }: TextSelection): DrawingSelection | undefined {
  const all = drawingPaths(document), next = all.find((path) => isBefore(focus, { path: path.slice(0, -2), offset: path.at(-2) as number }));
  return next ? { drawings: [{ path: next }] } : nextDrawing(document, undefined, all);
}

// Out of the text of a shape or a chart: that is selected.
export function shapeAround({ focus: { path } }: TextSelection): DrawingSelection | undefined {
  const at = path.lastIndexOf('drawing'), text = path.findIndex((key, i) => i > at && (key === 'text' || key === 'chart'));
  return at < 0 || text < 0 ? undefined : { drawings: [{ path: path.slice(0, text) }] };
}

export function pressDrawing(layout: WordLayout, selection: DrawingSelection, press: Press): WordEdit | undefined {
  const { document } = layout;
  switch (press.does) {
    case 'delete': return deleteDrawing(document, selection);
    case 'enter': return writeIn(layout, selection);
    case 'drawings': return going(nextDrawing(document, selection, drawingPaths(document)));
    case 'all': return going({ drawings: drawingPaths(document).map((path) => ({ path })) });
  }
  const edit = pressDrawings(document, selection, press, { all: drawingPaths(document), nudge: (direction, how) => nudgeDrawing(layout, selection, direction, how) });
  if (edit) return edit.ops.length ? inText(document, selection, () => edit) : edit;
  return press.does === 'escape' ? going(textAt(selection)) : press.does === 'edit' ? writeIn(layout, selection) : undefined;
}

// Alt and the arrows.
export function turnDrawing(document: WordDocument, selection: DrawingSelection, event: KeyPress): WordEdit | undefined {
  const edit = turnDrawings(document, selection, event);
  return edit && inText(document, selection, () => edit);
}

export function inputDrawing(layout: WordLayout, selection: DrawingSelection, input: Input): WordEdit | undefined {
  switch (input.does) {
    case 'enter': case 'lineBreak': return pressDrawing(layout, selection, { does: 'edit' });
    case 'delete': case 'cut': return deleteDrawing(layout.document, selection);
    default: return onText((document, text) => doInput(document, text, input), true)(layout.document, selection);
  }
}

// Of a group only what is selected in it.
export function deleteDrawing(document: WordDocument, selection: DrawingSelection): WordEdit | undefined {
  const isWhole = selection.drawings.some(({ path }) => path.at(-1) === 'drawing'), { ops } = isWhole ? { ops: [] } : inText(document, selection, remove);
  return ops.length ? { ops, selection: textAt(selection) } : deleteDrawings(document, selection);
}

// ---- moving ----

const isFree = ({ offset, align, percent }: AnchorPosition): boolean => offset !== undefined || (align === undefined && percent === undefined);
const isInGroup = ({ path }: Place): boolean => path.at(-1) !== 'drawing';

// Moves drawings on their page: those in a group within it, others by their anchors, but for those that stand in the line. One that is in
// the middle of the page, say, has no distance that could be changed: that is told from where it is seen.
export function moveDrawings(layout: WordLayout, selection: DrawingSelection, by: Point, page?: number): Edit<DrawingSelection> {
  const { document } = layout;
  if (selection.drawings.some(isInGroup)) return inText(document, selection, (document, selection) => move(document, selection, by));
  return chain(document, selection, ...selection.drawings.map((place) => (document: WordDocument): Edit<DrawingSelection> => {
    const area = areaOf(layout, place.path, page), { anchor } = get(document, place.path.slice(0, -1)) as InlineDrawing;
    if (!area || !anchor) return { ops: [], selection };
    const { matrix, frame: { width, height } } = area, middle = transformPoint(matrix, width / 2, height / 2), [a, b, c, d] = invertMatrix(area.area.matrix);
    const inside: Point = [a * by[0] + c * by[1], b * by[0] + d * by[1]]; // of a text that is turned
    const moved = (axis: 0 | 1, old: AnchorPosition, size: number): AnchorPosition =>
      (isFree(old) ? { ...old, offset: (old.offset ?? 0) + inside[axis] } : { relativeTo: 'page', offset: middle[axis] - size / 2 + by[axis] });
    const { ops } = setAnchor(document, { drawings: [place] }, { ...(by[0] && { x: moved(0, anchor.x, width) }), ...(by[1] && { y: moved(1, anchor.y, height) }) });
    return { ops, selection };
  }));
}

const STEP = 6;
const ARROWS: Readonly<Record<Arrow, Point>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function nudgeDrawing(layout: WordLayout, selection: DrawingSelection, direction: Arrow, { step = STEP }: StepOptions = {}): Edit<DrawingSelection> {
  const [x, y] = ARROWS[direction];
  return moveDrawings(layout, selection, [x * step, y * step]);
}
