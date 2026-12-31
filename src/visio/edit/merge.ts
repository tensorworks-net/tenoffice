// Shapes put together into others: one outline of all, what is in all of them, the first without the rest, or every piece into
// which they cut each other. Curves stay curves.
import type { Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { mergeOutlines, type Merging } from '../../core/drawing/edit/merge/outlines.ts';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { PathData } from '../../core/paint/scene.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { filledArea, outlinesOf } from '../resolve/geometry.ts';
import { boardOf, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { isContainer } from '../resolve/relations.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, newId, nothing, pathTo, pickedIn, plain, putCell, selectShapes, type ShapeSelection } from './context.ts';
import { setFrames } from './frames.ts';
import { newShape } from './make.ts';
import { applyLook, copyLook } from './painter.ts';
import { deleteShapes, stylesIn, type Made } from './shapes.ts';

export type { Merging };

// All that is filled in a shape, on the page.
function areaOf(view: SheetView, page: PageSize): PathData[] {
  const matrix = matrixOnPage(view, page), outlines = outlinesOf(view, page.scale);
  const inside = boardOf(view) ? outlines.flatMap(({ path, filled }) => filled ? path : []) : filledArea(outlines);
  const area = inside.length ? [transformPath(inside, matrix)] : [];
  return [...area, ...view.shapes.flatMap((one) => areaOf(one, page))];
}

// The one that was selected first gives the look, and its text unless there are several pieces. Lines and containers take no part.
// `tooMuch`: they are too intricate for it.
export function mergeShapes(drawing: VisioDocument, selection: ShapeSelection, how: Merging): Made & { readonly tooMuch?: true } {
  const none = { ...nothing(selection), ids: [] }, all = pickedIn(drawing, selection), page: Path | undefined = all[0]?.path.slice(0, 2), contents = page && contentsAt(drawing, page);
  if (!page || !contents) return none;
  const size = sizeOf(drawing, contents), key = (path: Path): string => path.join('/'), order = selection.shapes.map(({ path }) => key(path));
  const parts = all.filter(({ path, view }) => key(path.slice(0, 2)) === key(page) && !isLocked(view, 'Delete') && !isContainer(view)).map((one) => ({ ...one, area: areaOf(one.view, size) })).filter(({ area }) => area.length)
    .sort((a, b) => order.indexOf(key(a.path)) - order.indexOf(key(b.path))), [first] = parts;
  if (!first || (parts.length < 2 && how !== 'fragment')) return none;
  const outlines = mergeOutlines(parts.map(({ area }) => area), how, 'evenodd');
  if (!outlines) return { ...none, tooMuch: true };
  if (!outlines.length || (outlines.length === 1 && parts.length === 1)) return none;

  const draft = new Draft(drawing), styles = stylesIn(draft), start = Number(newId(contents)), { text } = first.view;
  // In front of all that they were behind of
  const front = Math.max(...parts.map(({ path }) => path[3] as number)) + 1, list = [...page, 'shapes'];
  const made = outlines.map((path, i) => {
    const { x, y, width, height } = outlineBounds(path), own = transformPath(path, [1, 0, 0, 1, -x, -y]);
    return { frame: { x, y, width, height }, shape: { ...newShape(String(start + i), { path: own, x, y, width, height }, styles), ...(text && outlines.length === 1 && { text }) } satisfies VisioShape };
  });
  draft.insert(list, front, made.map(({ shape }) => shape));
  const placed = made.map(({ shape, frame }, i) => ({ id: shape.id, path: [...list, front + i], frame }));
  setFrames(draft, placed.map(({ path, frame }) => ({ path, frame })));
  draft.add(applyLook(draft.document, selectShapes(...placed.map(({ path }) => path)), copyLook(first.view)).ops);
  // Round corners are in the outline now
  for (const { path } of placed) putCell(draft, path, placeOf('Rounding'), plain(0));
  draft.add(deleteShapes(draft.document, selectShapes(...parts.map(({ path }) => path))).ops);
  return { ops: draft.ops, selection: selectShapes(...placed.flatMap(({ id }) => { const path = pathTo(draft.document, page, id); return path ? [path] : []; })), ids: placed.map(({ id }) => id) };
}
