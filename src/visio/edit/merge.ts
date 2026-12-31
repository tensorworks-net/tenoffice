// Visio's shape operations work in page coordinates. A group's members
// are separate operands. Several geometry sections on one shape, on the
// other hand, make a single even-odd fill.
import type { Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { cutOutlines, enclosedAreas } from '../../core/drawing/edit/merge/cut.ts';
import { outlinesBeside } from '../../core/drawing/edit/merge/offset.ts';
import { mergeOutlines, type Merging as AreaOperation } from '../../core/drawing/edit/merge/outlines.ts';
import { distance, pathOf, subpaths, type Point } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { PathData } from '../../core/paint/scene.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { filledArea, outlinesOf, type Outline } from '../resolve/geometry.ts';
import { boardOf, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { isContainer } from '../resolve/relations.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { contentsAt, isLocked, newId, nothing, pickedIn, plain, selectShapes, type ShapeSelection } from './context.ts';
import { pointInDrawing } from './frames.ts';
import { newLine, outlinedShape, type Contour } from './make.ts';
import { joined } from './join.ts';
import { applyLook, copyLook } from './painter.ts';
import { deleteShapes, stylesIn, type Made } from './shapes.ts';

export type Merging = AreaOperation | 'join' | 'trim';
type Merged = Made & { readonly tooMuch?: true };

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

// Undefined if it would take too long. `narrow`: Visio makes no pieces that are narrower than this.
function merged(figures: Figure[], page: PageSize, how: Merging, narrow: number): Contour[][] | undefined {
  if (how === 'union' || how === 'intersect' || how === 'subtract') {
    const areas = figures.map(({ view, outlines }) => {
      const inside = boardOf(view) ? outlines.flatMap(({ path, filled }) => filled ? path : []) : filledArea(outlines);
      return inside.length ? [transformPath(inside, matrixOnPage(view, page))] : [];
    });
    return mergeOutlines(areas, how, 'evenodd')?.map((path) => [area(path)]);
  }
  const paths = figures.flatMap((figure) => contoursOf(figure, page));
  // Every place that lines close in, those of no area and holes among them.
  if (how === 'fragment') return enclosedAreas(paths.map(({ path }) => path), narrow)?.map((path) => [area(path)]);
  if (how === 'trim') {
    const pieces = cutOutlines(paths.map(({ path, ellipse = false }) => ({ path, isRound: ellipse })), narrow);
    return pieces?.map(({ path, outline, isWhole }) => [isWhole && paths[outline]!.ellipse ? { ...paths[outline]!, filled: true, lined: true } : area(path)]);
  }
  // Keep the original paths. Their overlap is a hole by the fill rule,
  // and their lines still run through it.
  const result = how === 'join' ? joined(paths) : paths;
  return result.length ? [result] : [];
}

const area = (path: PathData): Contour => ({ path, filled: path.at(-1)?.[0] === 'Z', lined: true });

// The first shape selected supplies the look and, except for pieces,
// the text. A selection without a result leaves the drawing alone.
export function mergeShapes(drawing: VisioDocument, selection: ShapeSelection, how: Merging): Merged {
  const taken = take(drawing, selection), isCut = how === 'fragment' || how === 'trim';
  if (!taken || (taken.parts.length < 2 && !isCut)) return { ...nothing(selection), ids: [] };
  const { page, size, parts } = taken, figures = parts.flatMap(({ figures }) => figures);
  const sides = parts.flatMap(({ view }) => [view.number('Width'), view.number('Height')]).map((side) => Math.abs(side) * size.scale).filter((side) => side > 1e-6);
  const outlines = merged(figures, size, how, Math.min(...sides) / 10_000);
  if (!outlines) return { ...nothing(selection), ids: [], tooMuch: true };
  // Where nothing meets, the pieces are the shapes that were there.
  if (!outlines.length || (isCut && outlines.length === 1 && parts.length === 1)) return { ...nothing(selection), ids: [] };
  if (how === 'trim' && outlines.length === figures.reduce((sum, figure) => sum + contoursOf(figure, size).reduce((all, { path }) => all + subpaths(path).length, 0), 0)) return { ...nothing(selection), ids: [] };
  return put(drawing, page, size, parts, outlines, !isCut, true);
}

// The lines that run beside each outline at a distance, in points on the page: one on either side, if there is room for it.
// The shapes stay as they are.
export function offsetShapes(drawing: VisioDocument, selection: ShapeSelection, by: number): Merged {
  const taken = take(drawing, selection, true), made: Contour[][] = [];
  if (!taken || !(by > 0)) return { ...nothing(selection), ids: [] };
  const { page, size, parts } = taken;
  for (const contour of parts.flatMap(({ figures }) => figures.flatMap((figure) => contoursOf(figure, size)))) {
    const round = contour.ellipse && circle(contour.path);
    if (round) {
      for (const radius of [round.radius + by, round.radius - by]) {
        const [x, y] = round.middle, share = radius / round.radius;
        if (share > 1e-3) made.push([{ ...area(transformPath(contour.path, [share, 0, 0, share, x - x * share, y - y * share])), ellipse: true }]);
      }
      continue;
    }
    const beside = outlinesBeside(contour.path, by);
    if (!beside) return { ...nothing(selection), ids: [], tooMuch: true };
    for (const path of beside) made.push(subpaths(path).map((part) => area(pathOf(part))));
  }
  return made.length ? put(drawing, page, size, parts, made, false, false) : { ...nothing(selection), ids: [] };
}

function circle(path: PathData): { readonly middle: Point; readonly radius: number } | undefined {
  const at = subpaths(path)[0]?.segments.map(([start]) => start!), [a, b, c] = at ?? [];
  if (at?.length !== 4 || !a || !b || !c) return undefined;
  const middle: Point = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], radius = distance(a, middle);
  return radius && Math.abs(distance(b, middle) - radius) < 1e-4 * radius ? { middle, radius } : undefined;
}

interface Part {
  readonly path: Path;
  readonly view: SheetView;
  readonly figures: readonly Figure[];
  readonly at: number;
}

// What of a selection has outlines, in the order in which it was selected. A locked shape is only taken if it stays.
function take(drawing: VisioDocument, selection: ShapeSelection, stays = false): { readonly page: Path; readonly size: PageSize; readonly parts: readonly Part[] } | undefined {
  const all = pickedIn(drawing, selection), page: Path | undefined = all[0]?.path.slice(0, 2), contents = page && contentsAt(drawing, page);
  if (!page || !contents) return undefined;
  const size = sizeOf(drawing, contents), order = new Map(selection.shapes.map(({ path }, i) => [path.join('/'), i]));
  const parts = all.filter(({ path, view }) => path[0] === page[0] && path[1] === page[1] && (stays || !isLocked(view, 'Delete')) && !isContainer(view))
    .map(({ path, view }) => ({ path, view, figures: figuresOf(view, size), at: order.get(path.join('/'))! }))
    .filter(({ figures }) => figures.length).sort((a, b) => a.at - b.at);
  return parts.length ? { page, size, parts } : undefined;
}

// New shapes on top of all others. One that is a single straight line is a line with two ends.
function put(drawing: VisioDocument, page: Path, size: PageSize, parts: readonly Part[], outlines: readonly (readonly Contour[])[], hasText: boolean, isInstead: boolean): Made {
  const contents = contentsAt(drawing, page)!, first = parts[0]!.view, draft = new Draft(drawing), styles = stylesIn(draft), start = Number(newId(contents)), front = contents.shapes.length, list = [...page, 'shapes'];
  const shapes = outlines.map((paths, i) => {
    const id = String(start + i), [from, to, more] = paths[0]!.path, isStraight = !hasText && paths.length === 1 && !more && from?.[0] === 'M' && to?.[0] === 'L';
    return isStraight ? lineBetween(id, [from[1], from[2]], [to[1], to[2]], size, styles) : outlinedShape(id, paths, size, styles);
  });
  // There can be thousands of them. One of each kind gets the look, and the others are made like it.
  const samples = [...new Set([shapes.find((shape) => !isEnded(shape)), shapes.find(isEnded)])].filter((shape) => shape !== undefined), places = samples.map((_, i) => [...list, front + i]);
  draft.insert(list, front, samples);
  draft.add(applyLook(draft.document, selectShapes(...places), copyLook(first)).ops);
  const looks = contentsAt(draft.document, page)!.shapes.slice(front);
  draft.remove(list, front, samples.length);
  draft.insert(list, front, shapes.map((shape, i) => {
    const look = looks.find((one) => isEnded(one) === isEnded(shape))!, own = Object.entries(shape.cells).filter(([name]) => !isEnded(shape) || /^(?:Begin|End)[XY]$/.test(name));
    return {
      ...look, id: shape.id, cells: { ...look.cells, ...Object.fromEntries(own), ...(!isEnded(shape) && { Rounding: plain(0) }) }, // it is in the outline now
      sections: { ...Object.fromEntries(Object.entries(look.sections).filter(([name]) => !name.startsWith('Geometry'))), ...shape.sections }, ...(!i && hasText && first.text && { text: first.text }),
    };
  }));
  if (isInstead) draft.add(deleteShapes(draft.document, selectShapes(...parts.map(({ path }) => path))).ops);
  const after = new Map(contentsAt(draft.document, page)!.shapes.map(({ id }, i) => [id, i])), ids = shapes.map(({ id }) => id);
  return { ops: draft.ops, selection: selectShapes(...ids.flatMap((id) => { const at = after.get(id); return at === undefined ? [] : [[...list, at]]; })), ids };
}

const isEnded = ({ cells }: VisioShape): boolean => !!cells['BeginX'];

function lineBetween(id: string, from: Point, to: Point, page: PageSize, styles: (id: string) => string): VisioShape {
  const line = newLine(id, { from, to }, styles), [begin, end] = [pointInDrawing(from, page), pointInDrawing(to, page)];
  return { ...line, cells: { ...line.cells, BeginX: plain(begin.x), BeginY: plain(begin.y), EndX: plain(end.x), EndY: plain(end.y) } };
}
