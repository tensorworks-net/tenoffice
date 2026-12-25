// Numbers that are shown as a part of others, as the difference from others, or added up on the way.
import type { PivotDataField, PivotFunction, PivotShare, PivotValue, Scalar } from '../model.ts';
import type { PivotTree } from './tree.ts';
import { itemKey, VALUES } from './values.ts';

export interface SharesOf {
  readonly axes: { readonly rows: readonly number[]; readonly columns: readonly number[] };
  readonly trees: { readonly rows: PivotTree; readonly columns: PivotTree };
  readonly dataFields: readonly PivotDataField[];
  readonly items: (field: number) => readonly PivotValue[];
  readonly plain: (row: number, column: number, field: PivotDataField | undefined, summary?: PivotFunction) => Scalar | undefined;
}
type Share = (
  share: PivotShare, row: number, column: number, field: PivotDataField, summary?: PivotFunction,
) => Scalar | undefined;

const NOT_THERE: Scalar = { error: '#N/A' }, NOTHING: Scalar = { error: '#DIV/0!' };
const numberOf = (value: Scalar | undefined): number => (typeof value === 'number' ? value : 0);
// Nothing is no part of something, and nothing at all of nothing.
const part = (value: Scalar | undefined, whole: Scalar | undefined): Scalar | undefined =>
  value === undefined
    ? whole === undefined
      ? undefined
      : 0
    : typeof value !== 'number'
      ? value
      : numberOf(whole) === 0
        ? NOTHING
        : value / numberOf(whole);

export function sharesOf({ axes, trees, items, plain }: SharesOf): Share {
  // Where a field is: the axis, and how deep.
  const placeOf = (field: number): { readonly tree: PivotTree; readonly isRows: boolean; readonly depth: number } | undefined => {
    for (const isRows of [true, false]) {
      const depth = (isRows ? axes.rows : axes.columns).filter((one) => one !== VALUES).indexOf(field);
      if (depth >= 0) return { tree: isRows ? trees.rows : trees.columns, isRows, depth };
    }
    return undefined;
  };

  return ({ as, field: along = -1, item }, row, column, field, summary) => {
    const at = (r: number | undefined, c: number | undefined): Scalar | undefined =>
      r === undefined || c === undefined ? undefined : plain(r, c, field, summary);
    const value = at(row, column), { rows, columns } = trees;
    const above = (tree: PivotTree, node: number): number => Math.max(0, tree.parents[node]!);
    switch (as) {
      case 'percentOfTotal': return part(value, at(0, 0));
      case 'percentOfRow': return part(value, at(row, 0));
      case 'percentOfCol': return part(value, at(0, column));
      case 'percentOfParentRow': return part(value, at(above(rows, row), column));
      case 'percentOfParentCol': return part(value, at(row, above(columns, column)));
      case 'index': {
        const divisor = numberOf(at(row, 0)) * numberOf(at(0, column));
        return value === undefined ? undefined : divisor === 0 ? NOTHING : (numberOf(value) * numberOf(at(0, 0))) / divisor;
      }
      default:
    }
    // The others go along the items of a field.
    const place = placeOf(along);
    if (!place) return NOT_THERE;
    const { tree, isRows, depth } = place, node = isRows ? row : column, path = tree.path(node);
    const with_ = (other: number | undefined): Scalar | undefined => (isRows ? at(other, column) : at(row, other));
    if (path.length <= depth) return as === 'percentOfParent' ? undefined : as === 'percent' ? undefined : undefined;
    const parent = tree.find(path.slice(0, depth))!,
      siblings = tree.children[parent]!.map((child) => tree.items[child]!),
      own = siblings.indexOf(path[depth]!);
    const beside = (sibling: number): Scalar | undefined =>
      with_(tree.find([...path.slice(0, depth), sibling, ...path.slice(depth + 1)]));
    switch (as) {
      case 'percentOfParent': return part(value, with_(tree.find(path.slice(0, depth + 1))));
      case 'runTotal': case 'percentOfRunningTotal': {
        let sum = 0;
        for (const sibling of siblings.slice(0, own + 1)) sum += numberOf(beside(sibling));
        return as === 'runTotal'
          ? sum
          : part(
              sum,
              with_(tree.find([...path.slice(0, depth), ...path.slice(depth + 1)])) ??
                siblings.reduce((all, sibling) => all + numberOf(beside(sibling)), 0),
            );
      }
      case 'rankAscending': case 'rankDescending': {
        if (typeof value !== 'number') return undefined;
        const others = new Set(
          siblings.flatMap((sibling) => {
            const one = beside(sibling);
            return typeof one === 'number' && (as === 'rankAscending' ? one < value : one > value) ? [one] : [];
          }),
        );
        return others.size + 1;
      }
      default: {
        const isStep = typeof item === 'object' && item !== null && 'step' in item;
        const other = isStep
          ? siblings[own + item.step]
          : items(along).findIndex((one) => itemKey(one) === itemKey(item ?? null));
        if (isStep && other === undefined) return as === 'percent' ? (value === undefined ? undefined : 1) : undefined;
        if (other === undefined || other < 0) return NOT_THERE;
        if (other === path[depth]) return as === 'percent' ? (value === undefined ? undefined : 1) : undefined;
        const base = beside(other);
        if (as === 'percent')
          return value === undefined && base === undefined
            ? undefined
            : base === undefined
              ? { error: '#NULL!' }
              : part(value ?? 0, base);
        if (as === 'difference') return value === undefined && base === undefined ? undefined : numberOf(value) - numberOf(base);
        return base === undefined
          ? value === undefined
            ? undefined
            : { error: '#NULL!' }
          : part(numberOf(value) - numberOf(base), base);
      }
    }
  };
}
