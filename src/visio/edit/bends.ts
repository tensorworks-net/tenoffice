// The places that a line goes through between its two ends. A connector mostly finds its own way; one that was bent by hand,
// as the arrows of Excalidraw are, keeps to its bends: when a shape that it holds on to is moved, only that end goes along.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { cells } from '../blank.ts';
import { placeOf } from '../formula/parse.ts';
import { isCurve, type Point } from '../formula/value.ts';
import type { Cell, Row, VisioDocument } from '../model.ts';
import { boardOf, sizeOf } from '../resolve/pages.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { fromPage } from '../resolve/transform.ts';
import { isGuarded, nothing, putCell, rounded, selectShapes, viewAt, type ShapeSelection } from './context.ts';
import { isLine, pointInDrawing, setEnd } from './frames.ts';
import { routeKeys } from './jumps.ts';

const GEOMETRY = 'Geometry1', MANY = 60;   // points. More of them stand in one cell

export interface Way { readonly points: readonly Point[]; readonly curved: boolean } // in inches, from the shape's own lower left

const SOFT = 2;                             // in ConLineRouteExt: it bends softly, or would if it had a bend
const CURVES = new Set(['NURBSTo', 'RelCubBezTo', 'RelQuadBezTo', 'SplineStart']);

// Where each piece of the first geometry of a shape ends. Undefined if it has none, or several lines in it.
export function wayOf(view: SheetView): Way | undefined {
  const points: Point[] = [], width = view.number('Width'), height = view.number('Height');
  let curved = false;
  for (const [i, row] of (routeKeys(view) ?? view.rows(GEOMETRY)).entries()) {
    const type = view.rowType(GEOMETRY, row) ?? 'LineTo', at = (cell: string): number => view.number(placeOf(cell, GEOMETRY, row)), isRelative = type.startsWith('Rel');
    if (type.endsWith('MoveTo') !== (i === 0) || /^(?:Ellipse|InfiniteLine)$/.test(type)) return undefined;
    curved ||= CURVES.has(type);
    if (type === 'PolylineTo') {
      const curve = view.value(placeOf('A', GEOMETRY, row)), [xIn = 1, yIn = 1, ...rest] = curve !== undefined && isCurve(curve) ? curve.numbers : [];
      for (let k = 0; k + 1 < rest.length; k += 2) points.push({ x: rest[k]! * (xIn ? 1 : width), y: rest[k + 1]! * (yIn ? 1 : height) });
    }
    points.push(isRelative ? { x: at('X') * width, y: at('Y') * height } : { x: at('X'), y: at('Y') });
  }
  return points.length > 1 ? { points, curved: curved || (points.length === 2 && view.number('ConLineRouteExt') === SOFT) } : undefined;
}

export type Piece = readonly [first: Point, second: Point, to: Point]; // a Bézier curve from where the last one ended

// A curve through all of them: at each it goes the way that leads from the one before to the one after.
export function curveThrough(points: readonly Point[]): Piece[] {
  return points.slice(1).map((to, i): Piece => {
    const from = points[i]!, before = points[i - 1] ?? from, after = points[i + 2] ?? to;
    return [{ x: from.x + (to.x - before.x) / 6, y: from.y + (to.y - before.y) / 6 }, { x: to.x - (after.x - from.x) / 6, y: to.y - (after.y - from.y) / 6 }, to];
  });
}

const cell = (value: number): Cell => ({ value: rounded(value) }), spot = ({ x, y }: Point): Readonly<Record<string, Cell>> => ({ X: cell(x), Y: cell(y) });

// The rows of a geometry that goes this way, in inches: of lines, whose size may be nothing at all.
export function wayRows({ points, curved }: Way): Row[] {
  const [first = { x: 0, y: 0 }, ...rest] = points, last = rest.at(-1) ?? first, start: Row = { type: 'MoveTo', cells: spot(first) }, bend = ({ x, y }: Point): string => `${rounded(x)},${rounded(y)},0,1`;
  if (curved && rest.length > 1) {
    return [start, ...curveThrough(points).map(([one, two, to]): Row => {
      const formula = `NURBS(1,3,1,1,${bend(one)},${bend(two)})`;
      return { type: 'NURBSTo', cells: { ...spot(to), A: cell(0), B: cell(1), C: cell(0), D: cell(1), E: { value: formula, unit: 'NURBS', formula } } };
    })];
  }
  if (rest.length < MANY) return [start, ...rest.map((point): Row => ({ type: 'LineTo', cells: spot(point) }))];
  const formula = `POLYLINE(1,1,${rest.slice(0, -1).map(({ x, y }) => `${rounded(x)},${rounded(y)}`).join(',')})`;
  return [start, { type: 'PolylineTo', cells: { ...spot(last), A: { value: formula, unit: 'POLYLINE', formula } } }];
}

