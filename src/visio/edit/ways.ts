// The way that a line takes, led by hand. A line finds its own way until somebody takes hold of it: then it stays where it was
// put, and only its ends go along with their shapes, until it is told to find its way again.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, VisioDocument } from '../model.ts';
import { boardOf, sizeOf } from '../resolve/pages.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { curveThrough, setBends, standCell, wayOf } from './bends.ts';
import { cellPath, contentsAt, isLocked, nothing, pickedIn, placeIn, putCell, viewAt, type ShapeSelection } from './context.ts';
import { endsOf, isLine, setEnd } from './frames.ts';
import { hold, holdOf, isConnector, isSquare, keepWay, reroute, wayOnPage, type End } from './glue.ts';
import type { Point } from './route.ts';

export type Route = 'corners' | 'straight' | 'curved';

const STUB = 18, NEAR = 4;                 // points: how far a line goes on in front of a shape before it turns aside, and where it snaps to a piece beside it
const SAME = 0.05;

const middle = ([ax, ay]: Point, [bx, by]: Point): Point => [(ax + bx) / 2, (ay + by) / 2];
const lineAt = (drawing: VisioDocument, path: Path): SheetView | undefined => { const view = path.length > 2 ? viewAt(drawing, path) : undefined; return view?.shape && isLine(view) ? view : undefined; };

interface Led { readonly points: readonly Point[]; readonly curved: boolean; readonly square: boolean }
function ledAt(drawing: VisioDocument, path: Path): Led | undefined {
  const view = lineAt(drawing, path), way = view && isConnector(view) ? wayOnPage(view, sizeOf(drawing, view.page.contents)) : undefined;
  if (!view || !way) return undefined;
  const isDirect = [2, 16].includes(view.number('ShapeRouteStyle') || view.page.sheet.number('RouteStyle'));
  return { ...way, square: !way.curved && !isDirect && boardOf(view) === undefined && isSquare(way.points) };
}

// Where a connector can be taken to lead it another way, on the page: of one with corners the middle of each piece, which goes
// aside as a whole; of others each place where it bends, and between these the middle, where it would bend as well.
export function bendsOf(drawing: VisioDocument, path: Path): readonly Point[] {
  const led = ledAt(drawing, path);
  if (!led) return [];
  const { points, curved, square } = led;
  if (square) return points.slice(1).map((to, i) => middle(points[i]!, to));
  const pieces = curved && points.length > 2 ? curveThrough(points.map(([x, y]) => ({ x, y }))) : undefined;
  return points.slice(1).flatMap((to, i): Point[] => {
    const from = points[i]!, piece = pieces?.[i], half: Point = piece ? [(from[0] + 3 * piece[0].x + 3 * piece[1].x + to[0]) / 8, (from[1] + 3 * piece[0].y + 3 * piece[1].y + to[1]) / 8] : middle(from, to);
    return i === points.length - 2 ? [half] : [half, to];
  });
}

// Takes one of `bendsOf` to another place on the page. A bend that is put in line with those beside it is gone.
export function moveBend(drawing: VisioDocument, path: Path, index: number, to: Point): Edit<ShapeSelection> {
  const view = lineAt(drawing, path), led = ledAt(drawing, path), selection: ShapeSelection = { shapes: [{ path }] };
  if (!view || !led || !to.every(Number.isFinite) || index < 0 || index >= bendsOf(drawing, path).length) return nothing(selection);
  const { points, curved, square } = led, next = square ? aside(points, index, to, { begin: holdOf(view, 'Begin') !== undefined, end: holdOf(view, 'End') !== undefined }) : bent(points, index, to, curved);
  if (next.length === points.length && next.every((point, i) => Math.hypot(point[0] - points[i]![0], point[1] - points[i]![1]) < SAME)) return nothing(selection);
  if (boardOf(view)) return setBends(drawing, path, next);
  const draft = new Draft(drawing);
  keepWay(draft, path, next, curved);
  return { ops: draft.ops, selection };
}

