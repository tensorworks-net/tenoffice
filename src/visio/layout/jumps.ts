// Where one connector goes over another it jumps: a little arc, a gap or a corner in it shows that the two have nothing to do
// with each other. Which of them jumps, and how, is said by the page and may be said by each line.
import { flatten } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { invertMatrix, transformPoint, type Item, type PathCommand, type PathData, type Stroke } from '../../core/paint/scene.ts';
import { isBoard } from '../board.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell } from '../model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { inPaintOrder, matrixOnPage, type PageSize, type Printing } from '../resolve/pages.ts';
import type { PageSheets, SheetView } from '../resolve/sheets.ts';

type Point = readonly [x: number, y: number];
interface Spot {
  readonly at: Point;                     // points in the shape
  readonly toward: Point;                 // unit vector to the side of the jump
  readonly half: number;                  // radius for this segment's direction
}
export interface Jumps {
  readonly key: string;                    // the same as long as all of it is
  readonly spots: readonly Spot[];
  readonly sides: number;                  // -1: square, 0: arc, 1: gap, 2–7: polygon
}

// A page that does not say which line jumps has 1. In ConLineJumpCode
// of a line, 0 means as the page says, then as here.
export const LAST_ROUTED = 3;
const ACROSS = 1, UPRIGHT = 2, LOWER = 5, NEVER = 1, ALWAYS = 2, OTHER = 3, NEITHER = 4;
const WIDE = 0.125, FACTOR = 2 / 3;        // inches between lines, and what part of that a jump is wide

interface Piece { readonly line: Line; readonly a: Point; readonly b: Point; readonly isFirst: boolean; readonly isLast: boolean }
interface Line { readonly view: SheetView; readonly order: number; readonly code: number; readonly pieces: readonly Piece[]; readonly isStraight: boolean; readonly recent: boolean; readonly saved?: (at: Point) => boolean }

const NONE: ReadonlyMap<string, Jumps> = new Map(), known = new WeakMap<PageSheets, { readonly hidden: ReadonlySet<string>; readonly printing: Printing; readonly jumps: ReadonlyMap<string, Jumps> }>();

// By the ids of the lines that jump.
export function jumpsOn(sheets: PageSheets, page: PageSize, hidden: ReadonlySet<string>, printing: Printing = false): ReadonlyMap<string, Jumps> {
  const before = known.get(sheets);
  if (before?.hidden === hidden && before.printing === printing) return before.jumps;
  const jumps = findJumps(sheets, page, hidden, printing);
  known.set(sheets, { hidden, printing, jumps });
  return jumps;
}

type Ends = readonly { readonly points: readonly Point[]; readonly isStraight: boolean }[];
const waysOf = new WeakMap<object, { readonly page: PageSize; readonly ways: Ends }>();
function waysOnPage(view: SheetView, page: PageSize): Ends {
  const same = view.parent ? undefined : waysOf.get(view.identity);
  if (same && same.page.height === page.height && same.page.scale === page.scale) return same.ways;
  const matrix = matrixOnPage(view, page), ways = outlinesOf(view, page.scale, true).filter(({ lined }) => lined).flatMap(({ path }) => { const isStraight = path.every(([kind]) => kind === 'M' || kind === 'L'); return flatten(transformPath(path, matrix), 0.5).map(({ points }) => ({ points, isStraight })); });
  waysOf.set(view.identity, { page, ways });
  return ways;
}

