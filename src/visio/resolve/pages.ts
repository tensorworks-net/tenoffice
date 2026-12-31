// What the page itself says to whoever draws its shapes or changes them: how large it is, where a point of a shape is on it, which
// layers are seen, what lies behind it, and what fields in texts show. It takes nothing that paints.
import { IDENTITY, multiply, type Matrix } from '../../core/paint/scene.ts';
import { evaluate } from '../formula/evaluate.ts';
import { formatField } from '../formula/format.ts';
import { parseFormula, placeOf } from '../formula/parse.ts';
import { FormulaError, type Value } from '../formula/value.ts';
import type { Contents, VisioDocument, VisioField, VisioPage, VisioShape } from '../model.ts';
import { findCell } from './cascade.ts';
import { PAGE_FUNCTION } from './formulas.ts';
import { hidesMembers } from './shadows.ts';
import { pageSheets, Place, type PageSheets, type SheetView } from './sheets.ts';
import { placement, type Placement } from './transform.ts';

export const INCH = 72;

// ---- sizes ----

export interface PageSize {
  readonly width: number;                  // in points, on paper
  readonly height: number;
  readonly scale: number;                  // points for an inch in the drawing: 72, or less where a house is drawn smaller than it is
}

export function sizeOf(drawing: VisioDocument, contents: Contents): PageSize {
  const { sheet } = pageSheets(drawing, contents), paper = sheet.number('PageScale', 1), real = sheet.number('DrawingScale', 1), scale = INCH * (paper > 0 && real > 0 ? paper / real : 1);
  return { width: Math.max(1, sheet.number('PageWidth', 8.5) * scale), height: Math.max(1, sheet.number('PageHeight', 11) * scale), scale };
}

// From a shape's own system, in points down from its top left, to that of what it is in.
export const matrixFrom = ([a, b, c, d, e, f]: Placement, height: number, outer: number, scale: number): Matrix => [a, -b, -c, d, (c * height + e) * scale, (outer - d * height - f) * scale];

export const heightOf = (view: SheetView | undefined, page: PageSize): number => (view?.shape ? view.number('Height') : page.height / page.scale);

export const matrixOf = (view: SheetView, page: PageSize): Matrix => matrixFrom(placement(view), view.number('Height'), heightOf(view.parent, page), page.scale);

export function matrixOnPage(view: SheetView, page: PageSize): Matrix {
  let matrix = IDENTITY;
  for (let one: SheetView | undefined = view; one?.shape; one = one.parent) matrix = multiply(matrixOf(one, page), matrix);
  return matrix;
}

// What a page is that is a board. A master is none.
export const boardOf = ({ page: { contents } }: SheetView): VisioPage['board'] => (contents as VisioPage).board;

// ---- layers ----

// A shape is on some layers, or on none. It is seen if one of them is.
export function hiddenLayers({ sheet }: PageSheets, printing = false): ReadonlySet<string> {
  return new Set(sheet.rows('Layer').filter((row) => sheet.number(placeOf('Visible', 'Layer', row), 1) === 0 || (printing && sheet.number(placeOf('Print', 'Layer', row), 1) === 0)));
}
export const layersOf = (view: SheetView): string[] => view.string('LayerMember').split(';').map((id) => id.trim()).filter((one) => /^\d+$/.test(one));

const locked = new WeakMap<PageSheets, ReadonlySet<string>>(), protectedShapes = new WeakMap<SheetView, boolean>();
export function lockedLayers(page: PageSheets): ReadonlySet<string> {
  let ids = locked.get(page);
  if (!ids) {
    const { sheet } = page;
    locked.set(page, ids = new Set(sheet.rows('Layer').filter((id) => sheet.is(placeOf('Lock', 'Layer', id)))));
  }
  return ids;
}

// A layer lock applies to the contents of its groups. It prevents editing,
// but does not hide the shape or change its own protection cells.
export function onLockedLayer(view: SheetView): boolean {
  const ids = lockedLayers(view.page);
  if (!ids.size) return false;
  let result = protectedShapes.get(view);
  if (result === undefined) {
    result = layersOf(view).some((id) => ids.has(id)) || !!view.parent && onLockedLayer(view.parent);
    protectedShapes.set(view, result);
  }
  return result;
}

