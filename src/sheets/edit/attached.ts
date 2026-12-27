// What is attached to cells without being in them: merges, conditional formats, validations, links and comments. Each is
// for some ranges; when cells are cleared, pasted over or given something else, these are cut out of them.
import type { Op, Path } from '../../core/document/op.ts';
import { append } from '../../core/lists.ts';
import { copyFormula } from '../formula/rewrite.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { bounds, contains, intersection, parseRange, parseRanges, rangeName, rangesName, without } from '../refs.ts';
import { cutOut, joined, meeting } from './ranges.ts';
import { textsIn } from './texts.ts';

// Items of a list that become others, several or none. Neighbors go together, and the last ones first, so that each is
// still where it was.
export function replaceItems<T>(path: Path, list: readonly T[], change: (item: T, at: number) => readonly T[] | undefined): Op[] {
  const ops: { path: Path; at: number; remove: number; insert: T[] }[] = [];
  for (const [at, item] of list.entries()) {
    const now = change(item, at), last = ops.at(-1);
    if (!now) continue;
    if (last && last.at + last.remove === at) {
      last.remove++;
      append(last.insert, now);
    } else ops.push({ path, at, remove: 1, insert: [...now] });
  }
  return ops.reverse();
}

export const removeWhere = <T>(
  index: number, key: keyof Sheet & string, list: readonly T[] | undefined, isGone: (item: T) => boolean,
): Op[] => replaceItems(['sheets', index, key], list ?? [], (item) => (isGone(item) ? [] : undefined));

// The slicers of a table after its columns have moved: those of a column that is gone, or of a table that is, go too.
export const moveSlicers = ({ sheets }: Workbook, table: string, placeOf: (column: number) => number | undefined = () => undefined): Op[] =>
  sheets.flatMap(({ drawings = [] }, index) => replaceItems(['sheets', index, 'drawings'], drawings, (item) => {
    const { slicer } = item, items = slicer?.items;
    if (!slicer || items?.from !== 'table' || items.table !== table) return undefined;
    const column = placeOf(items.column);
    return column === items.column ? undefined : column === undefined ? [] : [{ ...item, slicer: { ...slicer, items: { ...items, column } } }];
  }));

// Those whose cells all go.
export const removePivots = (index: number, { pivots }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'pivots', pivots, ({ range }) => isWithin(range, ranges));

export const unmerge = (index: number, { merges }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'merges', merges, (merge) => ranges.some((range) => meets(merge, range)));

export const meets = (text: string, range: CellRange): boolean => {
  const own = parseRange(text);
  return own !== undefined && intersection(own, range) !== undefined;
};

export type Conditional = 'conditions' | 'validations';

// Takes cells out of conditional formats or validations. Their formulas count from the first cell, so if that goes they
// are written for the one that is first then.
export function cutConditions(
  index: number, sheet: Sheet, key: Conditional, holes: readonly CellRange[], only: (item: number) => boolean = () => true,
  extend?: (item: number) => readonly CellRange[] | undefined,
): Op[] {
  const list: readonly { readonly ranges: string }[] = sheet[key] ?? [], ops: Op[] = [];
  if (!list.length) return ops;
  // A filtered column may have both a rule and a hole on every other row. Find the pairs in one pass.
  const old = list.map(({ ranges }, i) => only(i) ? parseRanges(ranges) : []);
  const hits = meeting(old.flat(), holes);
  let start = hits.length;
  for (let i = list.length - 1; i >= 0; i--) {
    const ranges = old[i]!, more = extend?.(i);
    start -= ranges.length;
    if (!more?.length && !ranges.some((_, k) => hits[start + k]!.length)) continue;
    const left = ranges.flatMap((range, k) => {
      const found = hits[start + k]!;
      return found.length ? cutOut([range], found.map((at) => holes[at]!)) : [range];
    });
    if (more?.length) append(ops, setRanges(index, sheet, key, i, joined([...left, ...more])));
    else if (left.length) append(ops, setRanges(index, sheet, key, i, left));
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
  if (from && (from.top !== to.top || from.left !== to.left)) append(ops, rebased(value, path, to.top - from.top, to.left - from.left));
  return ops;
}

export function rebased(value: object, path: readonly (string | number)[], rows: number, columns: number): Op[] {
  return [...textsIn(value, path)].filter(({ kind }) => kind === 'relative').map(({ path: at, text }) => ({
    path: at, set: copyFormula(text, rows, columns, true),
  }));
}

// Links that are only partly in the ranges stay on the cells beside them.
export function cutLinks(index: number, { links = [] }: Sheet, holes: readonly CellRange[]): Op[] {
  const places = links.map(({ range }) => parseRange(range) ?? NOWHERE), found = meeting(places, holes);
  return replaceItems(['sheets', index, 'links'], links, (link, at) => (found[at]!.length
    ? cutOut([places[at]!], found[at]!.map((hole) => holes[hole]!)).map((range) => ({ ...link, range: rangeName(range) })) : undefined));
}
const NOWHERE: CellRange = { top: -1, left: -1, bottom: -1, right: -1 };

export const removeComments = (index: number, { comments }: Sheet, ranges: readonly CellRange[]): Op[] =>
  removeWhere(index, 'comments', comments, ({ cell }) => ranges.some((range) => meets(cell, range)));

export const isWithin = (text: string, ranges: readonly CellRange[]): boolean => {
  const own = parseRange(text);
  return own !== undefined && ranges.some((range) => contains(range, own));
};
