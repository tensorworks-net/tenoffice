// Where one connector goes over another it jumps: a little arc, a gap or a corner in it shows that the two have nothing to do
// with each other. Which of them jumps, and how, is said by the page and may be said by each line.
import { flatten } from '../../core/drawing/geometry/path.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { invertMatrix, transformPoint, type Item, type PathCommand, type PathData, type Stroke } from '../../core/paint/scene.ts';
import { isBoard } from '../board.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { INCH, inPaintOrder, matrixOnPage, type PageSize } from '../resolve/pages.ts';
import type { PageSheets, SheetView } from '../resolve/sheets.ts';

type Point = readonly [x: number, y: number];
interface Spot { readonly at: Point; readonly toward: Point } // in points of the shape, as its paths are; and to which side, one long
export interface Jumps {
  readonly key: string;                    // the same as long as all of it is
  readonly spots: readonly Spot[];
  readonly sides: number;                  // 0: an arc; 1: a gap; else straight pieces
  readonly half: number;                   // points along the line, to each side
}

// Which line jumps, in LineJumpCode of the page: 0 none, 1 the one that goes across, 2 the one that goes up and down, 5 the lower
// one, else the upper one. A page that does not say it has 1. In ConLineJumpCode of a line: 0 as the page says, then as here.
const ACROSS = 1, UPRIGHT = 2, LOWER = 5, NEVER = 1, ALWAYS = 2, OTHER = 3, NEITHER = 4;
const WIDE = 0.125, FACTOR = 2 / 3;        // inches between lines, and what part of that a jump is wide

interface Piece { readonly line: Line; readonly a: Point; readonly b: Point; readonly isFirst: boolean; readonly isLast: boolean }
interface Line { readonly view: SheetView; readonly order: number; readonly code: number; readonly pieces: readonly Piece[]; readonly isStraight: boolean }

const NONE: ReadonlyMap<string, Jumps> = new Map(), known = new WeakMap<PageSheets, { readonly hidden: ReadonlySet<string>; readonly printing: boolean; readonly jumps: ReadonlyMap<string, Jumps> }>();

// By the ids of the lines that jump.
export function jumpsOn(sheets: PageSheets, page: PageSize, hidden: ReadonlySet<string>, printing = false): ReadonlyMap<string, Jumps> {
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
  const matrix = matrixOnPage(view, page), ways = outlinesOf(view, page.scale).filter(({ lined }) => lined).flatMap(({ path }) => { const isStraight = path.every(([kind]) => kind === 'M' || kind === 'L'); return flatten(transformPath(path, matrix), 0.5).map(({ points }) => ({ points, isStraight })); });
  waysOf.set(view.identity, { page, ways });
  return ways;
}

function findJumps(sheets: PageSheets, page: PageSize, hidden: ReadonlySet<string>, printing: boolean): ReadonlyMap<string, Jumps> {
  const { sheet, contents } = sheets, pageCode = sheet.number('LineJumpCode', ACROSS), lines: Line[] = [];
  if (isBoard(contents)) return NONE;
  const add = (view: SheetView): void => {
    if (view.number('ObjType') !== 2 || !view.number('LinePattern', 1) || view.number('LineColorTrans') >= 1) return;
    const pieces: Piece[] = [], ways = waysOnPage(view, page);
    const line: Line = { view, order: lines.length, code: view.number('ConLineJumpCode'), pieces, isStraight: ways.every(({ isStraight }) => isStraight) };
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
      const at = crossing(piece, other), over = at && jumper(piece, other, pageCode);
      if (at && over?.line.isStraight && !meet(piece.line, other.line)) {
        const all = found.get(over.line), spot = { at, piece: over };
        if (all) all.push(spot); else found.set(over.line, [spot]);
      }
    }
    open.length = kept;
    open.push(piece);
  }
  const all = new Map<string, Jumps>();
  for (const [{ view }, places] of found) all.set(view.id, jumpsOf(view, places, page));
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

function jumper(one: Piece, two: Piece, pageCode: number): Piece | undefined {
  const codes = [one.line.code, two.line.code], wants = [codes[0] === ALWAYS || codes[1] === OTHER, codes[1] === ALWAYS || codes[0] === OTHER], [upper, lower] = one.line.order > two.line.order ? [one, two] : [two, one];
  if (codes.includes(NEITHER)) return undefined;
  if (wants[0] !== wants[1]) return wants[0] ? one : two;
  const steep = ({ a, b }: Piece): number => Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])), isEven = Math.abs(steep(one) - steep(two)) < 1e-3, code = pageCode || (wants[0] ? ACROSS : 0), flat = steep(one) < steep(two) ? one : two;
  const chosen = !code ? undefined : code === LOWER ? lower : (code !== ACROSS && code !== UPRIGHT) || isEven ? upper : code === ACROSS ? flat : flat === one ? two : one;
  return chosen?.line.code === NEVER ? undefined : chosen;
}

