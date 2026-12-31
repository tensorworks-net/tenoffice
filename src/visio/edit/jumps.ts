// Visio saves some jumps in a connector's Geometry1. Recognise them by
// rebuilding the jumps on the uninterrupted route in the original drawing.
// A pen lift or an ArcTo on its own is not evidence that it may be removed.
import { entryOf } from '../../core/entries.ts';
import { placeOf, writtenCalls, type WrittenCell } from '../formula/parse.ts';
import { rounded } from '../formula/value.ts';
import { corners, cornerValues, findJumps, LAST_ROUTED, stretches, type Jumps } from '../layout/jumps.ts';
import { NO_FORMULA, type Cell, type Row, type Section, type VisioDocument, type VisioShape } from '../model.ts';
import { formulasOf, pageReaders, readsPage } from '../resolve/formulas.ts';
import { hiddenLayers, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import { byId, pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { isLine } from './frames.ts';
import type { Point } from './route.ts';

const WAY = 'Geometry1', TINY = 1e-6, LEGACY = 0.0005; // older files store some jumps to the nearest thousandth of an inch
const kinds = new WeakMap<Section, boolean>();
function interrupted(section: Section | undefined): boolean {
  if (!section) return false;
  let known = kinds.get(section);
  if (known === undefined) {
    known = Object.entries(section.rows).some(([key, { type, deleted }]) => !deleted && (type === 'ArcTo' || type === 'MoveTo' && key !== '1' || type === 'PolylineTo' && Number(key) > 2));
    kinds.set(section, known);
  }
  return known;
}

interface Route {
  readonly view: SheetView;
  readonly raw: readonly Row[];
  readonly keys: readonly string[];
  readonly rows: readonly Row[];
  readonly points: readonly Point[];
  readonly height: number;
  readonly scale: number;
}

// VDX commonly writes the coordinates as fractions of the width and height.
function simple(cell: Cell | undefined, axis?: string): cell is Cell & { value: number } {
  if (!cell || typeof cell.value !== 'number' || !Number.isFinite(cell.value) || cell.error || cell.refBy) return false;
  if (!cell.formula || cell.formula === NO_FORMULA) return true;
  return !!axis && cell.formula.startsWith(axis + '*') && /^[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?$/i.test(cell.formula.slice(axis.length + 1));
}

function routeOf(view: SheetView, scale: number): Route | undefined {
  if (!isLine(view) || view.number('ObjType') !== 2 || view.number('ConLineRouteExt') === 2 ||
    !view.is(placeOf('NoFill', WAY)) || view.is(placeOf('NoLine', WAY)) || view.is(placeOf('NoShow', WAY)) ||
    view.sections().some((name) => name !== WAY && /^Geometry\d+$/.test(name))) return undefined;
  const height = view.number('Height'), own = view.sheet.sections[WAY], raw: Row[] = [], rows: Row[] = [], keys: string[] = [], points: Point[] = [];
  for (const key of view.rows(WAY)) {
    const type = view.rowType(WAY, key), row = own && entryOf(own.rows, key);
    if ((!row && key !== '1') || row?.name || row?.localName) return undefined;
    const extra = type === 'ArcTo' || type === 'PolylineTo';
    if (row && Object.keys(row.cells).some((name) => name !== 'X' && name !== 'Y' && !(name === 'A' && extra))) return undefined;
    const get = (name: string) => view.find(placeOf(name, WAY, key))?.cell;
    const x = get('X'), y = get('Y'), a = extra ? get('A') : undefined;
    if (!simple(x, 'Width') || !simple(y, 'Height') || type === 'ArcTo' && !simple(a) || type === 'PolylineTo' && !cornerValues(a)) return undefined;
    if (raw.length ? type !== 'LineTo' && !extra && type !== 'MoveTo' : type !== 'MoveTo') return undefined;
    const full = { type, cells: { X: x, Y: y, ...(a && { A: a }) } };
    raw.push(full);
    if (raw.length > 1 && type !== 'LineTo') {
      if (rows.at(-1)?.type !== 'LineTo' || raw.at(-2)?.type !== 'LineTo') return undefined;
      rows.pop(); keys.pop(); points.pop();
      continue;
    }
    rows.push(full);
    keys.push(key);
    points.push([x.value * scale, (height - y.value) * scale]);
  }
  if (points.length < 2 || raw.at(-1)?.type !== 'LineTo') return undefined;
  return { view, raw, keys, rows, points, height, scale };
}

function withCrossings({ rows, points, height, scale }: Route, jumps: Jumps | undefined): readonly Row[] {
  if (!jumps) return rows;
  const all: Row[] = [rows[0]!];
  const at = ([x, y]: Point) => ({ X: { value: x / scale }, Y: { value: height - y / scale } });
  for (let i = 1; i < points.length; i++) {
    for (const { from, to, on, high, side } of stretches(points[i - 1]!, points[i]!, jumps.spots)) {
      all.push({ type: 'LineTo', cells: at(on(from)) });
      if (jumps.sides === 1) all.push({ type: 'MoveTo', cells: at(on(to)) });
      else if (jumps.sides === 0) all.push({ type: 'ArcTo', cells: { ...at(on(to)), A: { value: high * side / scale, unit: 'DL' } } });
      else {
        const points = corners(jumps.sides, from, to, high, on).flatMap(([x, y]) => [rounded(x / scale), rounded(height - y / scale)]);
        const formula = `POLYLINE(1,1,${points.join(',')})`;
        all.push({ type: 'PolylineTo', cells: { ...at(on(to)), A: { value: formula, unit: 'POLYLINE', formula } } });
      }
    }
    all.push(rows[i]!);
  }
  return all;
}

const sameRows = (one: readonly Row[], two: readonly Row[], tolerance = TINY) => one.length === two.length &&
  one.every(({ type, cells }, i) => type === two[i]!.type && Object.entries(cells).every(([name, cell]) => {
    const other = entryOf(two[i]!.cells, name);
    if (type !== 'PolylineTo' || name !== 'A') return Math.abs(Number(cell.value) - Number(other?.value)) < tolerance;
    const a = cornerValues(cell), b = cornerValues(other);
    return a && b && a.length === b.length && a.every((n, j) => Math.abs(n - b[j]!) < tolerance);
  }));

interface Saved { routes: ReadonlyMap<string, Route>; jumps: ReadonlyMap<string, Jumps> }
const saved = new WeakMap<PageSheets, Saved>();
function cachedOn(sheets: PageSheets): Saved {
  const known = saved.get(sheets);
  if (known) return known;
  const page = sizeOf(sheets.common.drawing, sheets.contents), routes = new Map<string, Route>(), paths = new Map<string, readonly Point[]>();
  for (const view of sheets.all()) if (interrupted(view.sheet.sections[WAY])) {
    const route = routeOf(view, page.scale);
    if (route && route.rows.length !== route.raw.length) { routes.set(view.id, route); paths.set(view.id, route.points); }
  }
  const jumps = routes.size ? findJumps(sheets, page, hiddenLayers(sheets), false, paths) : new Map<string, Jumps>();
  for (const [id, route] of routes) if (!sameRows(route.raw, withCrossings(route, jumps.get(id)), LEGACY)) routes.delete(id);
  const result = { routes, jumps };
  saved.set(sheets, result);
  return result;
}

// These are also the handles for dragging bends. A cached arc has none.
export const routeKeys = (view: SheetView) => interrupted(view.sheet.sections[WAY]) ? cachedOn(view.page).routes.get(view.id)?.keys : undefined;

const pageCells = ['LineJumpCode', 'LineJumpStyle', 'LineJumpFactorX', 'LineJumpFactorY', 'LineToLineX', 'LineToLineY', 'PageLineJumpDirX', 'PageLineJumpDirY'];
const ownCells = ['ConLineJumpCode', 'ConLineJumpStyle', 'ConLineJumpDirX', 'ConLineJumpDirY'];
const changed = (before: SheetView, now: SheetView, keys: string[]) => before.sheet !== now.sheet && keys.some((key) => before.number(key, -1) !== now.number(key, -1));
const maybeSaved = (shape: VisioShape): boolean => (!!shape.master || shape.cells['ObjType']?.value === 2) && interrupted(shape.sections[WAY]) || !!shape.shapes?.some(maybeSaved);

// Changing a line's label, style or stacking order does not reroute it.
function rerouted({ view, rows }: Route, past: PageSheets, page: PageSize): boolean {
  const was = past.get(view.id);
  if (!was) return true;
  if (!view.parent && !was.parent && view.identity === was.identity) return false;
  const before = routeOf(was, page.scale);
  if (!before || !sameRows(rows, before.rows)) return true;
  const old = matrixOnPage(was, page);
  return matrixOnPage(view, page).some((n, i) => Math.abs(n - old[i]!) > TINY);
}

// Renumbering a row changes the meaning of references to it, even those
// on other pages. Leave these connectors and their saved values together.
function referenced(sheets: PageSheets): Set<string> {
  const { drawing } = sheets.common, { contents } = sheets, used = new Set<string>();
  const names = [contents.name.toLowerCase(), contents.universalName?.toLowerCase()];
  const readers = pageReaders(drawing, drawing);
  for (const page of drawing.pages) {
    if (page !== contents && !readers.page(page)) continue;
    const other = pageSheets(drawing, page);
    for (const view of [other.sheet, ...other.all()]) {
      if (page !== contents && !view.levels.some(readsPage)) continue;
      for (const cell of formulasOf(view)) {
        const formula = view.find(cell)?.formula;
        if (!formula || !/\bGeometry1\s*\./i.test(formula)) continue;
        const references: WrittenCell[] = [];
        if (!writtenCalls(formula, references)) { used.add(view.id); continue; }
        for (const { node } of references) if (node.section === WAY) {
          const ref = node.sheet;
          if (ref?.page ? !names.includes(ref.page.toLowerCase()) : page !== contents) continue;
          const name = ref?.shape, id = name && (/^Sheet\.(\d+)$/i.exec(name)?.[1] ?? sheets.named(name)?.id);
          used.add(id ?? view.id);
        }
      }
    }
  }
  return used;
}

export function jumpEdits(before: VisioDocument, after: VisioDocument) {
  const edits: { page: number; view: SheetView; rows: readonly Row[] }[] = [];
  if (before.pages === after.pages) return edits;
  const old = byId(before.pages);
  for (const [index, contents] of after.pages.entries()) {
    const was = old.get(contents.id);
    if (contents.board || !was || was === contents) continue;
    if (!after.masters.length && was.sheet.cells['LineJumpCode']?.value !== LAST_ROUTED && contents.sheet.cells['LineJumpCode']?.value !== LAST_ROUTED) continue;
    const past = pageSheets(before, was), now = pageSheets(after, contents);
    const last = now.sheet.number('LineJumpCode') === LAST_ROUTED;
    const cached = was.shapes.some(maybeSaved) ? cachedOn(past) : undefined;
    if (!last && !cached?.routes.size && !changed(past.sheet, now.sheet, pageCells) && !contents.shapes.some((shape) => {
      const one = shape.master && past.get(shape.id), two = one && now.get(shape.id);
      return one && two && changed(one, two, ownCells);
    })) continue;
    const page = sizeOf(after, contents), paths = new Map<string, readonly Point[]>(), routes: Route[] = [], recent = new Set<string>();
    for (const view of now.all()) {
      if (!last && !view.copied && !cached?.routes.has(view.id)) continue;
      const route = routeOf(view, page.scale);
      if (!route) continue;
      if (route.raw.length !== route.rows.length) {
        const original = cached?.routes.get(view.id);
        if (!original || !sameRows(original.raw, route.raw)) continue;
        paths.set(view.id, route.points);
      }
      if (last && rerouted(route, past, page)) recent.add(view.id);
      routes.push(route);
    }
    if (!routes.length) continue;
    const jumps = findJumps(now, page, hiddenLayers(now), false, paths, recent);
    let used: Set<string> | undefined;
    for (const route of routes) {
      const { view, raw } = route, jump = last || view.copied ? jumps.get(view.id) : undefined;
      if (!recent.has(view.id) && cached?.jumps.get(view.id)?.key === jump?.key) continue;
      const rows = withCrossings(route, jump);
      if (sameRows(raw, rows) || (used ??= referenced(now)).has(view.id)) continue;
      edits.push({ page: index, view, rows });
    }
  }
  return edits;
}
