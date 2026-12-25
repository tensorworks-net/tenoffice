// What a box and those in it are to be: widths, places, distances, font sizes, each a number or a part of another.
import { entryOf } from '../../entries.ts';
import { asLaidOut, hasOwnSize, type Box, type Constraint, type Which } from './boxes.ts';
import { isType } from './data.ts';

const MILLIMETER = 72 / 25.4;
const SHARES = new Set(['alignOff', 'pyraAcctRatio']);
const FONTS = new Set(['primFontSz', 'secFontSz']), MARGINS = new Set(['lMarg', 'rMarg', 'tMarg', 'bMarg']);

export function* within(box: Box): Generator<Box> {
  for (const one of box.children) { yield one; yield* within(one); }
}

// The boxes that a constraint is about. They are asked for hundreds of times, and stay the same once all are made.
export function chosen(box: Box, which: Which): readonly Box[] {
  let known = choices.get(box);
  if (!known) choices.set(box, known = new Map());
  let boxes = known.get(which);
  if (!boxes) known.set(which, boxes = choose(box, which));
  return boxes;
}
const choices = new WeakMap<Box, Map<Which, readonly Box[]>>();

const choose = (box: Box, { who, name, points }: Which): Box[] => (who === 'self' ? [box] : who === 'ch' ? box.children : [...within(box)])
  .filter((one) => (name === undefined || one.name === name) && (points === undefined || isOf(one, points)));

// By the point that a box presents: one that only holds others is none's.
const isOf = ({ texts: [first], algorithm, point }: Box, wanted: string): boolean => {
  const about = first ?? (algorithm === 'conn' ? point : undefined);
  return about !== undefined && isType(about, wanted);
};

// Whether a box goes by the size of another that has been made smaller than its constraints say, and it has not. What is
// said of the box around them, such as the space between them, becomes smaller with them.
export const refersAcross = (box: Box): boolean => box.constraints.some(({ of, from }) => {
  if (!from || from.who === 'self' || of.who === 'self') return false;
  const source = chosen(box, from)[0];
  return source !== undefined && source.shrunk !== 1 && chosen(box, of).some((one) => isApart(source, one));
});
const isApart = (one: Box, other: Box): boolean => Math.abs(one.shrunk - other.shrunk) > 1e-6;

// Left, right and middle follow from each other: along one side, the start, the end, the middle and the length.
const SIDES: Readonly<Record<string, readonly [part: 'start' | 'end' | 'middle', start: string, end: string, middle: string, length: 'w' | 'h']>> = {
  l: ['start', 'l', 'r', 'ctrX', 'w'], r: ['end', 'l', 'r', 'ctrX', 'w'], ctrX: ['middle', 'l', 'r', 'ctrX', 'w'],
  t: ['start', 't', 'b', 'ctrY', 'h'], b: ['end', 't', 'b', 'ctrY', 'h'], ctrY: ['middle', 't', 'b', 'ctrY', 'h'],
};

// What was said of a length, unless the text in it takes more.
export function lengthOf({ values, least }: Box, way: 'w' | 'h'): number | undefined {
  const said = values.get(way);
  return said === undefined ? undefined : Math.max(said, least[way] || -Infinity);
}

// A length that nobody has said is what the box has by now, but for what somebody made it larger or smaller by hand.
export function valueOf(box: Box, type: string): number | undefined {
  if (box.fitted && (type === 'w' || type === 'h')) return box.fitted[type];
  const { values } = box, { width, height } = asLaidOut(box), side = entryOf(SIDES, type), known = type === 'w' || type === 'h' ? lengthOf(box, type) : values.get(type);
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
  let first: Box | undefined;
  for (const one of among) {
    const has = one.values.get(type), best = first?.values.get(type);
    if (has !== undefined && (best === undefined || (FONTS.has(type) ? has < best : has > best))) first = one;
  }
  if (!first) return;
  const value = first.values.get(type)!, owner = first.owners.get(type);
  for (const one of among) { one.values.set(type, value); if (owner) one.owners.set(type, owner); }
}

// No more and no less than the same: that does nothing in PowerPoint, where a plain constraint stands before the two.
function isBothWays({ type, of, from, relation, factor }: Constraint, all: readonly Constraint[]): boolean {
  const opposite = relation === 'gte' ? 'lte' : relation === 'lte' ? 'gte' : undefined;
  return opposite !== undefined && all.some((one) => one.relation === opposite && one.type === type && one.factor === factor
    && one.of.name === of.name && one.from?.type === from?.type && one.from?.name === from?.name);
}

const ACROSS = new Set(['w', 'l', 'r', 'ctrX', 'lOff', 'rOff', 'ctrXOff', 'wOff']), DOWN = new Set(['h', 't', 'b', 'ctrY', 'tOff', 'bOff', 'ctrYOff', 'hOff']);
const isLetters = (type: string): boolean => FONTS.has(type) || MARGINS.has(type);

// Numbers are millimeters for lengths. A length by the size of letters is so many of them for each point of it, and
// letters and margins by a length the other way round.
function unitOf(type: string, from: string | undefined): number {
  if (from === undefined) return isLetters(type) || SHARES.has(type) || type.startsWith('user') ? 1 : MILLIMETER;
  if (MARGINS.has(from) || FONTS.has(from) === isLetters(type)) return 1;
  return isLetters(type) ? 1 / MILLIMETER : MILLIMETER;
}

