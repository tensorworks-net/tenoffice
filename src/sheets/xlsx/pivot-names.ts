// Words that SpreadsheetML has for the parts of pivot tables, and its dates.
import type { PivotFunction } from '../model.ts';

// The ways to make one value of many: in the data, in items that are subtotals, and as an attribute of their field.
const SUMMARIES: readonly (readonly [PivotFunction, item: string])[] = [
  ['sum', 'sum'],
  ['count', 'countA'],
  ['average', 'avg'],
  ['max', 'max'],
  ['min', 'min'],
  ['product', 'product'],
  ['countNums', 'count'],
  ['stdDev', 'stdDev'],
  ['stdDevp', 'stdDevP'],
  ['var', 'var'],
  ['varp', 'varP'],
];
export const FUNCTION_OF: ReadonlyMap<string, PivotFunction> = new Map(SUMMARIES.map(([name, item]) => [item, name]));
export const ITEM_OF: ReadonlyMap<PivotFunction, string> = new Map(SUMMARIES);
export const SUBTOTALS = SUMMARIES.map(([summary, item]) => ({ summary, attribute: `${item}Subtotal` }));

// Dates are written as text, and counted from December 30, 1899, whatever Excel shows for the first two months.
const DAY = 86_400_000;
const startOf = (date1904: boolean): number => (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30));
export const serialText = (serial: number, date1904 = false): string =>
  new Date(startOf(date1904) + Math.round((Math.abs(serial) < 1e7 ? serial : 0) * 86_400) * 1000).toISOString().slice(0, 19);
export function serialOf(text: string | undefined, date1904 = false): number | undefined {
  const time = Date.parse(`${text}Z`);
  return Number.isNaN(time) ? undefined : (time - startOf(date1904)) / DAY;
}
