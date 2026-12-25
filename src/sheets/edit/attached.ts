// What is attached to cells without being in them: merges, conditional formats, validations, links and comments. Each is
// for some ranges; when cells are cleared, pasted over or given something else, these are cut out of them.
import type { Op } from '../../core/document/op.ts';
import { copyFormula } from '../formula/rewrite.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet } from '../model.ts';
import { bounds, contains, intersection, parseRange, parseRanges, rangeName, rangesName, without } from '../refs.ts';
import { apart } from './selection.ts';
import { textsIn } from './texts.ts';

export const cutOut = (ranges: readonly CellRange[], holes: readonly CellRange[]): CellRange[] =>
  holes.reduce<CellRange[]>((parts, hole) => parts.flatMap((part) => without(part, hole)), [...ranges]);

// The same cells in fewer ranges, none of them twice: A1 and A2:A3 are A1:A3.
export const joined = (ranges: readonly CellRange[]): CellRange[] => {
  const fewer = joinedUp(ranges), separate = apart(fewer);
  return separate.length === fewer.length && separate.every((range, i) => range === fewer[i]) ? fewer : joinedUp(separate);
};
function joinedUp(ranges: readonly CellRange[]): CellRange[] {
  const down = joinedAlong(
    [...ranges].sort((a, b) => a.left - b.left || a.right - b.right || a.top - b.top),
    (a, b) => (
      a.left === b.left && a.right === b.right && b.top <= a.bottom + 1 ? { ...a, bottom: Math.max(a.bottom, b.bottom) } : undefined
    ),
  );
  return joinedAlong(
    down.sort((a, b) => a.top - b.top || a.bottom - b.bottom || a.left - b.left),
    (a, b) => (a.top === b.top && a.bottom === b.bottom && b.left <= a.right + 1 ? { ...a, right: Math.max(a.right, b.right) } : undefined),
  );
}
function joinedAlong(sorted: readonly CellRange[], join: (a: CellRange, b: CellRange) => CellRange | undefined): CellRange[] {
  const result: CellRange[] = [];
  for (const range of sorted) {
    const last = result.at(-1), both = last && join(last, range);
    if (both) result[result.length - 1] = both;
    else result.push(range);
  }
  return result;
}

// From the last one back, so that each is still where it was when it is taken out.
export function removeWhere<T>(
  index: number, key: keyof Sheet & string, list: readonly T[] | undefined, isGone: (item: T) => boolean,
): Op[] {
  return (list ?? []).flatMap((item, at) => (isGone(item) ? [{ path: ['sheets', index, key], at, remove: 1, insert: [] }] : [])).reverse();
}

// Those whose cells all go.
export const removePivots = (index: number, { pivots }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'pivots', pivots, ({ range }) => isWithin(range, ranges));

export const unmerge = (index: number, { merges }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'merges', merges, (merge) => ranges.some((range) => meets(merge, range)));

export const meets = (text: string, range: CellRange): boolean => {
  const own = parseRange(text);
  return own !== undefined && intersection(own, range) !== undefined;
};

type Conditional = 'conditions' | 'validations';

// Takes cells out of conditional formats or validations. Their formulas count from the first cell, so if that goes they
// are written for the one that is first then.
export function cutConditions(
  index: number, sheet: Sheet, key: Conditional, holes: readonly CellRange[], only: (item: number) => boolean = () => true,
): Op[] {
  const list: readonly { readonly ranges: string }[] = sheet[key] ?? [], ops: Op[] = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const old = parseRanges(list[i]!.ranges);
    if (!only(i) || !old.some((range) => holes.some((hole) => intersection(range, hole)))) continue;
    const left = cutOut(old, holes);
    if (left.length) ops.push(...setRanges(index, sheet, key, i, left));
    else ops.push({ path: ['sheets', index, key], at: i, remove: 1, insert: [] });
  }
  return ops;
}

// Puts a condition or validation on other cells, where it means the same for each cell.
export function setRanges(index: number, sheet: Sheet, key: Conditional, item: number, ranges: readonly CellRange[]): Op[] {
  const value = sheet[key]![item]!, path = ['sheets', index, key, item], from = bounds(parseRanges(value.ranges));
  const to = bounds(ranges)!, name = rangesName(ranges);
  if (name === value.ranges) return [];
  const ops: Op[] = [{ path: [...path, 'ranges'], set: name }];
  if (from && (from.top !== to.top || from.left !== to.left)) ops.push(...rebased(value, path, to.top - from.top, to.left - from.left));
  return ops;
}

export function rebased(value: object, path: readonly (string | number)[], rows: number, columns: number): Op[] {
  return [...textsIn(value, path)].filter(({ kind }) => kind === 'relative').map(({ path: at, text }) => ({
    path: at, set: copyFormula(text, rows, columns, true),
  }));
}

// Links that are only partly in the ranges stay on the cells beside them.
export function cutLinks(index: number, { links = [] }: Sheet, holes: readonly CellRange[]): Op[] {
  return links.flatMap((link, at): Op[] => {
    const own = parseRange(link.range), left = own && cutOut([own], holes);
    if (!own || !left || (left.length === 1 && left[0] === own)) return [];
    return [{ path: ['sheets', index, 'links'], at, remove: 1, insert: left.map((range) => ({ ...link, range: rangeName(range) })) }];
  }).reverse();
}

export const removeComments = (index: number, { comments }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'comments', comments, ({ cell }) => ranges.some((range) => meets(cell, range)));

export const isWithin = (text: string, ranges: readonly CellRange[]): boolean => {
  const own = parseRange(text);
  return own !== undefined && ranges.some((range) => contains(range, own));
};
