// The outlines of ready shapes as they are written in these modules: the paths of SVG, in points from the top left of the
// shape as it was drawn, with three commands more, and in front of a path what is done with it:
//
//   M L H V C Q A Z     as SVG has them, small letters going on from where the last one ended. Arcs are not turned
//   O x y r [ry]        a circle, or an ellipse, about a point. Only alone in its path can that be a formula
//   B x y w h [r]       a box, with round corners
//   W x y r i from to   a piece of a pie about a point, or of a ring when i, its inner radius, is not 0. It goes clockwise from
//                       one share of the whole turn to another, 0 being the top; both may be formulas
//   -M…                 a line alone, without a filling: + is a filling alone
//
// Where a number would be may stand a formula in braces, in the shape's own terms: inches, and y going up.
//
// A shape is seldom as large as it was drawn. Each coordinate becomes a part of the width or the height and a length that
// stays: see `Along`.
import { ellipticalArc } from '../../core/drawing/geometry/arc.ts';
import { entryOf } from '../../core/entries.ts';
import { rounded } from '../formula/value.ts';
import type { Cell, Cells, Row, Section } from '../model.ts';

// ---- places ----

// So much of the whole, and so many points beside. 0 and 8: eight from the left however wide it is; 0.5 and 0: the middle.
export interface Place { readonly part: number; readonly points: number }
export type Along = (at: number) => Place;

// Between the two ends that stay as they are, all is stretched. Without them everything is.
export const stretched = (size: number, before = 0, after = 0): Along => (at) => {
  if (!size || (before && at <= before)) return { part: 0, points: at };
  if (after && at >= size - after) return { part: 1, points: at - size };
  const part = (at - before) / (size - before - after);
  return { part, points: before - part * (before + after) };
};

// As large as it was drawn, held at the beginning, the middle or the end.
export const pinned = (size: number, part: number): Along => (at) => ({ part, points: at - part * size });

export type Pin = 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br';
const across = (pin: Pin): number => (pin.endsWith('l') ? 0 : pin.endsWith('r') ? 1 : 0.5), down = (pin: Pin): number => (pin.startsWith('t') ? 0 : pin.startsWith('b') ? 1 : 0.5);

export interface Units {
  readonly fix: string;                    // what a shape calls the scale of its lengths that stay
  readonly inch: number;                   // so many of what it was drawn in are one: 72, or 1 for things that are described in their real size
  readonly room: { Width: number; Height: number; isUsed: boolean }; // that these lengths take, and whether there are any
}

// Both directions of a shape.
export class Grid {
  readonly x: Along;
  readonly y: Along;
  readonly units: Units;
  readonly #size: readonly [number, number];