// Applies the constraints of a box to it and to those in it. A constraint may refer to a later one, so once more.
export function constrain(box: Box, only: (constraint: Constraint) => boolean = () => true): void {
  const constraints = box.constraints.filter((one) => only(one) && !isBothWays(one, box.constraints));
  for (let round = 0; round < 2; round++) {
    for (const one of constraints) if (isEquality(one)) equalize(chosen(box, one.of), one.type); else apply(box, one);
    // Whatever was said of one of them is so for all.
    for (const one of constraints) if (isEquality(one)) equalize(chosen(box, one.of), one.type);
  }
}

// The innermost row that a box is in, within another.
export function rowOf(box: Box, within: Box): Box | undefined {
  let row = box.parent;
  while (row && row !== within && row.algorithm !== 'lin') row = row.parent;
  return row === within ? undefined : row;
}

// Whether a box is a row that gives way when there is no room in one inside it: if there are only rows between the two.
export function yields(box: Box, inner: Box): boolean {
  let at: Box | undefined = inner;
  while (at && at !== box && at.algorithm === 'lin') at = at.parent;
  return box.algorithm === 'lin' && (!at || at === box);
}

function apply(box: Box, { type, of, from, relation, value, factor }: Constraint): void {
  const source = from && chosen(box, from)[0];
  // Margins go by the letters that are there, lengths by those the layout wants, even where the text has a size of its own.
  const base = !from ? value : source ? (MARGINS.has(type) ? source.said.get(from.type) : undefined) ?? valueOf(source, from.type) : box.absent.get(`${from.name} ${from.type}`);
  if (base === undefined) return;
  // Where a row had to be made smaller, that is done to what is said of its boxes as a part of the row: the rest follows.
  const along = from && !ACROSS.has(type) && !DOWN.has(type) ? from.type : type, isAcross = ACROSS.has(along);
  const isPart = of.who !== 'self' && (!from || from.who === 'self') && (isAcross || DOWN.has(along)), smaller = !isPart ? 1 : isAcross ? box.scaleX : box.scaleY;
  const raised = from && of.who === 'self' ? box.raised.get(type) : undefined, unit = unitOf(type, from?.type) * smaller, said = base * (from ? factor : 1) * unit;
  // A rule makes it larger only as far as there is room.
  const outer = box.parent?.inner ?? box.parent, most = (type === 'w' ? outer?.width : outer?.height) || Infinity;
  const owner = isPart ? box : from && source?.owners.get(from.type), full = raised ? Math.max(said, Math.min(base * raised * unit, most)) : said;
  const targets = chosen(box, of);
  if (!targets.length && of.name) box.absent.set(`${of.name} ${type}`, full);
  for (const target of targets) {
    // What a box says that is no row itself, of those in a row in it, becomes smaller with that row.
    const row = rowOf(target, box), isInRow = row !== undefined && owner !== undefined && !yields(owner, row) && (!source || rowOf(source, box) !== row);
    const inRow = !isInRow ? 1 : isAcross ? row.scaleX : DOWN.has(along) ? row.scaleY : 1;
    const result = full * inRow * (from && from.who !== 'self' && of.who !== 'self' && source && isApart(source, target) ? source.shrunk : 1);
    const has = target.values.get(type), length = type === 'w' || type === 'h' ? type : undefined;
    if (result === Infinity && !target.parent) continue; // the whole has the size of its frame
    // One without a value says that there is one, and leaves it to others to say more.
    if (!from && !value) { if (has === undefined) target.values.set(type, 0); continue; }
    if (relation === 'lte') {
      // A box that may grow keeps its size. The limit is one for its text, which shrinks to have room in that, and the box
      // with it. Text of a size of its own does not, so the limit is one for the box after all.
      if (length === 'h' && target.rules.some(({ type: grows, val }) => grows === 'h' && val === 'INF')) {
        if (!from?.type.startsWith('user')) target.most.h = Math.min(target.most.h, result);
        if (has !== undefined && !hasOwnSize(target)) continue;
      }
    } else if (relation === 'gte') {
      if (length && has === undefined && target.algorithm !== 'sp') { target.floor[length] = result; continue; }
    } else {
      // What a box further out says wins, unless this only sets a limit to it.
      const sayer = target.sayers.get(type);
      if (sayer && sayer.depth < box.depth) continue;
      target.sayers.set(type, box);
    }
    const wanted = has === undefined ? result : relation === 'gte' ? Math.max(has, result) : relation === 'lte' ? Math.min(has, result) : result;
    target.values.set(type, Math.min(wanted, target.limits.get(type) ?? Infinity, length === 'h' && hasOwnSize(target) ? target.most.h : Infinity));
    if (wanted === result) { if (owner) target.owners.set(type, owner); else target.owners.delete(type); }
  }
}

export function scaleValues({ values }: Box, by: number): void {
  for (const [type, value] of values) if (!isLetters(type) && !SHARES.has(type)) values.set(type, value * by);
}
