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
import { boardOf, INCH, matrixOnPage, sizeOf, type PageSize } from '../resolve/pages.ts';
import type { Cell, Connect, Contents, Row, VisioDocument, VisioShape } from '../model.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { byId, pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { fromPage, toPage } from '../resolve/transform.ts';
import { goesInto, spreadApart, type Lane } from './apart.ts';
import { bentAnew, putWay, standOf, wayOf, wayRows } from './bends.ts';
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

function byIndex(view: SheetView, id: string, index: number): string {
  const key = String(index), target = view.page.get(id);
  if (!target || target.hasRow('Connection', key)) return key;
  // Some VDX writers supply only a row name. Keep gaps in numbered
  // sections, where the index is the row ID and not its sorted position.
  const name = target.rows('Connection')[index];
  return name && !/^\d+$/.test(name) ? name : key;
}

export function holdOf(view: SheetView, end: End): Hold | undefined {
  const connect = connectsOf(view.page.contents, view.id).find((one) => fromCellOf(one) === `${end}X`);
  if (connect) {
    const { to, toCell, toPart } = connect, site = /^Connections\.(?:X(\d+)|(.+)\.X)$/i.exec(toCell ?? '');
    const index = site?.[1] !== undefined ? Number(site[1]) - 1 : !toCell && toPart !== undefined ? toPart - FIRST_POINT : -1;
    const row = index >= 0 ? byIndex(view, to, index) : site?.[2];
    return { shape: connect.to, ...(row !== undefined && { site: row }) };
  }
  const formula = view.find(placeOf(`${end}X`))?.formula ?? '';
  const [, id, number, name] = /\bSheet\.(\d+)!Connections\.(?:X(\d+)\b|([\w.]+)\.X\b)/i.exec(formula) ?? [];
  return id === undefined ? undefined : { shape: id, site: name ?? byIndex(view, id, Number(number) - 1) };
}

export type EndPlace = Hold | readonly [x: number, y: number]; // points on the page

// What a line says of an end that holds on to a shape: to other programs, and in its cells.
export function fastened(id: string, end: End, { shape, site }: Hold, namedIndex = 0): { readonly connect: Connect; readonly formula: string; readonly trigger: Cell } {
  const number = Number(site), isWhole = site === undefined, name = `Connections.${Number.isInteger(number) ? `X${number + 1}` : `${site}.X`}`, place = `Sheet.${shape}!${name}`, formula = isWhole ? `_WALKGLUE(${TRIGGERS[end]},${TRIGGERS[end === 'Begin' ? 'End' : 'Begin']},WalkPreference)` : `PAR(PNT(${place},${place.replace(/\.X(\d*)$/, '.Y$1')}))`;
  return {
    connect: { from: id, fromCell: `${end}X`, fromPart: PARTS[end], to: shape, toCell: isWhole ? 'PinX' : name, toPart: isWhole ? WHOLE : FIRST_POINT + (Number.isInteger(number) ? number : namedIndex) },
    formula, trigger: { value: 2, formula: `_XFTRIGGER(Sheet.${shape}!EventXFMod)` },
  };
}