function bent(points: readonly Point[], index: number, to: Point, curved: boolean): readonly Point[] {
  const at = Math.floor(index / 2) + 1, next = index % 2 ? points.with(at, to) : points.toSpliced(at, 0, to), [ax, ay] = next[at - 1]!, [bx, by] = next[at + 1]!, long = Math.hypot(bx - ax, by - ay);
  const off = long ? Math.abs((to[0] - ax) * (by - ay) - (to[1] - ay) * (bx - ax)) / long : Infinity, along = long ? ((to[0] - ax) * (bx - ax) + (to[1] - ay) * (by - ay)) / (long * long) : 0;
  return !curved && off < NEAR && along > 0 && along < 1 ? next.toSpliced(at, 1) : next;
}

// A piece of a way with corners goes aside, and those before and after it get longer or shorter. The first and the last begin at a
// shape, so a little of them stays there.
function aside(points: readonly Point[], index: number, to: Point, isHeld: { readonly begin: boolean; readonly end: boolean }): readonly Point[] {
  const a = points[index]!, b = points[index + 1]!, axis = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]) ? 0 : 1, along = 1 - axis, put = (point: Point, at: number): Point => (axis === 0 ? [at, point[1]] : [point[0], at]);
  const near = [index - 2, index + 2].flatMap((i) => (points[i] && points[i + 1] ? [points[i]![axis]!] : [])).find((at) => Math.abs(at - to[axis]) < NEAR), at = near ?? to[axis];
  const isFirst = index === 0, isLast = index === points.length - 2, long = Math.abs(b[along]! - a[along]!), stub = Math.min(STUB, long / (isFirst && isLast ? 3 : 2)), way = Math.sign(b[along]! - a[along]!);
  const ahead = (point: Point, by: number): Point => (along === 0 ? [point[0] + by, point[1]] : [point[0], point[1] + by]);
  const from = isFirst ? [a, ...(isHeld.begin ? [ahead(a, way * stub)] : [])] : [], back = isLast ? [...(isHeld.end ? [ahead(b, -way * stub)] : []), b] : [];
  const first = from.at(-1) ?? a, last = back[0] ?? b;
  return tidied([...points.slice(0, isFirst ? 0 : index), ...from, put(first, at), put(last, at), ...back, ...points.slice(isLast ? points.length : index + 2)]);
}

// Without places that are there twice, or in the middle of a straight piece.
function tidied(points: readonly Point[]): readonly Point[] {
  const all: Point[] = [];
  for (const [i, point] of points.entries()) {
    const last = all.at(-1);
    if (last && Math.hypot(last[0] - point[0], last[1] - point[1]) < SAME) { if (i === points.length - 1 && all.length > 1) all[all.length - 1] = point; else if (i < points.length - 1) continue; }
    const before = all.at(-2), corner = all.at(-1);
    if (before && corner && ([0, 1] as const).some((axis) => Math.abs(before[axis] - corner[axis]) < SAME && Math.abs(corner[axis] - point[axis]) < SAME)) all.pop();
    all.push(point);
  }
  return all.length > 1 ? all : points;
}

// ---- how lines go ----

const cell = (value: number): Cell => ({ value });
const LEADS: Readonly<Record<Route, Readonly<Record<string, Cell>>>> = {
  corners: { ShapeRouteStyle: cell(1), ConLineRouteExt: cell(1) }, straight: { ShapeRouteStyle: cell(16), ConLineRouteExt: cell(1) }, curved: { ShapeRouteStyle: cell(1), ConLineRouteExt: cell(2) },
};

export function routeOf(view: SheetView): Route {
  if ((view.number('ConLineRouteExt') || view.page.sheet.number('LineRouteExt')) === 2) return 'curved';
  const way = isConnector(view) ? view.number('ShapeRouteStyle') || view.page.sheet.number('RouteStyle') : 2;
  return way === 2 || way === 16 ? 'straight' : 'corners';
}

