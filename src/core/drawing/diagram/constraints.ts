// What a box and those in it are to be: widths, places, distances, font sizes, each a number or a part of another.
import type { Box, Constraint, Which } from './boxes.ts';

const MILLIMETER = 72 / 25.4;
const FONTS = new Set(['primFontSz', 'secFontSz']), MARGINS = new Set(['lMarg', 'rMarg', 'tMarg', 'bMarg']);

export function* within(box: Box): Generator<Box> {
  for (const one of box.children) { yield one; yield* within(one); }
}

export const chosen = (box: Box, { who, name, points }: Which): Box[] => (who === 'self' ? [box] : who === 'ch' ? box.children : [...within(box)])
  .filter((one) => (name === undefined || one.name === name) && (points === undefined || isOf(one, points)));

const isOf = ({ point: { type } }: Box, wanted: string): boolean => (wanted === 'node' ? type === 'node' || type === 'asst' : wanted === 'norm' ? type === 'node' : type === wanted);

// Left, right and middle follow from each other: along one side, the start, the end, the middle and the length.
const SIDES: Readonly<Record<string, readonly [part: 'start' | 'end' | 'middle', start: string, end: string, middle: string, length: string]>> = {
  l: ['start', 'l', 'r', 'ctrX', 'w'], r: ['end', 'l', 'r', 'ctrX', 'w'], ctrX: ['middle', 'l', 'r', 'ctrX', 'w'],
  t: ['start', 't', 'b', 'ctrY', 'h'], b: ['end', 't', 'b', 'ctrY', 'h'], ctrY: ['middle', 't', 'b', 'ctrY', 'h'],
};

export function valueOf({ values }: Box, type: string): number | undefined {
  const known = values.get(type), side = SIDES[type];
  if (known !== undefined || !side) return known;
  const [part, start, end, middle, length] = side, long = values.get(length), last = values.get(end), half = values.get(middle);
  if (long === undefined) return part === 'start' ? 0 : undefined;
  const from = values.get(start) ?? (last !== undefined ? last - long : half !== undefined ? half - long / 2 : 0);
  return part === 'start' ? from : part === 'end' ? from + long : from + long / 2;
}

// Applies the constraints of a box to it and to those in it. A constraint may refer to a later one, so once more.
export function constrain(box: Box, only: (constraint: Constraint) => boolean = () => true): void {
  for (let round = 0; round < 2; round++) {
    for (const constraint of box.constraints) {
      const { type, of, from, relation, value, factor } = constraint;
      if (!only(constraint)) continue;
      const source = from && chosen(box, from)[0], base = from ? source && valueOf(source, from.type) : value * (FONTS.has(type) || MARGINS.has(type) || type.startsWith('user') ? 1 : MILLIMETER);
      if (base === undefined) continue;
      const result = from ? base * factor : base;
      for (const target of chosen(box, of)) {
        const has = target.values.get(type);
        const wanted = relation === 'gte' && has !== undefined ? Math.max(has, result) : relation === 'lte' && has !== undefined ? Math.min(has, result) : result;
        target.values.set(type, Math.min(wanted, target.limits.get(type) ?? Infinity));
      }
    }
  }
}

export const scaleValues = ({ values }: Box, by: number): void => { for (const [type, value] of values) if (!FONTS.has(type) && !MARGINS.has(type)) values.set(type, value * by); };