// The same by parts of the size, for shapes that are made larger as others are.
export function shareRows({ points, curved }: Way, width: number, height: number): Row[] {
  const share = ({ x, y }: Point): Point => ({ x: width ? x / width : 0, y: height ? y / height : 0 }), all = points.map(share), [first = { x: 0, y: 0 }, ...rest] = all;
  const start: Row = { type: 'RelMoveTo', cells: spot(first) };
  if (curved && rest.length > 1) return [start, ...curveThrough(all).map(([one, two, to]): Row => ({ type: 'RelCubBezTo', cells: { ...spot(to), A: cell(one.x), B: cell(one.y), C: cell(two.x), D: cell(two.y) } }))];
  if (rest.length < MANY) return [start, ...rest.map((point): Row => ({ type: 'RelLineTo', cells: spot(point) }))];
  const short = (value: number): string => String(Math.round(value * 1e9) / 1e9), formula = `POLYLINE(0,0,${rest.slice(0, -1).map(({ x, y }) => `${short(x)},${short(y)}`).join(',')})`, last = rest.at(-1)!;
  // The last point has no relative form in this row, so it says by formulas that it is a part of the size
  const end = (along: string, by: number, size: number): Cell => ({ value: rounded(by * size), formula: `${along}*${rounded(by)}` });
  return [start, { type: 'PolylineTo', cells: { X: end('Width', last.x, width), Y: end('Height', last.y, height), A: { value: formula, unit: 'POLYLINE', formula } } }];
}

// Where the text of a line stands: on its middle bend, or on the middle of its middle piece.
export function midOf({ points, curved }: Way): Point {
  const half = points.length / 2;
  if (points.length % 2) return points[Math.floor(half)]!;
  const from = points[half - 1]!, to = points[half]!;
  if (!curved || points.length < 3) return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const [one, two] = curveThrough(points)[half - 1]!;
  return { x: (from.x + 3 * one.x + 3 * two.x + to.x) / 8, y: (from.y + 3 * one.y + 3 * two.y + to.y) / 8 };
}

// ---- how far an end stays away from what it holds on to ----

export interface Stand { readonly aim?: Point; readonly gap: number } // `aim`: the place in the other shape that it points at, by parts of its size from the top left. `gap` in inches

export const standCell = (end: 'Begin' | 'End') => placeOf('Value', 'User', `board${end}`);
const USUAL_GAP = 5 / 96;

export function standOf(view: SheetView, end: 'Begin' | 'End'): Stand {
  const [gap, x, y] = view.string(standCell(end)).split(' ').map(Number);
  if (gap === undefined || !Number.isFinite(gap) || !view.string(standCell(end)).trim()) return { gap: boardOf(view) ? USUAL_GAP : 0 };
  return { gap: Math.max(0, gap), ...(x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y) && { aim: { x, y } }) };
}
export const standText = ({ gap, aim }: Stand): string => [gap, ...(aim ? [aim.x, aim.y] : [])].map((value) => String(Math.round(value * 1e6) / 1e6)).join(' ');

// ---- when its ends are moved ----

const NEAR = 1e-7;
const isNear = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < NEAR && Math.abs(a.y - b.y) < NEAR, less = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const endIn = (view: SheetView, end: 'Begin' | 'End'): Point => ({ x: view.number(`${end}X`), y: view.number(`${end}Y`) });