const linesIn = (drawing: VisioDocument, selection: ShapeSelection): { readonly path: Path; readonly view: SheetView }[] => pickedIn(drawing, selection).filter(({ view }) => isLine(view) && wayOf(view));

// Leads lines from one end to the other straight, with corners, or in a curve. What was led by hand finds its own way again.
export function setRoute(drawing: VisioDocument, selection: ShapeSelection, route: Route): Edit<ShapeSelection> {
  const draft = new Draft(drawing), all = linesIn(drawing, selection), led: Path[] = [];
  for (const { path, view } of all) {
    const way = boardOf(view) && route !== 'corners' ? wayOnPage(view, sizeOf(drawing, view.page.contents)) : undefined;
    if (way) {                             // on a board, where they bend is for people to say
      if (routeOf(view) !== route) draft.add(setBends(draft.document, path, view.number('ConFixedCode') === 2 ? way.points : [way.points[0]!, way.points.at(-1)!], { curved: route === 'curved' }).ops);
      continue;
    }
    led.push(path);
    for (const [name, one] of Object.entries({ ...(isConnector(view) ? {} : { ObjType: cell(2) }), ...LEADS[route] })) if (view.number(name) !== one.value) putCell(draft, path, placeOf(name), one);
    letFree(draft, path, view);
  }
  if (draft.ops.length) reroute(draft, led);
  return { ops: draft.ops, selection };
}

export function letFree(draft: Draft<VisioDocument>, path: Path, view: SheetView): void {
  if (!view.number('ConFixedCode')) return;
  putCell(draft, path, placeOf('ConFixedCode'), undefined);
  if (viewAt(draft.document, path)!.number('ConFixedCode')) putCell(draft, path, placeOf('ConFixedCode'), cell(0));
}

// Lets lines find their ways again: the selected ones, or all of a page.
export function resetRoutes(drawing: VisioDocument, selection: ShapeSelection, page?: Path): Edit<ShapeSelection> {
  const draft = new Draft(drawing), contents = page && contentsAt(drawing, page);
  const all = contents ? [...pageSheets(drawing, contents).all()].flatMap((view) => { const path = isLine(view) ? placeIn(contents, view.id) : undefined; return path ? [{ path: [...page.slice(0, 2), ...path], view }] : []; }) : linesIn(drawing, selection), lines = all.filter(({ view }) => isConnector(view));
  for (const { path, view } of lines) letFree(draft, path, view);
  reroute(draft, lines.map(({ path }) => path));
  return { ops: draft.ops, selection };
}

// Lets a line begin where it ends: its arrows point the other way then. Its way stays.
export function reverseLines(drawing: VisioDocument, selection: ShapeSelection): Edit<ShapeSelection> {
  const draft = new Draft(drawing);
  for (const { path, view } of linesIn(drawing, selection)) {
    if (isLocked(view, 'Begin') || isLocked(view, 'End')) continue;
    const page = sizeOf(drawing, view.page.contents), [begin, end] = endsOf(view, page), holds = { Begin: holdOf(view, 'End'), End: holdOf(view, 'Begin') }, way = isConnector(view) ? wayOnPage(view, page) : undefined, stands = { Begin: standAt(draft, path, 'End'), End: standAt(draft, path, 'Begin') };
    for (const one of ['Begin', 'End'] as const) hold(draft, path, one, undefined);
    for (const [one, at] of [['Begin', end], ['End', begin]] as const) {
      setEnd(draft, path, one, at, viewAt(draft.document, path));
      if (holds[one]) hold(draft, path, one, holds[one]);
      if (stands[one]) putCell(draft, path, standCell(one), stands[one]);
    }
    if (way && view.number('ConFixedCode') >= 2) { const code = draft.get<Cell>([...path, 'cells', 'ConFixedCode']); keepWay(draft, path, way.points.toReversed(), way.curved); if (code) draft.set([...path, 'cells', 'ConFixedCode'], code); }
  }
  return { ops: draft.ops, selection };
}
const standAt = (draft: Draft<VisioDocument>, path: Path, end: End): Cell | undefined => draft.get<Cell>(cellPath(path, standCell(end)));