  constructor(size: readonly [number, number], units: Units, x: Along, y: Along) { this.#size = size; this.units = units; this.x = x; this.y = y; }

  pinned(pin: Pin): Grid { return new Grid(this.#size, this.units, pinned(this.#size[0], across(pin)), pinned(this.#size[1], down(pin))); }

  #take(side: 'Width' | 'Height', { part, points }: Place): string {
    const needs = part === 0 ? points : part === 1 ? -points : part === 0.5 ? 2 * Math.abs(points) : 0;
    const { room, inch, fix } = this.units;
    room[side] = Math.max(room[side], needs);
    room.isUsed = true;
    return `${points < 0 ? '-' : '+'}${short(Math.abs(points) / inch)}*${fix}`;
  }

  // As a length: 'Width*0.5+0.125*User.Fix'.
  length(side: 'Width' | 'Height', place: Place, of: string = side): string {
    const share = place.part === 1 ? of : `${of}*${short(place.part)}`;
    return Math.abs(place.points) < 1e-6 ? share : place.part === 0 ? this.#take(side, place).replace(/^\+/, '') : share + this.#take(side, place);
  }

  // As a part of the size, which most often is a number and nothing else.
  share(side: 'Width' | 'Height', place: Place): Cell {
    return Math.abs(place.points) < 1e-6 ? { value: short(place.part) } : { value: 0, formula: `${place.part ? short(place.part) : ''}${this.#take(side, place)}/${side}`.replace(/^\+/, '') };
  }

  up(at: number): Place { const { part, points } = this.y(at); return { part: 1 - part, points: -points }; }
}

export const short = (value: number): number => rounded(Math.round(value * 1e5) / 1e5);

// ---- reading ----

export type At = number | string;          // a string is a formula
type Step = readonly ['M' | 'L', At, At] | readonly ['Q', At, At, At, At] | readonly ['C', At, At, At, At, At, At] | readonly ['O', At, At, number, number] | readonly ['W', number, number, number, number, At, At] | readonly ['Z'];

const KAPPA = 0.5523;                      // where the points of a curve stand that is nearly a quarter of a circle

// The arc of SVG from one point to another, by the middle of its ellipse.
function arcTo(x0: number, y0: number, rx: number, ry: number, large: boolean, clockwise: boolean, x: number, y: number): Step[] {
  const a = (x0 - x) / 2 / rx, b = (y0 - y) / 2 / ry, reach = a * a + b * b, grow = Math.max(1, Math.sqrt(reach)), away = Math.sqrt(Math.max(0, 1 / reach - 1)) * (large === clockwise ? -1 : 1) * (reach > 1 ? 0 : 1);
  const radiusX = rx * grow, radiusY = ry * grow, middleX = (x0 + x) / 2 + away * b * rx, middleY = (y0 + y) / 2 - away * a * ry;
  const from = Math.atan2((y0 - middleY) / radiusY, (x0 - middleX) / radiusX), to = Math.atan2((y - middleY) / radiusY, (x - middleX) / radiusX), turn = 2 * Math.PI, ahead = (((to - from) % turn) + turn) % turn;
  const curves = ellipticalArc(middleX, middleY, radiusX, radiusY, from, clockwise ? ahead : ahead - turn);
  return curves.map(([x1, y1, x2, y2, x3, y3], i): Step => (i === curves.length - 1 ? ['C', x1, y1, x2, y2, x, y] : ['C', x1, y1, x2, y2, x3, y3]));
}

function box(x: number, y: number, w: number, h: number, r = 0): Step[] {
  if (!r) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
  const k = r * (1 - KAPPA), right = x + w, below = y + h;
  return [
    ['M', x + r, y], ['L', right - r, y], ['C', right - k, y, right, y + k, right, y + r], ['L', right, below - r], ['C', right, below - k, right - k, below, right - r, below],
    ['L', x + r, below], ['C', x + k, below, x, below - k, x, below - r], ['L', x, y + r], ['C', x, y + k, x + k, y, x + r, y], ['Z'],
  ];
}

const TOKENS = /[A-Za-z]|\{[^{}]*\}|[-+]?(?:\d+\.?\d*|\.\d+)/g;
const readAt = (token: string): At => (token.startsWith('{') ? token.slice(1, -1) : Number(token));
export const spotsOf = (points: string): readonly (readonly [At, At])[] => points.split(',').filter(Boolean).map((one) => { const [x = '0', y = '0'] = one.match(TOKENS) ?? []; return [readAt(x), readAt(y)]; });

const TAKES: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7, O: 3, B: 4, W: 6, Z: 0 };

export function stepsOf(path: string): Step[] {
  const steps: Step[] = [], tokens = path.match(TOKENS) ?? [];
  let command = '', x = 0, y = 0, startX = 0, startY = 0;
  for (let i = 0; i < tokens.length;) {
    if (/^[A-Za-z]$/.test(tokens[i]!)) command = tokens[i++]!;
    const name = command.toUpperCase(), isFrom = command !== name, values: At[] = [], most = name === 'B' ? 5 : name === 'O' ? 4 : entryOf(TAKES, name);
    if (most === undefined) throw new RangeError(`${path}: there is no command ${command}`);
    while (values.length < most && i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]!)) values.push(readAt(tokens[i++]!));
    if (values.length < entryOf(TAKES, name)!) throw new RangeError(`${path}: ${command} takes ${entryOf(TAKES, name)} numbers`);
    const number = (at: number): number => { const value = values[at]!; if (typeof value === 'string') throw new RangeError(`${path}: no formula can stand here`); return value; };
    const point = (at: number): [At, At] => [typeof values[at] === 'number' && isFrom ? x + number(at) : values[at]!, typeof values[at + 1] === 'number' && isFrom ? y + number(at + 1) : values[at + 1]!];
    const go = ([toX, toY]: readonly [At, At]): readonly [At, At] => { if (typeof toX === 'number') x = toX; if (typeof toY === 'number') y = toY; return [toX, toY]; };
    switch (name) {
      case 'M': steps.push(['M', ...go(point(0))]); [startX, startY] = [x, y]; command = isFrom ? 'l' : 'L'; break;
      case 'L': steps.push(['L', ...go(point(0))]); break;
      case 'H': steps.push(['L', ...go([typeof values[0] === 'number' && isFrom ? x + values[0] : values[0]!, y])]); break;
      case 'V': steps.push(['L', ...go([x, typeof values[0] === 'number' && isFrom ? y + values[0] : values[0]!])]); break;
      case 'Q': { const middle = point(0); steps.push(['Q', ...middle, ...go(point(2))]); break; }
      case 'C': { const first = point(0), second = point(2); steps.push(['C', ...first, ...second, ...go(point(4))]); break; }
      case 'A': { const to = point(5) as [number, number], from = [x, y] as const; steps.push(...arcTo(...from, number(0), number(1), number(3) !== 0, number(4) !== 0, ...to)); go(to); break; }
      case 'O': steps.push(['O', values[0]!, values[1]!, number(2), values.length > 3 ? number(3) : number(2)]); break;
      case 'W': steps.push(['W', number(0), number(1), number(2), number(3), values[4]!, values[5]!]); break;
      case 'B': steps.push(...box(number(0), number(1), number(2), number(3), values.length > 4 ? number(4) : 0)); break;
      default: steps.push(['Z']); [x, y] = [startX, startY];
    }
  }
  return steps;
}

// ---- as rows ----