// For a page that already stores jumps, find the crossings of the original
// routes, before the arcs interrupted them. These temporary paths are local.
export function findJumps(sheets: PageSheets, page: PageSize, hidden: ReadonlySet<string>, printing: Printing, routes?: ReadonlyMap<string, readonly Point[]>, rerouted?: ReadonlySet<string>): ReadonlyMap<string, Jumps> {
  const { sheet, contents } = sheets, pageCode = sheet.number('LineJumpCode', ACROSS), pageStyle = sheet.number('LineJumpStyle'), lines: Line[] = [];
  if (isBoard(contents)) return NONE;
  const add = (view: SheetView): void => {
    if (view.number('ObjType') !== 2 || !view.number('LinePattern', 1) || view.number('LineColorTrans') >= 1) return;
    const pieces: Piece[] = [], route = routes?.get(view.id), matrix = route && matrixOnPage(view, page);
    const ways = route && matrix ? [{ points: route.map((point) => transformPoint(matrix, ...point)), isStraight: true }] : waysOnPage(view, page);
    const polygon = !route && (view.number('ConLineJumpStyle') || pageStyle) >= 3;
    const saved = pageCode === LAST_ROUTED || polygon ? savedJumps(view, page) : undefined;
    const line: Line = { view, order: lines.length, code: view.number('ConLineJumpCode'), pieces, isStraight: ways.every(({ isStraight }) => isStraight), recent: !!rerouted?.has(view.id), saved };
    for (const { points } of ways) for (let i = 1; i < points.length; i++) pieces.push({ line, a: points[i - 1]!, b: points[i]!, isFirst: i === 1, isLast: i === points.length - 1 });
    lines.push(line);
  };
  inPaintOrder(sheets, hidden, printing, add);
  if (lines.length < 2 || (!pageCode && lines.every(({ code }) => code !== ALWAYS && code !== OTHER))) return NONE;
  // Those that begin or end in one place go their ways from there, and meet on it
  const ends = new Map(lines.map((line) => [line, line.pieces.flatMap(({ a, b, isFirst, isLast }) => [...(isFirst ? [a] : []), ...(isLast ? [b] : [])])]));
  const meet = (one: Line, two: Line): boolean => ends.get(one)!.some(([x, y]) => ends.get(two)!.some(([p, q]) => Math.abs(x - p) < 1 && Math.abs(y - q) < 1));
  const found = new Map<Line, { readonly at: Point; readonly piece: Piece }[]>();
  // Sweep along the axis with fewer pieces overlapping on average. On a wiring diagram a left-to-right
  // sweep can keep thousands of parallel horizontal wires active together, each compared with every other one.
  const pieces = lines.flatMap(({ pieces }) => pieces);
  const axis = overlap(pieces, 0) <= overlap(pieces, 1) ? 0 : 1, otherAxis = axis === 0 ? 1 : 0;
  const open: Piece[] = [];
  for (const piece of pieces.sort((one, two) => low(one, axis) - low(two, axis))) {
    const from = low(piece, axis) - 0.01, start = low(piece, otherAxis) - 0.01, end = high(piece, otherAxis) + 0.01;
    let kept = 0;
    for (const other of open) {
      if (high(other, axis) < from) continue;
      open[kept++] = other;
      if (other.line === piece.line || high(other, otherAxis) < start || low(other, otherAxis) > end) continue;
      const at = crossing(piece, other), over = at && jumper(piece, other, pageCode, at);
      if (at && over?.line.isStraight && !meet(piece.line, other.line)) {
        if (!routes?.has(over.line.view.id) && over.line.saved?.(at)) continue; // polygon already present on the painted line
        const all = found.get(over.line), spot = { at, piece: over };
        if (all) all.push(spot); else found.set(over.line, [spot]);
      }
    }
    open.length = kept;
    open.push(piece);
  }
  const all = new Map<string, Jumps>();
  for (const [{ view }, places] of found) {
    const jumps = jumpsOf(view, places, page);
    if (jumps) all.set(view.id, jumps);
  }
  return all;
}

const low = ({ a, b }: Piece, axis: 0 | 1): number => Math.min(a[axis], b[axis]);
const high = ({ a, b }: Piece, axis: 0 | 1): number => Math.max(a[axis], b[axis]);
function overlap(pieces: readonly Piece[], axis: 0 | 1): number {
  let from = Infinity, to = -Infinity, total = 0;
  for (const piece of pieces) {
    const start = low(piece, axis), end = high(piece, axis);
    from = Math.min(from, start);
    to = Math.max(to, end);
    total += end - start;
  }
  return to > from ? total / (to - from) : Infinity;
}

const AT_END = 2;                          // points from the end of a line, where the two rather meet than cross
function crossing(one: Piece, two: Piece): Point | undefined {
  const [px, py] = one.a, dx = one.b[0] - px, dy = one.b[1] - py, [qx, qy] = two.a, ex = two.b[0] - qx, ey = two.b[1] - qy, size = dx * ey - dy * ex, long = Math.hypot(dx, dy), other = Math.hypot(ex, ey);
  if (Math.abs(size) < 1e-6 * long * other || !long || !other) return undefined;
  const t = ((qx - px) * ey - (qy - py) * ex) / size, u = ((qx - px) * dy - (qy - py) * dx) / size;
  const isIn = (share: number, whole: number, { isFirst, isLast }: Piece): boolean => share * whole >= (isFirst ? AT_END : 0) && share * whole < whole - (isLast ? AT_END : 1e-9);
  return isIn(t, long, one) && isIn(u, other, two) ? [px + dx * t, py + dy * t] : undefined;
}

