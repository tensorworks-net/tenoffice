// What a box and those in it are to be: widths, places, distances, font sizes, each a number or a part of another.
import { asLaidOut, type Box, type Constraint, type Which } from './boxes.ts';
import { isType } from './data.ts';

const MILLIMETER = 72 / 25.4;
const SHARES = new Set(['alignOff', 'pyraAcctRatio']);
const FONTS = new Set(['primFontSz', 'secFontSz']), MARGINS = new Set(['lMarg', 'rMarg', 'tMarg', 'bMarg']);

export function* within(box: Box): Generator<Box> {
  for (const one of box.children) { yield one; yield* within(one); }
}

export const chosen = (box: Box, { who, name, points }: Which): Box[] => (who === 'self' ? [box] : who === 'ch' ? box.children : [...within(box)])
  .filter((one) => (name === undefined || one.name === name) && (points === undefined || isOf(one, points)));

// By the point that a box presents: one that only holds others is none's.
const isOf = ({ texts: [first] }: Box, wanted: string): boolean => first !== undefined && isType(first, wanted);

// Left, right and middle follow from each other: along one side, the start, the end, the middle and the length.
const SIDES: Readonly<Record<string, readonly [part: 'start' | 'end' | 'middle', start: string, end: string, middle: string, length: 'w' | 'h']>> = {
  l: ['start', 'l', 'r', 'ctrX', 'w'], r: ['end', 'l', 'r', 'ctrX', 'w'], ctrX: ['middle', 'l', 'r', 'ctrX', 'w'],
  t: ['start', 't', 'b', 'ctrY', 'h'], b: ['end', 't', 'b', 'ctrY', 'h'], ctrY: ['middle', 't', 'b', 'ctrY', 'h'],
};

// What was said of a length, unless the text in it takes more.
export function lengthOf({ values, least, most }: Box, way: 'w' | 'h'): number | undefined {
  const said = values.get(way);
  return said === undefined ? undefined : least[way] ? Math.max(said, Math.min(least[way], most[way])) : said;
}

// A length that nobody has said is what the box has by now, but for what somebody made it larger or smaller by hand.
export function valueOf(box: Box, type: string): number | undefined {
  const { values } = box, { width, height } = asLaidOut(box), side = SIDES[type], known = type === 'w' || type === 'h' ? lengthOf(box, type) : values.get(type);
  if (known !== undefined) return known;
  if (!side) return type === 'w' ? width || undefined : type === 'h' ? height || undefined : undefined;
  const [part, start, end, middle, length] = side, last = values.get(end), half = values.get(middle);
  const long = lengthOf(box, length) ?? ((length === 'w' ? width : height) || undefined);
  if (long === undefined) return part === 'start' ? 0 : undefined;
  const from = values.get(start) ?? (last !== undefined ? last - long : half !== undefined ? half - long / 2 : 0);
  return part === 'start' ? from : part === 'end' ? from + long : from + long / 2;
}

// Boxes that are to be alike, and nothing on how large. Lengths as the longest is, letters as the smallest are.
export const isEquality = ({ from, relation, value }: Constraint): boolean => relation === 'equ' && !from && !value;

function equalize(among: readonly Box[], type: string): void {
  const boxes = among.filter(({ said }) => !said.has(type));
  let first: Box | undefined;
  for (const one of boxes) {
    const has = one.values.get(type), best = first?.values.get(type);
    if (has !== undefined && (best === undefined || (FONTS.has(type) ? has < best : has > best))) first = one;
  }
  if (!first) return;
  const value = first.values.get(type)!, owner = first.owners.get(type);
  for (const one of boxes) { one.values.set(type, value); if (owner) one.owners.set(type, owner); }
}

// No more and no less than the same: that does nothing in PowerPoint, where a plain constraint stands before the two.
const isBothWays = ({ type, of, from, relation, factor }: Constraint, all: readonly Constraint[]): boolean => (relation === 'gte' || relation === 'lte') && all.some((one) =>
  one.relation === (relation === 'gte' ? 'lte' : 'gte') && one.type === type && one.factor === factor && one.of.name === of.name && one.from?.type === from?.type && one.from?.name === from?.name);

