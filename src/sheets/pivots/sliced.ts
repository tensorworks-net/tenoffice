// What slicers and timelines filter of pivot tables: which field of which data that is, and what is chosen there. The tables
// know that; what the slicer says of it itself is for when there are none.
import { entryOf } from '../../core/entries.ts';
import { fromSerial, toSerial } from '../formula/dates.ts';
import type { PivotCache, PivotCacheField, PivotField, PivotFilter, PivotTable, PivotValue, SlicerItems, Workbook } from '../model.ts';
import { itemKey } from './values.ts';

export type SlicedItems = Extract<SlicerItems, { readonly from: 'pivot' | 'dates' }>;
export type TimelineItems = Extract<SlicerItems, { readonly from: 'dates' }>;
export interface SlicedTable {
  readonly sheet: number;
  readonly item: number;                   // in the sheet's list
  readonly pivot: PivotTable;
}
export interface Sliced {
  readonly key: string;                    // in `pivotCaches`
  readonly cache: PivotCache;
  readonly field: PivotCacheField;
  readonly place: number;                  // of the field
  readonly tables: readonly SlicedTable[];
}

// Undefined: the data or the field is gone, or it is a cube's.
export function slicedOf({ sheets, pivotCaches }: Workbook, { field: name, pivots = [], data }: SlicedItems): Sliced | undefined {
  const found = pivots.flatMap((one): SlicedTable[] => {
    const sheet = sheets.findIndex(({ id }) => id === one.sheet), all = sheets[sheet]?.pivots ?? [];
    const item = all.findIndex((pivot) => pivot.name === one.name);
    return item < 0 ? [] : [{ sheet, item, pivot: all[item]! }];
  });
  const key = found[0]?.pivot.cache ?? data, cache = key === undefined ? undefined : entryOf(pivotCaches, key);
  const place = cache?.fields.findIndex((one) => one.name === name) ?? -1;
  if (key === undefined || !cache || place < 0) return undefined;
  return { key, cache, field: cache.fields[place]!, place, tables: found.filter(({ pivot }) => pivot.cache === key) };
}

export const settingsIn = ({ pivot: { fields } }: SlicedTable, field: string): PivotField | undefined => entryOf(fields, field);

// Which items the tables show. All that one slicer filters show the same ones, so the first can tell; undefined: there is none.
export function shownBy({ field: { name }, place, tables: [table] }: Sliced): ((item: PivotValue) => boolean) | undefined {
  if (!table) return undefined;
  const { hidden = [], selected } = settingsIn(table, name) ?? {}, out = new Set(hidden.map(itemKey));
  if (selected === undefined || !table.pivot.pageFields?.includes(place)) return (item) => !out.has(itemKey(item));
  return (item) => itemKey(item) === itemKey(selected);
}

// ---- timelines ----

export interface Days {
  readonly start: string;                  // the first and the last one, as 'yyyy-mm-dd'
  readonly end: string;
}
const two = (value: number): string => String(value).padStart(2, '0');
export function dayOf(serial: number, date1904?: boolean): string {
  const { year, month, day } = fromSerial(Math.floor(serial), date1904 === true);
  return `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`;
}
export function serialOf(day: string, date1904?: boolean): number {
  const [year = 1900, month = 1, date = 1] = day.split('-').map(Number);
  return toSerial(year, month, date, date1904 === true);
}

const TIMELINE = 'dateBetween';
export const filterOf = ({ start, end }: Days, date1904?: boolean): PivotFilter =>
  ({ type: TIMELINE, values: [serialOf(start, date1904), serialOf(end, date1904)] });
export const isOfTimeline = ({ type }: PivotFilter): boolean => type === TIMELINE;

// The period a timeline shows; undefined for all there is.
export function chosenDays(workbook: Workbook, items: TimelineItems): Days | undefined {
  const [table] = slicedOf(workbook, items)?.tables ?? [];
  if (!table) return items.chosen;
  const [first, last = first] = settingsIn(table, items.field ?? '')?.filters?.find(isOfTimeline)?.values?.map(Number) ?? [];
  const { date1904 } = workbook.calculation;
  return first === undefined || last === undefined || !(first <= last) ? undefined : { start: dayOf(first, date1904), end: dayOf(last, date1904) };
}