// Its bends after its ends have gone from where they were in `before` to where they are in `now`, in the system of `now`. They stay
// where they are on the page, unless all of the line was turned or made larger. Undefined: nothing in it has changed.
export function bentAnew(before: SheetView, now: SheetView, isHeld: boolean): Way | undefined {
  const way = wayOf(before), [from, to] = [endIn(before, 'Begin'), endIn(before, 'End')], [begin, end] = [endIn(now, 'Begin'), endIn(now, 'End')], a = less(begin, from), b = less(end, to);
  if (!way || (isNear(a, b) && isNear(way.points.at(-1)!, less(end, begin)))) return undefined;
  const all = !isHeld && !isNear(a, { x: 0, y: 0 }) && !isNear(b, { x: 0, y: 0 }) && !isNear(a, b), old = less(to, from), next = less(end, begin), long = Math.hypot(old.x, old.y), isTurned = Math.abs(long - Math.hypot(next.x, next.y)) < 1e-6 * Math.max(1, long);
  const cos = long ? (old.x * next.x + old.y * next.y) / (long * long) : 1, sin = long ? (old.x * next.y - old.y * next.x) / (long * long) : 0, wide = Math.abs(old.x) > NEAR ? next.x / old.x : 1, high = Math.abs(old.y) > NEAR ? next.y / old.y : 1;
  const place = (point: Point): Point => {
    if (!all) return less(point, a);
    return isTurned ? { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos } : { x: point.x * wide, y: point.y * high };
  };
  return { points: [{ x: 0, y: 0 }, ...way.points.slice(1, -1).map(place), next], curved: way.curved };
}

export function putWay(draft: Draft<VisioDocument>, path: Path, view: SheetView, way: Way): void {
  const rows = Object.fromEntries(wayRows(way).map((row, i) => [String(i + 1), row]));
  draft.set([...path, 'sections', GEOMETRY], { cells: view.sheet.sections[GEOMETRY]?.cells ?? cells({ NoFill: 1, NoLine: 0, NoShow: 0, NoSnap: 0, NoQuickDrag: 0 }), rows });
  if (!view.hasRow('Control', 'TextPosition')) return;
  const middle = midOf(way);
  for (const [name, value] of [['X', middle.x], ['Y', middle.y]] as const) putCell(draft, path, placeOf(name, 'Control', 'TextPosition'), cell(value));
}

// ---- by hand ----

type Spot = readonly [x: number, y: number];

const isHeld = (view: SheetView, end: 'Begin' | 'End'): boolean => /_WALKGLUE|\bPNT\(/i.test(view.find(placeOf(`${end}X`))?.formula ?? '');
const guarded = (formula: string): Cell => ({ value: 0, formula: `GUARD(${formula})` });
// What makes a line keep to its bends: it is measured from its beginning, neither turned nor mirrored.
export const BENT: Readonly<Record<string, Cell>> = {
  PinX: guarded('(BeginX+EndX)/2'), PinY: guarded('(BeginY+EndY)/2'), Width: guarded('EndX-BeginX'), Height: guarded('EndY-BeginY'), LocPinX: guarded('Width*0.5'), LocPinY: guarded('Height*0.5'),
  Angle: guarded('0DA'), FlipX: guarded('FALSE'), FlipY: guarded('FALSE'), ...cells({ ObjType: 2, ConFixedCode: 2, ShapeRouteStyle: 2 }),
};

// Leads a line through these places on the page, the first and the last of which are its ends. An end that holds on to a shape goes
// on doing so. `curved`: it bends softly. Default: as it did.
export function setBends(drawing: VisioDocument, path: Path, points: readonly Spot[], { curved }: { readonly curved?: boolean } = {}): Edit<ShapeSelection> {
  const view = viewAt(drawing, path), selection = selectShapes(path);
  if (!view?.shape || !isLine(view) || points.length < 2 || !points.flat().every(Number.isFinite)) return nothing(selection);
  const draft = new Draft(drawing), page = sizeOf(drawing, view.page.contents), places = points.map((point) => { const at = pointInDrawing(point, page); return view.parent ? fromPage(view.parent, at) : at; });
  for (const [end, at] of [['Begin', 0], ['End', points.length - 1]] as const) if (isHeld(view, end)) places[at] = endIn(view, end); else setEnd(draft, path, end, points[at]!, view);
  for (const [name, one] of Object.entries(BENT)) if (!isGuarded(view, name)) putCell(draft, path, placeOf(name), one);
  if (curved !== undefined) putCell(draft, path, placeOf('ConLineRouteExt'), cell(curved ? SOFT : 1));
  putWay(draft, path, view, { points: places.map((place) => less(place, places[0]!)), curved: curved ?? wayOf(view)?.curved ?? false });
  return { ops: draft.ops, selection };
}
