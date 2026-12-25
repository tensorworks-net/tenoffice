// Goal seek: the number that has to be in one cell for the formula in another to give what is wanted.
import type { Calculation, CellAddress } from '../calculation.ts';
import { toNumber } from '../coerce.ts';

export interface Goal {
  readonly cell: CellAddress;              // has a formula
  readonly target: number;
  readonly changing: CellAddress;          // has a number, or nothing
}
export interface Found {
  readonly value: number;                  // for the cell to change: the best there is, if it is not `reached`
  readonly result: number;                 // what the formula gives with it
  readonly reached: boolean;
}

const MOST_TRIES = 200;

// Nothing is changed: whoever wants the value enters it. Undefined if the formula gives no number to begin with, or does not
// depend on the cell. As in Excel the goal is reached if the result is as near as the workbook asks of circular references,
// but it is sought on until it cannot get nearer. Of several solutions it finds one near the number that is in the cell.
export function seekGoal(calculation: Calculation, { cell, target, changing }: Goal): Found | undefined {
  if (calculation.formulaIn(cell.sheet, cell.row, cell.column) === undefined || calculation.formulaIn(changing.sheet, changing.row, changing.column) !== undefined) return undefined;
  const input = [{ sheet: changing.sheet, top: changing.row, left: changing.column, bottom: changing.row, right: changing.column }];
  let tries = 0, best: Point | undefined;
  // How far off the goal the formula is.
  const at = (x: number): Point => {
    tries++;
    const given = toNumber(calculation.suppose(cell, input, [x], changing)), result = typeof given === 'number' ? given : NaN, point = { x, result, off: result - target };
    if (!Number.isNaN(point.off) && !(Math.abs(point.off) >= Math.abs(best?.off ?? Infinity))) best = point;
    return point;
  };
  const start = toNumber(calculation.value(changing.sheet, changing.row, changing.column) ?? null), first = at(typeof start === 'number' ? start : 0);
  const sides = Number.isNaN(first.off) || first.off === 0 ? undefined : bracketed(first, at, () => tries < MOST_TRIES);
  if (sides) between(...sides, at, () => tries < 2 * MOST_TRIES);
  if (!best) return undefined;
  const { x, result, off } = tidy(best, at);
  return { value: x, result, reached: Math.abs(off) < (calculation.workbook.calculation.maxChange ?? 0.001) };
}

interface Point { readonly x: number; readonly result: number; readonly off: number }
const isAcross = (a: Point, b: Point): boolean => (a.off < 0 && b.off > 0) || (a.off > 0 && b.off < 0); // not if one is no number

// Two numbers between which the goal is: along the slope as long as that leads nearer, else further and further to both sides.
function bracketed(first: Point, at: (x: number) => Point, goesOn: () => boolean): readonly [Point, Point] | undefined {
  let last = first, next = at(first.x + (Math.abs(first.x) * 0.01 || 0.01));
  for (let i = 0; i < 50 && goesOn(); i++) {
    if (next.off === 0) return undefined;
    if (isAcross(last, next)) return [last, next];
    const step = (next.off * (next.x - last.x)) / (last.off - next.off);
    if (!Number.isFinite(step) || step === 0) break;
    const further = at(next.x + step * (i < 3 ? 1 : 1.5)); // a little too far finds the other side
    if (Number.isNaN(further.off) || Math.abs(further.off) > 2 * Math.abs(next.off)) {
      if (isAcross(next, further)) return [next, further];
      break;
    }
    [last, next] = [next, further];
  }
  let below = first, above = first;
  for (let width = Math.abs(first.x) * 0.1 || 0.1; goesOn() && width < 1e300; width *= 2) {
    for (const side of [1, -1]) {
      const from = side > 0 ? above : below, to = at(first.x + side * width);
      if (to.off === 0) return undefined;
      if (isAcross(from, to)) return [from, to];
      if (Number.isNaN(to.off)) continue;
      if (side > 0) above = to;
      else below = to;
    }
  }
  return undefined;
}

// Nearer and nearer to where the sign changes, by Brent's method: along a curve through what is known, or else to the middle.
function between(a: Point, b: Point, at: (x: number) => Point, goesOn: () => boolean): void {
  if (Math.abs(a.off) < Math.abs(b.off)) [a, b] = [b, a];
  let c = a, d = a, halved = true;
  while (goesOn() && b.off !== 0) {
    const width = Math.abs(b.x - a.x), least = 2 ** -52 * Math.max(Math.abs(b.x), 1e-300);
    if (width <= 2 * least) return;
    let x = a.off !== c.off && b.off !== c.off
      ? (a.x * b.off * c.off) / ((a.off - b.off) * (a.off - c.off)) + (b.x * a.off * c.off) / ((b.off - a.off) * (b.off - c.off)) + (c.x * a.off * b.off) / ((c.off - a.off) * (c.off - b.off))
      : b.x - (b.off * (b.x - a.x)) / (b.off - a.off);
    const before = Math.abs(halved ? b.x - c.x : c.x - d.x), quarter = (3 * a.x + b.x) / 4;
    halved = !(x > Math.min(quarter, b.x) && x < Math.max(quarter, b.x)) || Math.abs(x - b.x) >= before / 2 || before < least;
    if (halved) x = (a.x + b.x) / 2;
    const next = at(x);
    if (Number.isNaN(next.off)) return;
    [d, c] = [c, b];
    if (isAcross(a, next) || next.off === 0) b = next;
    else a = next;
    if (Math.abs(a.off) < Math.abs(b.off)) [a, b] = [b, a];
  }
}

// 5 instead of 5.000000000000001, if it is as good.
function tidy(found: Point, at: (x: number) => Point): Point {
  const nearest = Math.abs(found.off) + 2 ** -51 * Math.abs(found.result); // the last digit of the result is chance
  for (const digits of [6, 10, 14]) {
    const short = at(Number(found.x.toPrecision(digits)));
    if (Math.abs(short.off) <= nearest) return short;
  }
  return found;
}
