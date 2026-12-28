// Lines that hold on to shapes. An end is fastened to a connection point of a shape, or to the shape as a whole, and then
// it goes to whichever side of it is best. When the shape is moved, the line comes along and finds a new way.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { flatten, type Polyline } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { boundsOf } from '../../core/drawing/edit/transform.ts';
import { placeOf } from '../formula/parse.ts';
import { matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import type { Cell, Connect, Contents, Row, VisioDocument, VisioShape } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { fromPage, toPage } from '../resolve/transform.ts';
import { placeIn, putCell, rounded, viewAt } from './context.ts';
import { endsOf, frameOf, isLine, pointInDrawing, pointOnPage } from './frames.ts';
import { routeBetween, type Point, type RouteEnd, type Side } from './route.ts';

export type End = 'Begin' | 'End';
const ENDS = ['Begin', 'End'] as const, PARTS = { Begin: 9, End: 12 } as const, TRIGGERS = { Begin: 'BegTrigger', End: 'EndTrigger' } as const;
const WHOLE = 3, FIRST_POINT = 100;        // what the file calls the parts of the shape that is held

export interface Hold {
  readonly shape: string;                  // id
  readonly site?: string;                  // the row of a connection point in its section 'Connection'. Absent: the shape as a whole
}

// ---- what holds on to what ----

const linesOf = new WeakMap<Contents, ReadonlyMap<string, readonly Connect[]>>();
const connectsOf = (contents: Contents, id: string): readonly Connect[] => {
  let known = linesOf.get(contents);
  if (!known) linesOf.set(contents, known = Map.groupBy(contents.connects ?? [], ({ from }) => from));
  return known.get(id) ?? [];
};

export function holdOf(view: SheetView, end: End): Hold | undefined {
  const connect = connectsOf(view.page.contents, view.id).find(({ fromCell }) => fromCell === `${end}X`);
  if (connect) {
    const site = /^Connections\.(?:X(\d+)|(.+)\.X)$/i.exec(connect.toCell ?? ''), row = site?.[1] !== undefined ? String(Number(site[1]) - 1) : site?.[2];
    return { shape: connect.to, ...(row !== undefined && { site: row }) };
  }
  const formula = view.find(placeOf(`${end}X`))?.formula ?? '', [, id, number] = /\bSheet\.(\d+)!Connections\.X(\d+)/i.exec(formula) ?? [];
  return id === undefined ? undefined : { shape: id, site: String(Number(number) - 1) };
}

export type EndPlace = Hold | readonly [x: number, y: number]; // points on the page

// Fastens an end, or lets it go. Where it is then, `follow` says.
export function hold(draft: Draft<VisioDocument>, path: Path, end: End, to: Hold | undefined): void {
  const { id } = draft.get<VisioShape>(path)!, list = [...path.slice(0, 2), 'connects'], cell = `${end}X`, connects = draft.get<readonly Connect[]>(list) ?? [], at = connects.findIndex((one) => one.from === id && one.fromCell === cell);
  const other = end === 'Begin' ? 'End' : 'Begin', isWhole = to?.site === undefined, number = Number(to?.site), name = `Connections.${Number.isInteger(number) ? `X${number + 1}` : `${to?.site}.X`}`;
  const entry: Connect | undefined = to && { from: id, fromCell: cell, fromPart: PARTS[end], to: to.shape, toCell: isWhole ? 'PinX' : name, toPart: isWhole ? WHOLE : FIRST_POINT + (Number.isInteger(number) ? number : 0) };
  if (at >= 0) draft.remove(list, at);
  if (entry) { if (draft.get(list) === undefined) draft.set(list, [entry]); else draft.insert(list, draft.get<readonly Connect[]>(list)!.length, [entry]); }
  const site = `Sheet.${to?.shape}!${name}`, formula = !to ? undefined : isWhole ? `_WALKGLUE(${TRIGGERS[end]},${TRIGGERS[other]},WalkPreference)` : `PAR(PNT(${site},${site.replace(/\.X(\d*)$/, '.Y$1')}))`;
  for (const axis of ['X', 'Y'] as const) {
    const own = draft.get<Cell>([...path, 'cells', end + axis])?.value;
    putCell(draft, path, placeOf(end + axis), { value: typeof own === 'number' ? own : rounded(viewAt(draft.document, path)!.number(end + axis)), ...(formula !== undefined && { formula }) });
  }
  putCell(draft, path, placeOf(TRIGGERS[end]), to && { value: 2, formula: `_XFTRIGGER(Sheet.${to.shape}!EventXFMod)` });
}

// ---- where lines may go to ----

export interface Site { readonly key: string; readonly at: Point; readonly side: Side } // `at` on the page

const sideOf = ({ x, y, width, height }: Rect, [px, py]: Point): Side => {
  const away: readonly (readonly [Side, number])[] = [['left', px - x], ['right', x + width - px], ['top', py - y], ['bottom', y + height - py]];
  return away.reduce((best, one) => (one[1] < best[1] - 0.01 ? one : best))[0];
};

function siteOf(view: SheetView, key: string, page: PageSize): Site | undefined {
  if (!view.hasRow('Connection', key)) return undefined;
  const number = (cell: string): number => view.number(placeOf(cell, 'Connection', key)), at = pointOnPage(toPage(view, { x: number('X'), y: number('Y') }), page);
  return { key, at, side: sideOf(boundsOf(frameOf(view, page)), at) };
}
export const sitesOf = (view: SheetView, page: PageSize): Site[] => view.rows('Connection').flatMap((key) => siteOf(view, key, page) ?? []);

// The outline of a shape on the page. Of a group without one it is its box.
function edgeOf(view: SheetView, page: PageSize): readonly Polyline[] {
  const matrix = matrixOnPage(view, page), paths = outlinesOf(view, page.scale).flatMap(({ path }) => transformPath(path, matrix)), width = view.number('Width') * page.scale, height = view.number('Height') * page.scale;
  return flatten(paths.length ? paths : transformPath([['M', 0, 0], ['L', width, 0], ['L', width, height], ['L', 0, height], ['Z']], matrix), 0.5);
}

// Where a straight way from outside first comes to an outline.
function meets(lines: readonly Polyline[], [ax, ay]: Point, [bx, by]: Point): Point | undefined {
  let first = Infinity;
  for (const { points, closed } of lines) {
    for (let i = closed ? 0 : 1; i < points.length; i++) {
      const [px, py] = points.at(i - 1)!, [qx, qy] = points[i]!, dx = bx - ax, dy = by - ay, ex = qx - px, ey = qy - py, size = dx * ey - dy * ex;
      if (Math.abs(size) < 1e-9) continue;
      const along = ((px - ax) * ey - (py - ay) * ex) / size, on = ((px - ax) * dy - (py - ay) * dx) / size;
      if (along >= -1e-6 && along <= 1 && on >= -1e-6 && on <= 1 + 1e-6) first = Math.min(first, along);
    }
  }
  return first === Infinity ? undefined : [ax + (bx - ax) * first, ay + (by - ay) * first];
}

const middleOf = ({ x, y, width, height }: Rect): Point => [x + width / 2, y + height / 2];

// The middles of the four sides, on the outline.
function sidesOf(view: SheetView, page: PageSize): Site[] {
  const box = boundsOf(frameOf(view, page)), middle = middleOf(box), lines = edgeOf(view, page), { x, y, width, height } = box;
  const from: readonly (readonly [Side, Point])[] = [['left', [x - 1, middle[1]]], ['top', [middle[0], y - 1]], ['right', [x + width + 1, middle[1]]], ['bottom', [middle[0], y + height + 1]]];
  return from.map(([side, start]) => ({ key: side, side, at: meets(lines, start, middle) ?? start }));
}

const ROOM = 18;                           // points that a line has in front of a side, to have its arrow there
const OUTWARD: Readonly<Record<Side, Point>> = { left: [-1, 0], top: [0, -1], right: [1, 0], bottom: [0, 1] };
// How good a pair of sides is for a line: short ways with few corners, and none that begin away from where they lead.
function costOf(a: { readonly at: Point; readonly side?: Side }, b: { readonly at: Point; readonly side?: Side }): number {
  const dx = b.at[0] - a.at[0], dy = b.at[1] - a.at[1], leads = (side: Side | undefined, x: number, y: number): number => (side ? OUTWARD[side][0] * x + OUTWARD[side][1] * y : ROOM);
  const isAcross = (side: Side | undefined): boolean => side === 'left' || side === 'right', isStraight = isAcross(a.side) === isAcross(b.side) && Math.abs(isAcross(a.side) ? dy : dx) < 0.5;
  const corners = isStraight ? 0 : isAcross(a.side) === isAcross(b.side) ? 2 : 1;
  const squeezed = (room: number): number => (room <= 0 ? 200 : Math.max(0, ROOM - room) * 8);
  return Math.abs(dx) + Math.abs(dy) + corners * 30 + squeezed(leads(a.side, dx, dy)) + squeezed(leads(b.side, -dx, -dy));
}

// ---- following ----

const STRAIGHT_STYLES: ReadonlySet<number> = new Set([2, 16]), CURVED = 2, NEVER = 2;
const isConnector = (view: SheetView): boolean => view.number('ObjType') === 2;

interface Held { readonly end: End; readonly to: Hold; readonly view: SheetView | undefined }
const heldBy = (view: SheetView): Held[] => ENDS.flatMap((end) => { const to = holdOf(view, end); return to ? [{ end, to, view: view.page.get(to.shape) }] : []; });

const isWhereItWas = (now: SheetView, before: SheetView | undefined): boolean => {
  let a: SheetView | undefined = now, b = before;
  while (a?.shape) { if (!b?.shape || a.identity !== b.identity) return false; a = a.parent; b = b.parent; }
  return true;
};

// Leads all lines anew that hold on to something that has changed since `before`, or that have changed themselves. First it
// is found out where each has to go, then all get their ends, and then their ways: so the page is looked at only twice,
// however many lines there are.
export function follow(draft: Draft<VisioDocument>, before: VisioDocument): boolean {
  let any = false, again = false;
  for (const [index, page] of draft.document.pages.entries()) {
    const old = before.pages.find(({ id }) => id === page.id);
    if (old === page) continue;
    const { document } = draft, sheets = pageSheets(document, page), past = old && pageSheets(before, old), aims: Aim[] = [], isGiven = !old && page.shapes.length > 0 && before.pages.some(({ shapes: [first] }) => first?.cells === page.shapes[0]!.cells);
    if (isGiven) continue;                 // a copy of a page, where everything is where it was
    for (const view of sheets.all()) {
      const path = isLine(view) ? placeIn(page, view.id) : undefined;
      if (!path) continue;
      const held = heldBy(view), was = past?.get(view.id);
      if (!held.length && !(isConnector(view) && (!was || was.identity !== view.identity))) continue;
      if (was && isWhereItWas(view, was) && old?.connects === page.connects && held.every(({ view: other }) => other && isWhereItWas(other, past?.get(other.id)))) continue;
      const full = ['pages', index, ...path];
      for (const { end, view: other } of held) if (!other) hold(draft, full, end, undefined);
      aims.push(aimOf(document, full, view, held));
      again ||= held.some(({ view: other }) => other && isLine(other));
    }
    for (const aim of aims) sayEnds(draft, aim);
    const sized = draft.document;
    for (const aim of aims) { const now = viewAt(sized, aim.path, true)!; if (aim.points) layWay(draft, aim, now, aim.points); else stretch(draft, aim, now); }
    any ||= aims.length > 0;
  }
  // Lines that hold on to lines find these where they are only now
  if (again) for (let turn = 0; turn < 3; turn++) if (!followLines(draft)) break;
  return any;
}

function followLines(draft: Draft<VisioDocument>): boolean {
  let any = false;
  const { document } = draft;
  for (const [index, page] of document.pages.entries()) {
    const sheets = pageSheets(document, page);
    for (const view of sheets.all()) {
      const path = isLine(view) && placeIn(page, view.id), held = path ? heldBy(view) : [];
      if (!path || !held.some(({ view: other }) => other && isLine(other))) continue;
      const aim = aimOf(document, ['pages', index, ...path], view, held), [begin, end] = endsOf(view, aim.page), isThere = (a: Point, b: Point): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
      if (isThere(aim.from, begin) && isThere(aim.to, end)) continue;
      sayEnds(draft, aim);
      const now = viewAt(draft.document, aim.path, true)!;
      if (aim.points) layWay(draft, aim, now, aim.points); else stretch(draft, aim, now);
      any = true;
    }
  }
  return any;
}

// The other shapes of a page that a line goes around.
const boxesOf = new WeakMap<PageSheets, ReadonlyMap<string, Rect>>(), boxOf = new WeakMap<object, { readonly page: PageSize; readonly box: Rect | undefined }>();
function boxesOn(sheets: PageSheets, page: PageSize): ReadonlyMap<string, Rect> {
  let known = boxesOf.get(sheets);
  if (known) return known;
  const all = new Map<string, Rect>();
  for (const view of sheets.shapes) {
    let own = boxOf.get(view.identity);
    if (!own || own.page.height !== page.height || own.page.scale !== page.scale) boxOf.set(view.identity, own = { page, box: isLine(view) || view.type === 'guide' || view.number('ObjType') >= 4 ? undefined : boundsOf(frameOf(view, page)) });
    if (own.box) all.set(view.id, own.box);
  }
  boxesOf.set(sheets, known = all);
  return known;
}

// Where a line has to go.
interface Aim {
  readonly path: Path;
  readonly view: SheetView;
  readonly page: PageSize;
  readonly held: readonly End[];
  readonly from: Point;
  readonly to: Point;
  readonly points?: readonly Point[];      // its way. Absent: it is just a line, or keeps its way
  readonly curved: boolean;
}

function aimOf(document: VisioDocument, path: Path, view: SheetView, held: readonly Held[]): Aim {
  const page = sizeOf(document, view.page.contents), sheets = view.page, connects = isConnector(view), pageStyle = sheets.sheet.number('RouteStyle');
  const isStraight = !connects || STRAIGHT_STYLES.has(view.number('ShapeRouteStyle') || pageStyle), [begin, end] = endsOf(view, page), of = (one: End): Held | undefined => held.find((each) => each.end === one && each.view);
  type Choice = { readonly at: Point; readonly side?: Side };
  const choices = (one: End, now: Point): readonly Choice[] => {
    const { to, view: shape } = of(one) ?? {};
    if (!to || !shape) return [{ at: now }];
    if (to.site !== undefined) { const site = siteOf(shape, to.site, page); return [site ?? { at: now }]; }
    if (!isStraight) return sidesOf(shape, page);
    return [{ at: middleOf(boundsOf(frameOf(shape, page))) }];
  };
  const begins = choices('Begin', begin), ends = choices('End', end);
  let [from, to] = [begins[0]!, ends[0]!], best = Infinity;
  for (const a of begins) for (const b of ends) { const cost = costOf(a, b); if (cost < best - 0.01) [from, to, best] = [a, b, cost]; }
  if (isStraight) { // from the middle of one shape to that of the other, as far as it is seen
    const cut = (one: End, own: Choice, other: Choice): Choice => { const { to: hold, view: shape } = of(one) ?? {}; return hold && shape && hold.site === undefined ? { at: meets(edgeOf(shape, page), other.at, own.at) ?? own.at } : own; };
    [from, to] = [cut('Begin', from, to), cut('End', to, from)];
  }
  const aim = { path, view, page, held: ENDS.filter(of), from: from.at, to: to.at, curved: (view.number('ConLineRouteExt') || sheets.sheet.number('LineRouteExt')) === CURVED };
  if (!connects || view.number('ConFixedCode') === NEVER) return aim;
  if (isStraight) return { ...aim, points: [from.at, to.at] };
  const boxAt = (one: End): Rect | undefined => { const shape = of(one)?.view; return shape && boundsOf(frameOf(shape, page)); }, ids = new Set(held.map(({ to: { shape } }) => shape)), inside = new Set<string>();
  for (const { view: shape } of held) for (let one = shape?.parent; one?.shape; one = one.parent) inside.add(one.id);
  const routeEnd = (one: End, { at, side }: Choice): RouteEnd => { const box = boxAt(one); return { at, ...(side && { side }), ...(box && { box }) }; };
  return { ...aim, points: routeBetween(routeEnd('Begin', from), routeEnd('End', to), { around: [...boxesOn(sheets, page)].flatMap(([id, box]) => (ids.has(id) || inside.has(id) ? [] : [box])), apart: Math.min(9, 0.125 * page.scale) }) };
}

const inOwn = (view: SheetView, at: Point, page: PageSize): { readonly x: number; readonly y: number } => { const point = pointInDrawing(at, page); return view.parent ? fromPage(view.parent, point) : point; };

function sayEnds(draft: Draft<VisioDocument>, { path, view, page, held, from, to, points }: Aim): void {
  const now = { Begin: { x: view.number('BeginX'), y: view.number('BeginY') }, End: { x: view.number('EndX'), y: view.number('EndY') } };
  for (const end of held) {
    now[end] = inOwn(view, end === 'Begin' ? from : to, page);
    for (const [name, value] of [[`${end}X`, now[end].x], [`${end}Y`, now[end].y]] as const) {
      const formula = view.find(placeOf(name))?.formula;
      putCell(draft, path, placeOf(name), { value: rounded(value), ...(formula !== undefined && { formula }) });
    }
  }
  if (!points) return;
  for (const [size, axis, long] of [['Width', 'X', now.End.x - now.Begin.x], ['Height', 'Y', now.End.y - now.Begin.y]] as const) {
    putCell(draft, path, placeOf(size), Math.abs(long) < 1e-6 ? { value: THIN, formula: 'GUARD(0.1968503937007874DL)' } : { value: rounded(long), formula: `GUARD(End${axis}-Begin${axis})` });
  }
}

// ---- the way in the shape ----

const THIN = 0.1968503937007874;           // inches: how wide a line that goes straight up is said to be, so that it can be taken hold of
const GEOMETRY = 'Geometry1';

// `view` is the line with its new ends.
function layWay(draft: Draft<VisioDocument>, { path, page, curved, view: before }: Aim, view: SheetView, points: readonly Point[]): void {
  const local = points.map((point) => fromPage(view, pointInDrawing(point, page))), cell = (value: number): Cell => ({ value: rounded(value) });
  const [first, ...rest] = local, rows: Row[] = [{ type: 'MoveTo', cells: { X: cell(first!.x), Y: cell(first!.y) } }];
  if (!curved || rest.length < 2) for (const { x, y } of rest) rows.push({ type: 'LineTo', cells: { X: cell(x), Y: cell(y) } });
  else {
    // From the middle of each piece to that of the next, bending toward the corner between them
    let from = first!;
    for (let i = 0; i < rest.length - 1; i++) {
      const corner = rest[i]!, next = rest[i + 1]!, to = i === rest.length - 2 ? next : { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 }, bend = (end: typeof from): string => `${rounded(end.x + (corner.x - end.x) * 2 / 3)},${rounded(end.y + (corner.y - end.y) * 2 / 3)},0,1`;
      rows.push({ type: 'NURBSTo', cells: { X: cell(to.x), Y: cell(to.y), A: cell(0), B: cell(1), C: cell(0), D: cell(1), E: { value: `NURBS(1,3,1,1,${bend(from)},${bend(to)})`, unit: 'NURBS', formula: `NURBS(1,3,1,1,${bend(from)},${bend(to)})` } } });
      from = to;
    }
  }
  putRows(draft, path, before, rows);
  if (view.hasRow('Control', 'TextPosition')) {
    const middle = midway(local);
    for (const [name, value] of [['X', middle.x], ['Y', middle.y]] as const) putCell(draft, path, placeOf(name, 'Control', 'TextPosition'), cell(value));
  }
}

function putRows(draft: Draft<VisioDocument>, path: Path, view: SheetView, rows: readonly Row[]): void {
  const at = [...path, 'sections', GEOMETRY], known = new Set(view.levels.slice(1).flatMap(({ sections }) => Object.keys(sections[GEOMETRY]?.rows ?? {}))), all: Record<string, Row> = {};
  for (const [i, row] of rows.entries()) setEntry(all, String(i + 1), row);
  for (const key of known) if (!entryOf(all, key)) setEntry(all, key, { type: view.rowType(GEOMETRY, key) ?? 'LineTo', cells: {}, deleted: true });
  draft.set([...at, 'rows'], all);
  if (!known.size && draft.get([...at, 'cells']) === undefined) draft.set([...at, 'cells'], { NoFill: { value: 1 }, NoLine: { value: 0 }, NoShow: { value: 0 }, NoSnap: { value: 0 }, NoQuickDrag: { value: 0 } });
}

function midway(points: readonly { readonly x: number; readonly y: number }[]): { readonly x: number; readonly y: number } {
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y));
  let left = lengths.reduce((sum, one) => sum + one, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    const from = points[i]!, to = points[i + 1]!, part = length ? left / length : 0;
    if (part <= 1) return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
    left -= length;
  }
  return points.at(-1)!;
}

// One that is to keep its way is only made longer or shorter: what its formulas do not say is done here.
function stretch(draft: Draft<VisioDocument>, { path, view: old }: Aim, view: SheetView): void {
  if (!isConnector(old)) return;
  const wide = old.number('Width'), high = old.number('Height'), across = wide ? view.number('Width') / wide : 1, up = high ? view.number('Height') / high : 1;
  if (Math.abs(across - 1) < 1e-9 && Math.abs(up - 1) < 1e-9) return;
  for (const row of view.rows(GEOMETRY)) for (const [name, by] of [['X', across], ['Y', up]] as const) {
    const place = placeOf(name, GEOMETRY, row), found = view.find(place);
    if (found?.own && !found.formula) putCell(draft, path, place, { value: rounded(view.number(place) * by) });
  }
}