// Fastens an end, or lets it go. Where it is then, `follow` says.
export function hold(draft: Draft<VisioDocument>, path: Path, end: End, to: Hold | undefined, page?: PageSheets): void {
  const { id } = draft.get<VisioShape>(path)!, list = [...path.slice(0, 2), 'connects'], cell = `${end}X`, connects = draft.get<readonly Connect[]>(list) ?? [];
  const at = connects.findIndex((one) => one.from === id && fromCellOf(one) === cell);
  const target = to?.site && !Number.isInteger(Number(to.site)) ? (page ?? viewAt(draft.document, path)?.page)?.get(to.shape) : undefined;
  const key = target && to?.site && target.address(placeOf('X', 'Connection', to.site)).row;
  const index = key && target ? (/^\d+$/.test(key) ? Number(key) : Math.max(0, target.rows('Connection').indexOf(key))) : 0;
  const said = to && fastened(id, end, to, index);
  if (at >= 0) {
    const old = connects[at]!;
    // Cell.GlueTo can record both coordinates of an end at a guide.
    // On release, remove the companion record without touching the other end.
    if (old.toCell === 'Angle' || old.toPart === 4) {
      for (let i = connects.length - 1; i >= 0; i--) {
        const one = connects[i]!;
        if (i === at || (one.from === id && one.to === old.to && fromCellOf(one) === end + 'Y')) draft.remove(list, i);
      }
    } else draft.remove(list, at);
  }
  if (said) { if (draft.get(list) === undefined) draft.set(list, [said.connect]); else draft.insert(list, draft.get<readonly Connect[]>(list)!.length, [said.connect]); }
  for (const axis of ['X', 'Y'] as const) {
    const own = draft.get<Cell>([...path, 'cells', end + axis])?.value;
    putCell(draft, path, placeOf(end + axis), { value: typeof own === 'number' ? own : rounded(viewAt(draft.document, path)!.number(end + axis)), ...(said && { formula: said.formula }) });
  }
  const stand = [...path, 'sections', 'User', 'rows', `board${end}`];
  if (draft.get(stand) !== undefined) draft.set(stand, undefined); // how it stood there says nothing here
  putCell(draft, path, placeOf(TRIGGERS[end]), said?.trigger);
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
export function edgeOf(view: SheetView, page: PageSize): readonly Polyline[] {
  const matrix = matrixOnPage(view, page), paths = outlinesOf(view, page.scale).flatMap(({ path }) => transformPath(path, matrix)), width = view.number('Width') * page.scale, height = view.number('Height') * page.scale;
  return flatten(paths.length ? paths : transformPath([['M', 0, 0], ['L', width, 0], ['L', width, height], ['L', 0, height], ['Z']], matrix), 0.5);
}

// Where a straight way from outside first comes to an outline.
export function meets(lines: readonly Polyline[], [ax, ay]: Point, [bx, by]: Point): Point | undefined {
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

// What lines cost more that do not go as is usual in a kind of chart, by the numbers in RouteStyle. In a tree and in charts of who
// works for whom they go from one side to the one that faces it, and in a flow chart with the stream: one that leads back goes
// around on a side.
const TREES: ReadonlyMap<number, 0 | 1> = new Map([[3, 1], [4, 0], [7, 1], [8, 0], [10, 1], [11, 0], [14, 1], [15, 0]]), FLOWS: ReadonlyMap<number, readonly [Side, Side]> = new Map([[5, ['bottom', 'top']], [6, ['right', 'left']], [12, ['top', 'bottom']], [13, ['left', 'right']]]);
const ACROSS: Readonly<Record<Side, 0 | 1>> = { left: 0, right: 0, top: 1, bottom: 1 }, AGAINST = 300, ASIDE = 90, INTO_SIDE = 150, AROUND = 300; // the side of a wide shape is nearer than its top
type Leaving = { readonly at: Point; readonly side?: Side };
function usualIn(style: number): (a: Leaving, b: Leaving) => number {
  const axis = TREES.get(style), flow = FLOWS.get(style);
  if (axis !== undefined) return ({ side: a }, { side: b }) => (a && ACROSS[a] !== axis ? AROUND : 0) + (b && ACROSS[b] !== axis ? AROUND : 0);
  if (!flow) return () => 0;
  const [out, into] = flow;
  return (a, b) => {
    if (!a.side || !b.side) return 0;
    const turned = (a.side === out ? 0 : a.side === into ? AGAINST : ASIDE) + (b.side === into ? 0 : b.side === out ? AGAINST : INTO_SIDE);
    // `costOf` takes it for impossible to leave one and come to the other on the same side
    return a.side === b.side && ACROSS[a.side] !== ACROSS[out] ? turned + 2 * ROOM + 60 + Math.abs(b.at[0] - a.at[0]) + Math.abs(b.at[1] - a.at[1]) - costOf(a, b) : turned;
  };
}

// ---- following ----

const STRAIGHT_STYLES: ReadonlySet<number> = new Set([2, 16]), CURVED = 2, NEVER = 2;
export const isConnector = (view: SheetView): boolean => view.number('ObjType') === 2;

interface Held { readonly end: End; readonly to: Hold; readonly view: SheetView | undefined }
const heldBy = (view: SheetView): Held[] => ENDS.flatMap((end) => {
  const to = holdOf(view, end), target = to && view.page.get(to.shape);
  // A guide is an infinite line, not a box. Its INTERSECTX/Y formulas
  // have already placed the end, often against a second guide as well.
  return to && target?.type !== 'guide' ? [{ end, to, view: target }] : [];
});

export const isWhereItWas = (now: SheetView, before: SheetView | undefined): boolean => {
  let a: SheetView | undefined = now, b = before;
  while (a?.shape) { if (!b?.shape || a.identity !== b.identity) return false; a = a.parent; b = b.parent; }
  return true;
};

// What lines go by, of a shape that they hold on to and of themselves: a line is left as it is when something has another color
// or another text, also one that was led by rules that are not known here.
const GOES_BY = ['PinX', 'PinY', 'LocPinX', 'LocPinY', 'Width', 'Height', 'Angle', 'FlipX', 'FlipY', 'BeginX', 'BeginY', 'EndX', 'EndY', 'ObjType', 'ShapeRouteStyle', 'ConFixedCode', 'ConLineRouteExt'].map((name) => placeOf(name));
const standings = new WeakMap<object, string>(), fine = (value: number): number => Math.round(value * 1e5) / 1e5 + 0;
function standingOf(view: SheetView): string {
  let known = standings.get(view.identity);
  if (known === undefined) {
    const points = view.rows('Connection').map((key) => [key, ...['X', 'Y', 'DirX', 'DirY'].map((name) => view.number(placeOf(name, 'Connection', key)))]), stands = view.rows('User').filter((key) => key.startsWith('board')).map((key) => [key, view.string(placeOf('Value', 'User', key))]);
    known = JSON.stringify([GOES_BY.map((place) => view.number(place)), points, stands, outlinesOf(view, 72).map(({ path }) => path)], (_, value: unknown) => (typeof value === 'number' ? fine(value) : value));
    standings.set(view.identity, known);
  }
  return known;
}
const isAlike = (a: SheetView, b: SheetView | undefined): boolean => b !== undefined && (a.identity === b.identity || standingOf(a) === standingOf(b));
const standsAsBefore = (now: SheetView, before: SheetView | undefined): boolean => {
  let a: SheetView | undefined = now, b = before;
  while (a?.shape) { if (!b?.shape || !isAlike(a, b)) return false; a = a.parent; b = b.parent; }
  return true;
};
const isHeldAsBefore = (now: SheetView, before: SheetView): boolean => ENDS.every((end) => { const a = holdOf(now, end), b = holdOf(before, end); return a?.shape === b?.shape && a?.site === b?.site; });

// Whether a page that was not there before is a copy of another one, where everything is where it was.
export const isCopy = (before: VisioDocument, page: Contents): boolean => page.shapes.length > 0 && before.pages.some(({ shapes: [first] }) => first?.cells === page.shapes[0]!.cells);

// Whether a line that keeps its way is only taken along by the group that it is in, with all that it holds on to.
const isCarried = (view: SheetView, was: SheetView, held: readonly Held[], past: PageSheets | undefined): boolean =>
  isFixed(view) && view.parent !== undefined && isAlike(view, was) && held.every(({ view: other }) => other !== undefined && other.parent?.id === view.parent?.id && isAlike(other, past?.get(other.id)));

// Leads all lines anew that hold on to something that has changed since `before`, or that have changed themselves. First it
// is found out where each has to go, then all get their ends, and then their ways: so the page is looked at only twice,
// however many lines there are.
export function follow(draft: Draft<VisioDocument>, before: VisioDocument): boolean {
  let any = false, again = false;
  const previous = byId(before.pages);
  for (const [index, page] of draft.document.pages.entries()) {
    const old = previous.get(page.id);
    if (old === page) continue;
    const { document } = draft, sheets = pageSheets(document, page), past = old && pageSheets(before, old), aims: Aim[] = [];
    if (!old && isCopy(before, page)) continue;
    for (const view of sheets.all()) {
      const path = isLine(view) ? placeIn(page, view.id) : undefined;
      if (!path) continue;
      const held = heldBy(view), was = past?.get(view.id);
      if (!held.length && !(isConnector(view) && !standsAsBefore(view, was))) continue;
      if (was && standsAsBefore(view, was) && isHeldAsBefore(view, was) && held.every(({ view: other }) => other && standsAsBefore(other, past?.get(other.id)))) continue;
      if (was && isCarried(view, was, held, past)) continue;
      const full = ['pages', index, ...path];
      for (const { end, view: other } of held) if (!other) hold(draft, full, end, undefined);
      aims.push({ ...aimOf(document, full, view, held, was), ...(was && { was }) });
      again ||= held.some(({ view: other }) => other && isLine(other));
    }
    lead(draft, aims);
    any ||= aims.length > 0;
  }
  // Lines that hold on to lines find these where they are only now
  if (again) for (let turn = 0; turn < 3; turn++) if (!followLines(draft)) break;
  return any;
}

// Gives lines of one page their ends and their ways, apart from the others there.
function lead(draft: Draft<VisioDocument>, aims: readonly Aim[]): void {
  const apart = spread(aims);
  for (const aim of apart) sayEnds(draft, aim);
  const sized = draft.document;
  for (const aim of apart) { const now = viewAt(sized, aim.path, true)!; if (aim.points) layWay(draft, aim, now, aim.points); else stretch(draft, aim, now); }
}

// Finds new ways for lines whatever has changed: those that kept to one, and those that something was put in the way of.
export function reroute(draft: Draft<VisioDocument>, paths: readonly Path[]): void {
  const { document } = draft, aims = paths.flatMap((path) => { const view = viewAt(document, path); return view?.shape && isLine(view) && isConnector(view) ? [aimOf(document, path, view, heldBy(view).filter((one) => one.view))] : []; });
  for (const own of Map.groupBy(aims, ({ path }) => path[1]).values()) lead(draft, own);
}

const waysOf = new WeakMap<object, { readonly page: PageSize; readonly points: readonly Point[] | undefined }>();
// The way of a line on the page, if it is one of straight pieces up and down and across.
export function cornersOf(view: SheetView, page: PageSize): readonly Point[] | undefined {
  const known = waysOf.get(view.identity);
  if (known && known.page.height === page.height && known.page.scale === page.scale && !view.parent) return known.points;
  const way = isConnector(view) ? wayOnPage(view, page) : undefined, points = way && !way.curved && isSquare(way.points) ? way.points : undefined;
  waysOf.set(view.identity, { page, points });
  return points;
}

const LINES_APART = 0.125, ALL_LINES = 1, NO_LINES = 2; // inches; and what the page says about which lines are moved
function spread(aims: readonly Aim[]): readonly Aim[] {
  const led = aims.filter(({ points }) => points && points.length > 3), [first] = led;
  if (!first) return aims;
  const { view: { page: sheets }, page } = first, how = sheets.sheet.number('LineAdjustFrom');
  if (how === NO_LINES) return aims;
  const ids = new Set(aims.map(({ view }) => view.id)), holds = (view: SheetView): Pick<Lane, 'from' | 'to'> => { const from = holdOf(view, 'Begin')?.shape, to = holdOf(view, 'End')?.shape; return { ...(from !== undefined && { from }), ...(to !== undefined && { to }) }; };
  const others = [...sheets.all()].flatMap((view): Lane[] => { const points = ids.has(view.id) || !isLine(view) ? undefined : cornersOf(view, page); return points ? [{ points, isFree: false, ...holds(view) }] : []; });
  const lanes = [...aims.filter(({ points }) => points).map(({ view, points, isKept = false }): Lane => ({ points: points!, isFree: !isKept, ...holds(view) })), ...others], gap = (axis: 'X' | 'Y'): number => Math.max(2, sheets.sheet.number(`LineToLine${axis}`, (LINES_APART * INCH) / page.scale) * page.scale);
  const ways = spreadApart(lanes, { gap: [gap('X'), gap('Y')], around: [...boxesOn(sheets, page).values()], all: how === ALL_LINES });
  let next = 0;
  return aims.map((aim) => (aim.points ? { ...aim, points: ways[next++]! } : aim));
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
  readonly was?: SheetView;                // the line before the change
  readonly page: PageSize;
  readonly held: readonly End[];
  readonly from: Point;
  readonly to: Point;
  readonly points?: readonly Point[];      // its way. Absent: it is just a line, or keeps its way
  readonly isKept?: boolean;               // somebody has said where it goes
  readonly curved: boolean;
}

// One that somebody has led by hand, and whose way stays. Visio says 3 to 6 of those that it leads anew only if that way will not do.
const isFixed = (view: SheetView): boolean => isConnector(view) && view.number('ConFixedCode') >= NEVER;
// One on a board that keeps to its bends.
const isBent = (view: SheetView): boolean => boardOf(view) !== undefined && isConnector(view) && view.number('ConFixedCode') === NEVER;
const awayFrom = ([x, y]: Point, [toX, toY]: Point, gap: number): Point => { const long = Math.hypot(toX - x, toY - y), share = long > 0 ? Math.min(gap / long, 0.5) : 0; return [x + (toX - x) * share, y + (toY - y) * share]; };

const AXES = [0, 1] as const;
const isAlong = (a: Point, b: Point, axis: 0 | 1): boolean => Math.abs(a[axis] - b[axis]) < 0.05;
export const isSquare = (points: readonly Point[]): boolean => points.every((point, i) => i === 0 || AXES.some((axis) => isAlong(point, points[i - 1]!, axis)));

// The way of a line on the page: all places where it bends, and its ends.
export function wayOnPage(view: SheetView, page: PageSize): { readonly points: readonly Point[]; readonly curved: boolean } | undefined {
  const way = wayOf(view);
  return way && { points: way.points.map((point) => pointOnPage(toPage(view, point), page)), curved: way.curved };
}

// The same way between other ends. Where it bends stays where it is, but for the first and the last place, which go along as far
// as straight pieces up and down and across need it. If both ends have gone as far, all of it has.
function between(points: readonly Point[], from: Point, to: Point, isHeld: boolean): readonly Point[] {
  const first = points[0]!, last = points.at(-1)!, inner = points.slice(1, -1), begun: Point = [from[0] - first[0], from[1] - first[1]], ended: Point = [to[0] - last[0], to[1] - last[1]], stays = ([x, y]: Point): boolean => Math.hypot(x, y) < 0.01;
  if (stays([begun[0] - ended[0], begun[1] - ended[1]])) return [from, ...inner.map(([x, y]): Point => [x + begun[0], y + begun[1]]), to];
  const spread = (value: number, axis: 0 | 1): number => { const long = last[axis] - first[axis]; return from[axis] + (Math.abs(long) > 0.05 ? (value - first[axis]) * (to[axis] - from[axis]) / long : value - first[axis]); };
  if (!isHeld && !stays(begun) && !stays(ended)) return [from, ...inner.map(([x, y]): Point => [spread(x, 0), spread(y, 1)]), to];
  const way = [from, ...inner, to];
  if (!isSquare(points) || way.length < 3) return way;
  const lead = (own: number, next: number): void => { const axis = AXES.find((one) => isAlong(points[own]!, points[next]!, one)); if (axis !== undefined) way[next] = axis === 0 ? [way[own]![0], way[next]![1]] : [way[next]![0], way[own]![1]]; };
  lead(0, 1);
  lead(way.length - 1, way.length - 2);
  return way;
}

// Which way it leaves from an end.
const sideOfWay = ([ax, ay]: Point, [bx, by]: Point): Side => (Math.abs(bx - ax) > Math.abs(by - ay) ? (bx > ax ? 'right' : 'left') : by > ay ? 'bottom' : 'top');

function aimOf(document: VisioDocument, path: Path, view: SheetView, held: readonly Held[], was?: SheetView): Aim {
  const page = sizeOf(document, view.page.contents), sheets = view.page, connects = isConnector(view), pageStyle = sheets.sheet.number('RouteStyle');
  const isStraight = !connects || STRAIGHT_STYLES.has(view.number('ShapeRouteStyle') || pageStyle), [begin, end] = endsOf(view, page), of = (one: End): Held | undefined => held.find((each) => each.end === one && each.view);
  const fixed = isFixed(view) && boardOf(view) === undefined ? wayOnPage(was && was.sheet.sections[GEOMETRY] === view.sheet.sections[GEOMETRY] ? was : view, page) : undefined, leaves = fixed && { Begin: sideOfWay(fixed.points[0]!, fixed.points[1]!), End: sideOfWay(fixed.points.at(-1)!, fixed.points.at(-2)!) };
  type Choice = { readonly at: Point; readonly side?: Side };
  const choices = (one: End, now: Point): readonly Choice[] => {
    const { to, view: shape } = of(one) ?? {};
    if (!to || !shape) return [{ at: now }];
    if (to.site !== undefined) { const site = siteOf(shape, to.site, page); return [site ?? { at: now }]; }
    if (!isStraight) { const all = sidesOf(shape, page), same = all.filter(({ side }) => side === leaves?.[one]); return same.length && !fixed?.curved ? same : all; }
    const { aim } = standOf(view, one);
    return [{ at: aim ? pointOnPage(toPage(shape, { x: aim.x * shape.number('Width'), y: (1 - aim.y) * shape.number('Height') }), page) : middleOf(boundsOf(frameOf(shape, page))) }];
  };
  const begins = choices('Begin', begin), ends = choices('End', end);
  let [from, to] = [begins[0]!, ends[0]!], best = Infinity;
  const asUsual = usualIn(view.number('ShapeRouteStyle') || pageStyle);
  for (const a of begins) for (const b of ends) { const cost = costOf(a, b) + asUsual(a, b); if (cost < best - 0.01) [from, to, best] = [a, b, cost]; }
  if (isStraight) { // from the middle of one shape to that of the other, as far as it is seen
    const bends = fixed ? fixed.points.slice(1, -1) : isBent(view) ? wayOf(view)?.points.slice(1, -1).map((point) => pointOnPage(toPage(view, point), page)) ?? [] : [];
    const cut = (one: End, own: Choice, other: Choice): Choice => {
      const { to: hold, view: shape } = of(one) ?? {}, start = bends.at(one === 'Begin' ? 0 : -1) ?? other.at, met = hold && shape && hold.site === undefined ? meets(edgeOf(shape, page), start, own.at) ?? own.at : undefined;
      return met ? { at: awayFrom(met, start, standOf(view, one).gap * page.scale) } : own;
    };
    [from, to] = [cut('Begin', from, to), cut('End', to, from)];
  }
  const aim = { path, view, page, held: ENDS.filter(of), from: from.at, to: to.at, curved: (view.number('ConLineRouteExt') || sheets.sheet.number('LineRouteExt')) === CURVED };
  if (!connects) return aim;
  if (fixed) {
    const points = between(fixed.points, from.at, to.at, held.length > 0), isGood = view.number('ConFixedCode') === NEVER || !isInTheWay(points, sheets, page, held);
    if (isGood && (isStraight || points.length > 2 || isSquare(points))) return { ...aim, points, isKept: true, curved: fixed.curved };
  }
  if (view.number('ConFixedCode') === NEVER && !fixed) return aim;
  if (isStraight) return { ...aim, points: [from.at, to.at] };
  const boxAt = (one: End): Rect | undefined => { const shape = of(one)?.view; return shape && boundsOf(frameOf(shape, page)); }, ids = new Set(held.map(({ to: { shape } }) => shape)), inside = new Set<string>();
  for (const { view: shape } of held) for (let one = shape?.parent; one?.shape; one = one.parent) inside.add(one.id);
  const routeEnd = (one: End, { at, side }: Choice): RouteEnd => { const box = boxAt(one); return { at, ...(side && { side }), ...(box && { box }) }; };
  const route = (a: Choice, b: Choice): readonly Point[] => routeBetween(routeEnd('Begin', a), routeEnd('End', b), { around: [...boxesOn(sheets, page)].flatMap(([id, box]) => (ids.has(id) || inside.has(id) ? [] : [box])), apart: Math.min(9, 0.125 * page.scale) }), way = route(from, to);
  // Around the one side or the other: which is shorter, one sees only when one goes
  if (from.side && from.side === to.side && begins.length > 1 && ends.length > 1) {
    const other = OPPOSITE[from.side], [a, b] = [begins, ends].map((all) => all.find(({ side }) => side === other)), back = a && b ? route(a, b) : undefined;
    if (a && b && back && effort(back) < effort(way) - 1) return { ...aim, from: a.at, to: b.at, points: back };
  }
  return { ...aim, points: way };
}
const OPPOSITE: Readonly<Record<Side, Side>> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const effort = (points: readonly Point[]): number => points.reduce((sum, [x, y], i) => sum + (i ? Math.abs(x - points[i - 1]![0]) + Math.abs(y - points[i - 1]![1]) : 0), 60 * points.length);

// Whether a way goes through shapes, or back through those that it holds on to.
function isInTheWay(points: readonly Point[], sheets: PageSheets, page: PageSize, held: readonly Held[]): boolean {
  const own = new Set(held.map(({ to }) => to.shape)), isEnd = (box: Rect): boolean => isInside(box, points[0]!) || isInside(box, points.at(-1)!);
  return [...boxesOn(sheets, page)].some(([id, box]) => (own.has(id) || !isEnd(box)) && points.some((point, i) => i > 0 && !(own.has(id) && isStub(box, points, i)) && goesInto(box, points[i - 1]!, point)));
}
const isInside = ({ x, y, width, height }: Rect, [px, py]: Point): boolean => px > x + 0.01 && px < x + width - 0.01 && py > y + 0.01 && py < y + height - 0.01;
// The first or last piece from inside the box of a shape out of it, as it is with those that are round.
const isStub = (box: Rect, points: readonly Point[], i: number): boolean => (i === 1 && isInside(box, points[0]!) && !isInside(box, points[1]!)) || (i === points.length - 1 && isInside(box, points[i]!) && !isInside(box, points[i - 1]!));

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

// Leads a line along these points of the page from now on, whatever is moved. Its ends stay where they are held.
export function keepWay(draft: Draft<VisioDocument>, path: Path, points: readonly Point[], curved: boolean): void {
  const view = viewAt(draft.document, path, true)!, page = sizeOf(draft.document, view.page.contents);
  if (view.number('ConFixedCode') !== NEVER) putCell(draft, path, placeOf('ConFixedCode'), { value: NEVER });
  layWay(draft, { path, page, curved, isKept: true, view }, view, points);
}

// ---- the way in the shape ----

const THIN = 0.1968503937007874;           // inches: how wide a line that goes straight up is said to be, so that it can be taken hold of
const GEOMETRY = 'Geometry1';

// `view` is the line with its new ends.
function layWay(draft: Draft<VisioDocument>, { path, page, curved, isKept, view: before }: Pick<Aim, 'path' | 'page' | 'curved' | 'isKept' | 'view'>, view: SheetView, points: readonly Point[]): void {
  const local = points.map((point) => fromPage(view, pointInDrawing(point, page))), cell = (value: number): Cell => ({ value: rounded(value) });
  const isThrough = isKept && curved, [first, ...rest] = local, rows: Row[] = isThrough ? wayRows({ points: local, curved }) : [{ type: 'MoveTo', cells: { X: cell(first!.x), Y: cell(first!.y) } }];
  if (isThrough) { /* it goes through all of them */ } else if (!curved || rest.length < 2) for (const { x, y } of rest) rows.push({ type: 'LineTo', cells: { X: cell(x), Y: cell(y) } });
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

export function putRows(draft: Draft<VisioDocument>, path: Path, view: SheetView, rows: readonly Row[]): void {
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
function stretch(draft: Draft<VisioDocument>, { path, view: old, was, held }: Aim, view: SheetView): void {
  if (!isConnector(old)) return;
  if (isBent(old)) {                       // what the command itself has bent is where it should be
    const way = bentAnew(was && was.sheet.sections[GEOMETRY] === old.sheet.sections[GEOMETRY] ? was : old, view, held.length > 0);
    if (way) putWay(draft, path, view, way);
    return;
  }
  const wide = old.number('Width'), high = old.number('Height'), across = wide ? view.number('Width') / wide : 1, up = high ? view.number('Height') / high : 1;
  if (Math.abs(across - 1) < 1e-9 && Math.abs(up - 1) < 1e-9) return;
  for (const row of view.rows(GEOMETRY)) for (const [name, by] of [['X', across], ['Y', up]] as const) {
    const place = placeOf(name, GEOMETRY, row), found = view.find(place);
    if (found?.own && !found.formula) putCell(draft, path, place, { value: rounded(view.number(place) * by) });
  }
}