const circle = (x: number, y: number, rx: number, ry: number): Step[] => {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return [['M', x + rx, y], ['C', x + rx, y + ky, x + kx, y + ry, x, y + ry], ['C', x - kx, y + ry, x - rx, y + ky, x - rx, y], ['C', x - rx, y - ky, x - kx, y - ry, x, y - ry], ['C', x + kx, y - ry, x + rx, y - ky, x + rx, y], ['Z']];
};

function piece([, x, y, outer, inner, from, to]: Extract<Step, readonly ['W', ...unknown[]]>, grid: Grid): Row[] {
  const across = (r: number): string => grid.length('Width', { part: grid.x(x + r).part - grid.x(x).part, points: grid.x(x + r).points - grid.x(x).points }), along = (r: number): string => grid.length('Height', { part: grid.up(y - r).part - grid.up(y).part, points: grid.up(y - r).points - grid.up(y).points });
  const [middleX, middleY] = [grid.length('Width', grid.x(x)), grid.length('Height', grid.up(y))], half = `((${from})+(${to}))/2`, TURN = 6.2831853;
  const spot = (r: number, share: At, [a, b]: readonly [string, string] = ['X', 'Y']): Cells => ({ [a]: { value: 0, formula: `${middleX}+${across(r)}*SIN(${TURN}*(${share}))` }, [b]: { value: 0, formula: `${middleY}+${along(r)}*COS(${TURN}*(${share}))` } });
  const arc = (r: number, end: At): Row => ({ type: 'EllipticalArcTo', cells: { ...spot(r, end), ...spot(r, half, ['A', 'B']), C: { value: 0 }, D: { value: 1, formula: `(${across(r)})/(${along(r)})` } } });
  if (inner) return [{ type: 'MoveTo', cells: spot(outer, from) }, arc(outer, to), { type: 'LineTo', cells: spot(inner, to) }, arc(inner, from), { type: 'LineTo', cells: spot(outer, from) }];
  const center = { X: { value: 0, formula: middleX }, Y: { value: 0, formula: middleY } };
  return [{ type: 'MoveTo', cells: center }, { type: 'LineTo', cells: spot(outer, from) }, arc(outer, to), { type: 'LineTo', cells: center }];
}

export function geometryOf(path: string, grid: Grid, show?: string): Section {
  const how = /^[-+]/.exec(path)?.[0], all = stepsOf(how ? path.slice(1) : path), rows: Row[] = [];
  const spot = ([x, y]: readonly [At, At], [across, along]: readonly [string, string] = ['X', 'Y']): Cells => ({
    [across]: typeof x === 'string' ? { value: 0, formula: `(${x})/Width` } : grid.share('Width', grid.x(x)), [along]: typeof y === 'string' ? { value: 0, formula: `(${y})/Height` } : grid.share('Height', grid.up(y)),
  });
  const [only] = all;
  if (all.length === 1 && only![0] === 'O') { // a row that is by itself in its geometry, or it would have to be curves
    const [, x, y, rx, ry] = only as Extract<Step, readonly ['O', ...unknown[]]>;
    const at = (side: 'Width' | 'Height', value: At, more = 0): Cell => ({ value: 0, formula: typeof value === 'string' ? `${value}${more ? `+${short(more / grid.units.inch)}` : ''}` : grid.length(side, side === 'Width' ? grid.x(value + more) : grid.up(value - more)) });
    rows.push({ type: 'Ellipse', cells: { X: at('Width', x), Y: at('Height', y), A: at('Width', x, rx), B: at('Height', y), C: at('Width', x), D: at('Height', y, ry) } });
  } else {
    let start: readonly [At, At] = [0, 0], last = start;
    for (const step of all.flatMap((one) => (one[0] === 'O' ? circle(Number(one[1]), Number(one[2]), one[3], one[4]) : [one]))) {
      switch (step[0]) {
        case 'W': rows.push(...piece(step, grid)); break;
        case 'M': start = last = [step[1], step[2]]; rows.push({ type: 'RelMoveTo', cells: spot(last) }); break;
        case 'L': last = [step[1], step[2]]; rows.push({ type: 'RelLineTo', cells: spot(last) }); break;
        case 'Q': last = [step[3], step[4]]; rows.push({ type: 'RelQuadBezTo', cells: { ...spot(last), ...spot([step[1], step[2]], ['A', 'B']) } }); break;
        case 'C': last = [step[5], step[6]]; rows.push({ type: 'RelCubBezTo', cells: { ...spot(last), ...spot([step[1], step[2]], ['A', 'B']), ...spot([step[3], step[4]], ['C', 'D']) } }); break;
        default: if (last[0] !== start[0] || last[1] !== start[1]) rows.push({ type: 'RelLineTo', cells: spot(start) }); last = start;
      }
    }
  }
  return {
    cells: { NoFill: { value: how === '-' ? 1 : 0 }, NoLine: { value: how === '+' ? 1 : 0 }, NoShow: show === undefined ? { value: 0 } : { value: 0, formula: `NOT(${show})` } },
    rows: Object.fromEntries(rows.map((row, i) => [String(i + 1), row])),
  };
}