const horizontal = ({ a, b }: Piece) => Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);

// One PolylineTo row holds the interior vertices of a square or polygonal
// jump. Other polylines, particularly ones with formulas, remain bends.
export function cornerValues(cell?: Cell): number[] | undefined {
  const value = cell?.value;
  if (typeof value !== 'string' || !value.startsWith('POLYLINE(1,1,') || !value.endsWith(')') || cell?.error || cell?.refBy || cell?.formula && cell.formula !== value) return undefined;
  const parts = value.slice(13, -1).split(',');
  if (!parts.length || parts.length > 12 || parts.length % 2 || parts.some((part) => !part.trim())) return undefined;
  const numbers = parts.map(Number);
  return numbers.every(Number.isFinite) ? numbers : undefined;
}

// Visio saves the arc or gap at the crossing, without a timestamp for the
// route. The crossing on the painted arc can lie one radius off the chord.
function savedJumps(view: SheetView, page: PageSize) {
  const section = 'Geometry1', rows = view.rows(section), spots: [number, number, number][] = [];
  if (rows.length < 4) return undefined;
  const matrix = matrixOnPage(view, page), height = view.number('Height');
  const point = (row: string) => transformPoint(matrix, view.number(placeOf('X', section, row)) * page.scale, (height - view.number(placeOf('Y', section, row))) * page.scale);
  for (let i = 2; i < rows.length - 1; i++) {
    const kind = view.rowType(section, rows[i]!);
    if (kind !== 'ArcTo' && kind !== 'MoveTo' && !(kind === 'PolylineTo' && cornerValues(view.find(placeOf('A', section, rows[i]!))?.cell))) continue;
    const [x, y] = point(rows[i - 1]!), [p, q] = point(rows[i]!);
    spots.push([(x + p) / 2, (y + q) / 2, Math.hypot(x - p, y - q) / 2 + 0.05]);
  }
  if (!spots.length) return undefined;
  return ([x, y]: Point) => {
    for (const [a, b, size] of spots) if ((a - x) ** 2 + (b - y) ** 2 <= size ** 2) return true;
    return false;
  };
}

const priority = (line: Line, at: Point) => line.recent ? 2 : line.saved?.(at) ? 1 : 0;

function jumper(one: Piece, two: Piece, pageCode: number, at: Point): Piece | undefined {
  const a = one.line.code, b = two.line.code;
  if (a === NEITHER || b === NEITHER) return undefined;
  const first = a === ALWAYS || b === OTHER, second = b === ALWAYS || a === OTHER;
  let chosen: Piece;
  if (first !== second) chosen = first ? one : two;
  else if (!pageCode) return undefined;
  else if (pageCode === ACROSS || pageCode === UPRIGHT) {
    // An across/upright policy needs exactly one piece of that kind.
    const across = horizontal(one);
    if (across === horizontal(two)) return undefined;
    chosen = across === (pageCode === ACROSS) ? one : two;
  } else {
    const recent = pageCode === LAST_ROUTED ? priority(one.line, at) - priority(two.line, at) : 0;
    if (recent) chosen = recent > 0 ? one : two;
    else chosen = (one.line.order < two.line.order) === (pageCode === LOWER) ? one : two;
  }
  return chosen.line.code === NEVER ? undefined : chosen;
}

