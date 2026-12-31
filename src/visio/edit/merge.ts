// Visio's shape operations work in page coordinates. A group's members
// are separate operands. Several geometry sections on one shape, on the
// other hand, make a single even-odd fill.
import type { Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { mergeOutlines, type Merging as AreaOperation } from '../../core/drawing/edit/merge/outlines.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { PathData } from '../../core/paint/scene.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioDocument } from '../model.ts';
import { filledArea, outlinesOf, type Outline } from '../resolve/geometry.ts';
import { boardOf, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { isContainer } from '../resolve/relations.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, newId, nothing, pathTo, pickedIn, plain, putCell, selectShapes, type ShapeSelection } from './context.ts';
import { outlinedShape, type Contour } from './make.ts';
import { joined } from './join.ts';
import { applyLook, copyLook } from './painter.ts';
import { deleteShapes, stylesIn, type Made } from './shapes.ts';

export type Merging = AreaOperation | 'join';

interface Figure {
  readonly view: SheetView;
  readonly outlines: readonly Outline[];
}

function figuresOf(view: SheetView, page: PageSize): Figure[] {
  const outlines = outlinesOf(view, page.scale), figures = view.shapes.flatMap((one) => figuresOf(one, page));
  if (outlines.length || (!view.shapes.length && view.sections().some((name) => /^Geometry\d+$/.test(name)))) figures.unshift({ view, outlines });
  return figures;
}

function contoursOf({ view, outlines }: Figure, page: PageSize): Contour[] {
  const matrix = matrixOnPage(view, page);
  return outlines.map(({ path, lined, filled, section }) => {
    const rows = view.rows(section);
    const ellipse = rows.length === 1 && view.rowType(section, rows[0]!) === 'Ellipse';
    return { path: transformPath(path, matrix), lined, filled, ...(ellipse && { ellipse }) };
  });
}

function merged(figures: Figure[], page: PageSize, how: Merging): Contour[][] | undefined {
  if (how === 'combine' || how === 'join') {
    // Keep the original paths. Their overlap is a hole by the fill rule,
    // and their lines still run through it.
    const paths = figures.flatMap((figure) => contoursOf(figure, page));
    const result = how === 'join' ? joined(paths) : paths;
    return result.length ? [result] : [];
  }
  const areas = figures.map(({ view, outlines }) => {
    const inside = boardOf(view) ? outlines.flatMap(({ path, filled }) => filled ? path : []) : filledArea(outlines);
    return inside.length ? [transformPath(inside, matrixOnPage(view, page))] : [];
  });
  return mergeOutlines(areas, how, 'evenodd')?.map((path) => [{ path, filled: true, lined: true }]);
}

// The first shape selected supplies the look and, except for fragments,
// the text. A selection without a result leaves the drawing alone.
export function mergeShapes(drawing: VisioDocument, selection: ShapeSelection, how: Merging): Made & { readonly tooMuch?: true } {
  const none = { ...nothing(selection), ids: [] }, all = pickedIn(drawing, selection), page: Path | undefined = all[0]?.path.slice(0, 2), contents = page && contentsAt(drawing, page);
  if (!page || !contents) return none;
  const size = sizeOf(drawing, contents), order = new Map(selection.shapes.map(({ path }, i) => [path.join('/'), i]));
  const parts = all.filter(({ path, view }) => path[0] === page[0] && path[1] === page[1] && !isLocked(view, 'Delete') && !isContainer(view))
    .map(({ path, view }) => ({ path, view, figures: figuresOf(view, size), at: order.get(path.join('/'))! }))
    .filter(({ figures }) => figures.length).sort((a, b) => a.at - b.at);
  const [first] = parts;
  if (!first || (parts.length < 2 && how !== 'fragment')) return none;
  const outlines = merged(parts.flatMap(({ figures }) => figures), size, how);
  if (!outlines) return { ...none, tooMuch: true };
  if (!outlines.length || (outlines.length === 1 && parts.length === 1)) return none;

  const draft = new Draft(drawing), styles = stylesIn(draft), start = Number(newId(contents)), front = contents.shapes.length, list = [...page, 'shapes'];
  const made = outlines.map((paths, i) => outlinedShape(String(start + i), paths, size, styles));
  draft.insert(list, front, made);
  const placed = made.map((_, i) => [...list, front + i]);
  draft.add(applyLook(draft.document, selectShapes(...placed), copyLook(first.view)).ops);
  for (const path of placed) putCell(draft, path, placeOf('Rounding'), plain(0)); // in the outline now
  if (first.view.text && how !== 'fragment') draft.set([...placed[0]!, 'text'], first.view.text);
  draft.add(deleteShapes(draft.document, selectShapes(...parts.map(({ path }) => path))).ops);
  const ids = made.map(({ id }) => id);
  return { ops: draft.ops, selection: selectShapes(...ids.flatMap((id) => { const path = pathTo(draft.document, page, id); return path ? [path] : []; })), ids };
}