const ACROSS = new Set(['w', 'l', 'r', 'ctrX', 'lOff', 'rOff', 'ctrXOff', 'wOff']), DOWN = new Set(['h', 't', 'b', 'ctrY', 'tOff', 'bOff', 'ctrYOff', 'hOff']);

// Applies the constraints of a box to it and to those in it. A constraint may refer to a later one, so once more. Where
// a row had to be made smaller, that is done to what is said of its boxes as a part of the row: the rest follows from it.
export function constrain(box: Box, only: (constraint: Constraint) => boolean = () => true): void {
  for (let round = 0; round < 2; round++) {
    for (const constraint of box.constraints) {
      const { type, of, from, relation, value, factor } = constraint;
      if (!only(constraint)) continue;
      if (isBothWays(constraint, box.constraints)) continue;
      if (isEquality(constraint)) { equalize(chosen(box, of), type); continue; }
      const source = from && chosen(box, from)[0], base = from ? (source ? valueOf(source, from.type) : box.absent.get(`${from.name} ${from.type}`)) : value * (FONTS.has(type) || MARGINS.has(type) || SHARES.has(type) || type.startsWith('user') ? 1 : MILLIMETER);
      if (base === undefined) continue;
      const along = from && !ACROSS.has(type) && !DOWN.has(type) ? from.type : type, isPart = of.who !== 'self' && (!from || from.who === 'self') && (ACROSS.has(along) || DOWN.has(along));
      const smaller = isPart ? (ACROSS.has(along) ? box.scaleX : box.scaleY) : 1, owner = isPart ? box : from && source?.owners.get(from.type);
      // A length by the size of letters is so many millimeters for each point of it, and margins the other way round.
      const isSmall = FONTS.has(type) || MARGINS.has(type), unit = !from || FONTS.has(from.type) === isSmall || from.type.endsWith('Marg') ? 1 : isSmall ? 1 / MILLIMETER : MILLIMETER, result = (from ? base * factor * unit : base) * smaller;
      const targets = chosen(box, of);
      if (!targets.length && of.name) box.absent.set(`${of.name} ${type}`, result);
      for (const target of targets) {
        const has = target.values.get(type), said = target.said.get(type);
        if (said !== undefined) { target.values.set(type, said); continue; }
        // One without a value says that there is one, and leaves it to others to say more.
        if (!from && !value) { if (has === undefined) target.values.set(type, 0); continue; }
        // What a box further out says wins, unless this only sets a limit to it.
        if (relation !== 'gte' && relation !== 'lte') {
          const sayer = target.sayers.get(type);
          if (sayer && sayer.depth < box.depth) continue;
          target.sayers.set(type, box);
        }
        if (relation === 'lte' && (type === 'w' || type === 'h')) target.most[type] = Math.min(target.most[type], result);
        if (relation === 'gte' && has === undefined && target.algorithm !== 'sp' && (type === 'w' || type === 'h')) { target.floor[type] = result; continue; }
        const wanted = relation === 'gte' && has !== undefined ? Math.max(has, result) : relation === 'lte' && has !== undefined ? Math.min(has, result) : result;
        target.values.set(type, Math.min(wanted, target.limits.get(type) ?? Infinity));
        if (wanted === result) { if (owner) target.owners.set(type, owner); else target.owners.delete(type); }
      }
    }
    // Whatever was said of one of them is so for all.
    for (const constraint of box.constraints) if (isEquality(constraint) && only(constraint)) equalize(chosen(box, constraint.of), constraint.type);
  }
}

export const scaleValues = ({ values }: Box, by: number): void => { for (const [type, value] of values) if (!FONTS.has(type) && !MARGINS.has(type) && !SHARES.has(type)) values.set(type, value * by); };
