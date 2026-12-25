// The items of the fields of pivot tables: which are the same, and in what order they stand.
import { compareText } from '../formula/coerce.ts';
import type { PivotValue } from '../model.ts';

export const VALUES = -2;                  // stands for the names of the data fields, among the fields of rows or columns

// The same text for values that are one item: capitals make no difference.
export const itemKey = (value: PivotValue): string => {
  switch (typeof value) {
    case 'string': return `t${value.toLowerCase()}`;
    case 'number': return `n${value}`;
    case 'boolean': return `b${value}`;
    default: return value ? `e${value.error}` : '';
  }
};

// Months and weekdays come in the order of the calendar: Excel has these lists from the start.
const LISTS = [
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
  ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
];
const LISTED = new Map(LISTS.flatMap((list, i) => list.map((word, at) => [word, i * 100 + at] as const)));
LISTED.set('may', 204);

const rank = (value: PivotValue): number =>
  (typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : typeof value === 'boolean' ? 2 : value ? 3 : 4);

// Numbers, texts, FALSE, TRUE, errors, and what is blank at the end. What is in a list comes before other texts.
export function compareItems(a: PivotValue, b: PivotValue, byLists = true): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') {
    if (byLists) {
      const first = LISTED.get(a.toLowerCase()), second = LISTED.get(b.toLowerCase());
      if (first !== undefined || second !== undefined)
        return (first ?? Infinity) === (second ?? Infinity) ? 0 : (first ?? Infinity) < (second ?? Infinity) ? -1 : 1;
    }
    return compareText(a, b);
  }
  if (typeof a === 'object' && typeof b === 'object' && a && b) return compareText(a.error, b.error);
  return rank(a) - rank(b) || Number(a === true) - Number(b === true);
}