// Snap and Glue control whether other shapes can attach here. Shapes on
// these layers can still move and snap to targets on other layers.
const excluded = { Snap: new WeakMap<PageSheets, ReadonlySet<string>>(), Glue: new WeakMap<PageSheets, ReadonlySet<string>>() };
const eligible = { Snap: new WeakMap<SheetView, boolean>(), Glue: new WeakMap<SheetView, boolean>() };
export function layerAllows(view: SheetView, action: 'Snap' | 'Glue'): boolean {
  const { page } = view;
  if (!page.contents.sheet.sections['Layer']) return true;
  let off = excluded[action].get(page);
  if (!off) {
    const { sheet } = page;
    excluded[action].set(page, off = new Set(sheet.rows('Layer').filter((id) => sheet.number(placeOf(action, 'Layer', id), 1) === 0)));
  }
  if (!off.size) return true;
  let result = eligible[action].get(view);
  if (result === undefined) {
    const own = layersOf(view);
    result = (!own.length || own.some((id) => !off.has(id))) && (!view.parent || layerAllows(view.parent, action));
    eligible[action].set(view, result);
  }
  return result;
}

export function isHidden(view: SheetView, hidden: ReadonlySet<string>, printing = false): boolean {
  if (printing ? view.is('NonPrinting') : hidesMembers(view)) return true;
  if (!hidden.size) return false;
  const own = layersOf(view);
  return own.length > 0 && own.every((layer) => hidden.has(layer));
}

// Walk in paint order. A group's own drawing can sit behind its members, sit above them, or be hidden.
export function inPaintOrder(sheets: PageSheets, hidden: ReadonlySet<string>, printing: boolean, add: (view: SheetView) => void): void {
  const visit = (views: readonly SheetView[]): void => {
    for (const view of views) {
      if (view.type === 'guide' || isHidden(view, hidden, printing)) continue;
      const mode = view.type === 'group' ? view.number('DisplayMode', 2) : 1;
      if (mode === 1) add(view);
      if (view.shapes.length) visit(view.shapes);
      if (mode && mode !== 1) add(view);
    }
  };
  visit(sheets.shapes);
}

// ---- fields ----

// What a field shows: what it was saved with, or, where its value is another one now, that.
export function fieldText(view: SheetView, field: VisioField, front?: VisioPage, refresh = false): string {
  const place = placeOf('Value', 'Field', field.field), found = view.find(place);
  // A repeated background has a different page number and name on each foreground page. Evaluate the
  // whole expression there, so concatenation, formatting and the universal name all work as in any cell.
  if (found?.formula && PAGE_FUNCTION.test(found.formula)) {
    try {
      return shownAs(view, field, evaluate(parseFormula(found.formula), new Place(view, place, found.level, front)));
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
    }
  }
  // A text that is the master's shows what the value was there
  const value = view.value(place);
  if (value === undefined) return field.text;
  if (!refresh) {
    const from = (view.levels as readonly VisioShape[]).findIndex(({ text: own }) => own !== undefined);
    const saved = findCell(view.levels.slice(Math.max(0, from)), view.page.common.styles, place)?.cell, was = saved?.value;
    const same = value === was || typeof value === 'number' && typeof was === 'number' && Math.abs(value - was) < 1e-9 || typeof was === 'string' && String(value) === was;
    if (same && saved?.unit === view.unit(place)) {
      const format = placeOf('Format', 'Field', field.field);
      if (from <= 0 || view.value(format) === findCell(view.levels.slice(from), view.page.common.styles, format)?.cell.value) return field.text;
    }
  }
  return shownAs(view, field, value);
}

function shownAs(view: SheetView, field: VisioField, value: Value): string {
  try {
    const picture = view.string(placeOf('Format', 'Field', field.field)), place = placeOf('Value', 'Field', field.field), unit = view.unit(place);
    let weekday: number | undefined;
    if (unit === 'DATE' && (typeof value === 'string' || typeof value === 'number' && value < 0)) {
      const stored = view.find(place)?.cell.value;
      if (typeof stored === 'string' && /^\d{5}-/.test(stored)) {
        if (picture === 'dddddd') {
          const signed = typeof value === 'number' ? value : pageSheets(view.page.common.drawing, view.page.contents, true).get(view.id)?.value(place);
          if (typeof signed === 'number' && signed < 0) weekday = signed;
        }
        value = stored;
      }
    }
    return formatField(value, picture, unit, view.string(placeOf('LangID', 'Character', '0')), field.text, weekday);
  } catch {
    return field.text;
  }
}

// ---- behind ----

const DEEPEST_BACKGROUND = 20;

// The pages that lie behind one, the farthest first.
export function pagesBehind({ pages }: VisioDocument, page: Contents): VisioPage[] {
  const all: VisioPage[] = [];
  for (let next = (page as VisioPage).behind; next !== undefined && all.length < DEEPEST_BACKGROUND;) {
    const one = pages.find(({ id }) => id === next);
    if (!one || all.includes(one) || one === page) break;
    all.unshift(one);
    next = one.behind;
  }
  return all;
}