// ---- where they cross ----

const WHICH = { none: 0, across: 1, upright: 2, last: 3, upper: 4, lower: 5 } as const;
const STYLES = { arc: 1, gap: 2, square: 3, corner: 4, threeSides: 5, fourSides: 6, fiveSides: 7, sixSides: 8, sevenSides: 9 } as const;
const ACROSS = { default: 0, up: 1, down: 2 } as const, UPRIGHT = { default: 0, left: 1, right: 2 } as const;
const OWN = { page: 0, never: 1, always: 2, other: 3, neither: 4 } as const;
export interface PageJumps {
  readonly which: keyof typeof WHICH;
  readonly style: keyof typeof STYLES;
  readonly horizontal?: keyof typeof ACROSS;
  readonly vertical?: keyof typeof UPRIGHT;
  readonly factorX?: number;                // as fractions of the spacing between lines
  readonly factorY?: number;
}
const nameOf = <K extends string>(all: Readonly<Record<K, number>>, value: number, usual: K): K => (Object.keys(all) as K[]).find((name) => all[name] === value) ?? usual;

export const pageJumpsOf = ({ sheet }: PageSheets): Required<PageJumps> => ({
  which: nameOf(WHICH, sheet.number('LineJumpCode', WHICH.across), 'upper'), style: nameOf(STYLES, sheet.number('LineJumpStyle'), 'arc'),
  horizontal: nameOf(ACROSS, sheet.number('PageLineJumpDirX'), 'default'), vertical: nameOf(UPRIGHT, sheet.number('PageLineJumpDirY'), 'default'),
  factorX: sheet.number('LineJumpFactorX', 2 / 3), factorY: sheet.number('LineJumpFactorY', 2 / 3),
});
export function setPageJumps<S>(drawing: VisioDocument, selection: S, index: number, { which, style, horizontal, vertical, factorX, factorY }: Partial<PageJumps>): Edit<S> {
  const page: Path = ['pages', index], contents = contentsAt(drawing, page), draft = new Draft(drawing);
  if (!contents) throw new RangeError(`There is no page ${index}`);
  const now = pageJumpsOf(pageSheets(drawing, contents));
  const put = (name: string, value: number) => putCell(draft, [...page, 'sheet'], placeOf(name), cell(value));
  if (which !== undefined && which !== now.which) put('LineJumpCode', WHICH[which]);
  if (style !== undefined && style !== now.style) put('LineJumpStyle', STYLES[style]);
  if (horizontal !== undefined && horizontal !== now.horizontal) put('PageLineJumpDirX', ACROSS[horizontal]);
  if (vertical !== undefined && vertical !== now.vertical) put('PageLineJumpDirY', UPRIGHT[vertical]);
  for (const [name, size, old] of [['LineJumpFactorX', factorX, now.factorX], ['LineJumpFactorY', factorY, now.factorY]] as const) if (size !== undefined && size !== old) {
    if (!Number.isFinite(size) || size < 0) throw new RangeError('A jump size must be a non-negative number');
    put(name, size);
  }
  return { ops: draft.ops, selection };
}

// A line can also request that the other connector jump, or that neither do so.
export function setLineJumps(drawing: VisioDocument, selection: ShapeSelection, how: keyof typeof OWN): Edit<ShapeSelection> {
  const draft = new Draft(drawing);
  for (const { path, view } of linesIn(drawing, selection)) if (view.number('ConLineJumpCode') !== OWN[how]) putCell(draft, path, placeOf('ConLineJumpCode'), cell(OWN[how]));
  return { ops: draft.ops, selection };
}
export const lineJumpsOf = (view: SheetView): keyof typeof OWN => nameOf(OWN, view.number('ConLineJumpCode'), 'page');
