// What the commands on drawings have in common: which shapes are selected, and how to change one of their cells the way
// Visio does it. Lengths and places that commands take and give are points from the top left of the page, as everywhere in
// this library; in the cells they are inches from the lower left.
import type { Edit, Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import { PLACE } from '../../core/edit/shapes/selection.ts';
import { listOf, objectOf } from '../../core/edit/shapes/shape.ts';
import { get } from '../../core/document/op.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { rounded } from '../formula/value.ts';
import type { Cell, Contents, VisioDocument, VisioShape } from '../model.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';

// Selected shapes by where they stand: ['pages', 0, 'shapes', 3], in a group followed by 'shapes', 1.
export interface ShapeSelection { readonly shapes: readonly { readonly path: Path }[] }
export type Command<A extends readonly unknown[] = []> = (drawing: VisioDocument, selection: ShapeSelection, ...rest: A) => Edit<ShapeSelection>;

export const isShapeSelection = objectOf<ShapeSelection>({ shapes: listOf(PLACE) }, {}).is; // for `Presence`
export const selectShapes = (...paths: readonly Path[]): ShapeSelection => ({ shapes: paths.map((path) => ({ path })) });
export const nothing = <S>(selection: S): Edit<S> => ({ ops: [], selection });

// ---- finding things ----

export function contentsAt(drawing: VisioDocument, path: Path): Contents | undefined {
  const [list, index] = path;
  return (list === 'pages' || list === 'masters') && typeof index === 'number' ? drawing[list][index] : undefined;
}

export interface Picked { readonly path: Path; readonly shape: VisioShape; readonly view: SheetView }

// The view of a shape by the values that count. `anew`: by its formulas, as they come out after changes.
export function viewAt(drawing: VisioDocument, path: Path, anew = false): SheetView | undefined {
  const contents = contentsAt(drawing, path), shape = path.length > 2 ? get(drawing, path) as VisioShape | undefined : undefined;
  if (!contents) return undefined;
  const sheets = pageSheets(drawing, contents, anew);
  return path.length === 2 ? sheets.sheet : shape && sheets.get(shape.id);
}

// The selected shapes that there are, from the back to the front, without those whose group is selected as well.
export function pickedIn(drawing: VisioDocument, { shapes }: ShapeSelection): Picked[] {
  const paths = shapes.map(({ path }) => path), keys = new Set(paths.map((path) => path.join('/')));
  const isInside = (path: Path): boolean => { for (let end = path.length - 2; end > 2; end -= 2) if (keys.has(path.slice(0, end).join('/'))) return true; return false; };
  return paths.filter((path, i) => !isInside(path) && paths.findIndex((other) => other.join('/') === path.join('/')) === i).sort(byPlace)
    .flatMap((path) => { const view = viewAt(drawing, path); return view?.shape ? [{ path, shape: view.shape, view }] : []; });
}
function byPlace(a: Path, b: Path): number {
  for (let i = 1; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return Number(a[i]) - Number(b[i]);
  return a.length - b.length;
}

const placesOf = new WeakMap<Contents, ReadonlyMap<string, Path>>();
// Where a shape stands, by its id, from the page on.
export function placeIn(contents: Contents, id: string): Path | undefined {
  let known = placesOf.get(contents);
  if (!known) {
    const all = new Map<string, Path>(), add = (shapes: readonly VisioShape[], path: Path): void => shapes.forEach((shape, i) => { const own = [...path, 'shapes', i]; all.set(shape.id, own); if (shape.shapes) add(shape.shapes, own); });
    add(contents.shapes, []);
    placesOf.set(contents, known = all);
  }
  return known.get(id);
}
export const pathTo = (drawing: VisioDocument, page: Path, id: string): Path | undefined => { const contents = contentsAt(drawing, page), path = contents && placeIn(contents, id); return path && [...page.slice(0, 2), ...path]; };

// A number that no shape of the page has. It is not simply the next one: somebody else may be adding a shape at the same time.
const APART = 4096;
export function newId(contents: Contents): string {
  let highest = 0;
  const look = (shapes: readonly VisioShape[]): void => { for (const { id, shapes: inner } of shapes) { highest = Math.max(highest, Number(id) || 0); if (inner) look(inner); } };
  look(contents.shapes);
  return String(highest + 1 + crypto.getRandomValues(new Uint32Array(1))[0]! % APART);
}

// ---- cells ----

export const cellPath = (sheet: Path, { section, row, cell }: CellPlace): Path =>
  [...sheet, ...(section === undefined ? [] : ['sections', section]), ...(row === undefined ? [] : ['rows', row]), 'cells', cell];

export const plain = (value: number | string, unit?: string): Cell => ({ value: typeof value === 'number' ? rounded(value) : value, ...(unit !== undefined && { unit }) });
export { rounded };

// Puts a cell into a sheet. A section or row that the sheet does not have yet comes with it, of the type that it has in the
// master, for without that a row of a geometry says nothing.
export function putCell(draft: Draft<VisioDocument>, sheet: Path, place: CellPlace, cell: Cell | undefined, type?: string): void {
  const { section, row } = place, at = section === undefined ? undefined : [...sheet, 'sections', section];
  if (at && cell) {
    if (draft.get(at) === undefined) draft.set(at, { rows: {} });
    if (row !== undefined && draft.get([...at, 'rows', row]) === undefined) draft.set([...at, 'rows', row], { cells: {}, ...(type !== undefined && { type }) });
    if (row === undefined && draft.get([...at, 'cells']) === undefined) draft.set([...at, 'cells'], {});
  }
  if (cell || draft.get(cellPath(sheet, place)) !== undefined) draft.set(cellPath(sheet, place), cell);
}

export const isGuarded = (view: SheetView, cell: CellPlace | string): boolean => /^\s*(?:THEME)?GUARD\s*\(/i.test(view.find(typeof cell === 'string' ? placeOf(cell) : cell)?.formula ?? '');
// By its cells that begin with 'Lock' a shape says what is not to be done to it.
export const isLocked = (view: SheetView, what: string): boolean => view.is(`Lock${what}`);

// What somebody does by hand: a value in place of what was there, unless that is guarded. True if it is what it is to be now.
export function setByHand(draft: Draft<VisioDocument>, path: Path, view: SheetView, name: string, cell: Cell): boolean {
  if (isGuarded(view, name)) return false;
  const { unit } = entryOf(view.sheet.cells, name) ?? {};
  putCell(draft, path, placeOf(name), { ...(unit !== undefined && { unit }), ...cell });
  return true;
}