function jumpsOf(view: SheetView, places: readonly { readonly at: Point; readonly piece: Piece }[], page: PageSize): Jumps | undefined {
  const { sheet } = view.page, style = view.number('ConLineJumpStyle') || sheet.number('LineJumpStyle'), back = invertMatrix(matrixOnPage(view, page));
  const wide = (axis: 'X' | 'Y'): number => {
    const apart = sheet.number(`LineToLine${axis}`, WIDE), factor = sheet.number(`LineJumpFactor${axis}`, FACTOR);
    return apart > 0 && factor > 0 ? apart * factor * page.scale / 2 : 0;
  };
  const halfX = wide('X'), halfY = wide('Y');
  const sideFor = (axis: 'X' | 'Y') => (view.number(`ConLineJumpDir${axis}`) || sheet.number(`PageLineJumpDir${axis}`)) === 2 ? 1 : -1;
  const turnX = sideFor('X'), turnY = sideFor('Y'), spots: Spot[] = [];
  for (const { at, piece } of places) {
    const across = horizontal(piece), half = across ? halfX : halfY;
    if (!half) continue;
    const { a, b } = piece, x = b[0] - a[0], y = b[1] - a[1], length = Math.hypot(x, y);
    // The default arc goes toward the top of the page on oblique
    // segments, even steep ones. A vertical segment jumps left.
    const side = (Math.abs(x) < 1e-9 * length ? Math.sign(-y) : Math.sign(x)) * (across ? turnX : turnY) / length;
    const p = -y * side, q = x * side;
    spots.push({ at: transformPoint(back, ...at), toward: [back[0] * p + back[2] * q, back[1] * p + back[3] * q], half });
  }
  if (!spots.length) return undefined;
  const sides = style <= 1 ? 0 : style === 2 ? 1 : style === 3 ? -1 : Math.min(7, style - 2);
  const key = spots.map(({ at, toward, half }) => [...at, ...toward, half].map((n) => Math.round(n * 10_000)).join(' ')).join(' ');
  return { key: `${sides} ${key}`, spots, sides };
}

// ---- drawing them ----

// Puts the jumps into the line itself, not into what stands at its ends.
export const withJumps = (items: readonly Item[], stroke: Stroke, jumps: Jumps): Item[] => items.map((item) => (item.type === 'path' && item.stroke === stroke && !item.fill ? { ...item, path: jumping(item.path, jumps) } : item));

const QUARTER = 0.5523;
function jumping(path: PathData, { spots, sides }: Jumps): PathData {
  const all: PathCommand[] = [];
  let from: Point | undefined;
  for (const command of path) {
    const to = command[0] === 'Z' ? undefined : command.slice(-2) as unknown as Point;
    if (command[0] === 'L' && from && to) {
      for (const { from: a, to: b, high, on } of stretches(from, to, spots)) {
        const middle = (a + b) / 2;
        all.push(['L', ...on(a)]);
        if (sides === 1) all.push(['M', ...on(b)]);
        else if (sides === 0) {
          const reach = (b - a) / 2, bend = QUARTER * reach;
          all.push(['C', ...on(a, QUARTER * high), ...on(middle - bend, high), ...on(middle, high)], ['C', ...on(middle + bend, high), ...on(b, QUARTER * high), ...on(b)]);
        } else {
          for (const point of corners(sides, a, b, high, on)) all.push(['L', ...point]);
          all.push(['L', ...on(b)]);
        }
      }
    }
    all.push(command);
    from = to ?? from;
  }
  return all;
}

export function corners(sides: number, from: number, to: number, high: number, on: (along: number, aside: number) => Point): Point[] {
  if (sides === -1) return [on(from, high), on(to, high)];
  const points: Point[] = [];
  for (let i = 1; i < sides; i++) {
    const angle = Math.PI * (1 - i / sides);
    points.push(on((from + to + Math.cos(angle) * (to - from)) / 2, Math.sin(angle) * high));
  }
  return points;
}

// The parts of a straight piece that are jumps. Two that would touch are one.
export function stretches([ax, ay]: Point, [bx, by]: Point, spots: readonly Spot[]) {
  const long = Math.hypot(bx - ax, by - ay);
  if (!long) return [];
  const on: { along: number; toward: Point; half: number }[] = [];
  const dx = (bx - ax) / long, dy = (by - ay) / long;
  for (const { at: [x, y], toward, half } of spots) {
    const along = (x - ax) * dx + (y - ay) * dy, off = Math.abs((x - ax) * dy - (y - ay) * dx);
    if (off < 0.1 && along > 0.5 && along < long - 0.5) on.push({ along, toward, half });
  }
  const all: { from: number; to: number; toward: Point; half: number }[] = [];
  for (const { along, toward, half } of on.sort((a, b) => a.along - b.along)) {
    const reach = Math.min(half, along, long - along), last = all.at(-1);
    if (last && along - reach < last.to + 0.5) last.to = Math.max(last.to, along + reach); else all.push({ from: along - reach, to: along + reach, toward, half });
  }
  return all.map(({ from, to, half, toward: [p, q] }) => ({
    from, to, high: Math.min(half, (to - from) / 2), side: Math.sign(dx * q - dy * p),
    on: (along: number, aside = 0): Point => [ax + dx * along + p * aside, ay + dy * along + q * aside],
  }));
}