function jumpsOf(view: SheetView, places: readonly { readonly at: Point; readonly piece: Piece }[], page: PageSize): Jumps {
  const { sheet } = view.page, style = view.number('ConLineJumpStyle') || sheet.number('LineJumpStyle'), back = invertMatrix(matrixOnPage(view, page)), round = (value: number): number => Math.round(value * 100) / 100 + 0;
  const wide = (axis: 'X' | 'Y'): number => { const apart = sheet.value(`LineToLine${axis}`); return (typeof apart === 'number' && apart > 0 ? apart * page.scale : WIDE * INCH) * (sheet.number(`LineJumpFactor${axis}`) || FACTOR); };
  const spots = places.map(({ at, piece: { a, b } }): Spot => {
    const isAcross = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), turn = view.number(isAcross ? 'ConLineJumpDirX' : 'ConLineJumpDirY') || sheet.number(isAcross ? 'PageLineJumpDirX' : 'PageLineJumpDirY'), away = turn === 2 ? 1 : -1; // else up, and to the left
    const [x, y] = transformPoint(back, ...at), long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, side: Point = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long], sign = Math.sign(isAcross ? side[1] : side[0]) * away, [p, q] = [side[0] * sign, side[1] * sign];
    return { at: [round(x), round(y)], toward: [round(back[0] * p + back[2] * q), round(back[1] * p + back[3] * q)] };
  });
  const isAcross = places.every(({ piece: { a, b } }) => Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1])), half = Math.min(18, Math.max(1, wide(isAcross ? 'X' : 'Y') / 2)), sides = style <= 1 ? 0 : style === 2 ? 1 : style === 3 ? 3 : Math.min(7, style - 2);
  return { key: `${sides} ${round(half)} ${spots.map(({ at, toward }) => [...at, ...toward].join(' ')).join(' ')}`, spots, sides, half };
}

// ---- drawing them ----

// Puts the jumps into the line itself, not into what stands at its ends.
export const withJumps = (items: readonly Item[], stroke: Stroke, jumps: Jumps): Item[] => items.map((item) => (item.type === 'path' && item.stroke === stroke && !item.fill ? { ...item, path: jumping(item.path, jumps) } : item));

const QUARTER = 0.5523;
function jumping(path: PathData, { spots, sides, half }: Jumps): PathData {
  const all: PathCommand[] = [];
  let from: Point | undefined;
  for (const command of path) {
    const to = command[0] === 'Z' ? undefined : command.slice(-2) as unknown as Point;
    if (command[0] === 'L' && from && to) {
      const long = Math.hypot(to[0] - from[0], to[1] - from[1]), start = from, on = (along: number, aside: number, [p, q]: Point): Point => [start[0] + ((to[0] - start[0]) * along) / long + p * aside, start[1] + ((to[1] - start[1]) * along) / long + q * aside];
      for (const { from: a, to: b, toward } of long ? stretches(start, to, long, spots, half) : []) {
        const high = Math.min(half, (b - a) / 2), middle = (a + b) / 2;
        all.push(['L', ...on(a, 0, toward)]);
        if (sides === 1) all.push(['M', ...on(b, 0, toward)]);
        else if (sides === 0) {
          const reach = (b - a) / 2, bend = QUARTER * reach;
          all.push(['C', ...on(a, QUARTER * high, toward), ...on(middle - bend, high, toward), ...on(middle, high, toward)], ['C', ...on(middle + bend, high, toward), ...on(b, QUARTER * high, toward), ...on(b, 0, toward)]);
        } else if (sides === 3) all.push(['L', ...on(a, high, toward)], ['L', ...on(b, high, toward)], ['L', ...on(b, 0, toward)]);
        else for (let i = 1; i <= sides; i++) { const angle = Math.PI * (1 - i / sides); all.push(['L', ...on(middle + (Math.cos(angle) * (b - a)) / 2, Math.sin(angle) * high, toward)]); }
      }
    }
    all.push(command);
    from = to ?? from;
  }
  return all;
}

// The parts of a straight piece that are jumps. Two that would touch are one.
function stretches([ax, ay]: Point, [bx, by]: Point, long: number, spots: readonly Spot[], half: number): readonly { readonly from: number; readonly to: number; readonly toward: Point }[] {
  const on = spots.flatMap(({ at: [x, y], toward }) => { const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long, off = Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / long; return off < 0.1 && along > 0.5 && along < long - 0.5 ? [{ along, toward }] : []; }).sort((a, b) => a.along - b.along);
  const all: { from: number; to: number; toward: Point }[] = [];
  for (const { along, toward } of on) {
    const reach = Math.min(half, along, long - along), last = all.at(-1);
    if (last && along - reach < last.to + 0.5) last.to = Math.max(last.to, along + reach); else all.push({ from: along - reach, to: along + reach, toward });
  }
  return all;
}
