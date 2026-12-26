// What slicers and timelines list of the data of pivot tables, after these were worked out again: items that are new or that
// other filters leave nothing of, and from when to when there are days.
import type { Op } from '../../core/document/op.ts';
import { defined } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { fromSerial, toSerial } from '../formula/dates.ts';
import type { PivotCache, PivotField, PivotTable, Slicer, SlicerItems, Workbook } from '../model.ts';
import type { PivotContext } from './compute.ts';
import { leftOut } from './counted.ts';
import { axesOf, captionOf } from './fields.ts';
import { ItemsOfFields } from './items.ts';
import { chosenDays, dayOf, isOfTimeline, shownBy, slicedOf, type Sliced, type SlicedItems, type TimelineItems } from './sliced.ts';
import type { PivotData } from './source.ts';
import { compareItems, itemKey } from './values.ts';

type ItemList = Extract<SlicerItems, { readonly from: 'pivot' }>;
export interface SlicerHere {
  readonly sheet: number;
  readonly item: number;                   // in the sheet's list of drawings
  readonly slicer: Slicer;
}
export const slicersIn = ({ sheets }: Pick<Workbook, 'sheets'>): SlicerHere[] =>
  sheets.flatMap(({ drawings = [] }, sheet) => drawings.flatMap(({ slicer }, item) => (slicer ? [{ sheet, item, slicer }] : [])));

// Those that filter the data with a key.
export function slicersOf(workbook: Workbook, key: string): (SlicerHere & { readonly items: SlicedItems; readonly sliced: Sliced })[] {
  return slicersIn(workbook).flatMap((here) => {
    const { items } = here.slicer, sliced = items.from === 'table' ? undefined : slicedOf(workbook, items);
    return sliced?.key === key && items.from !== 'table' ? [{ ...here, items, sliced }] : [];
  });
}

export function renewSlicers(workbook: Workbook, key: string, data: PivotData, context: PivotContext): Op[] {
  const all = slicersOf(workbook, key);
  if (!all.length) return [];
  const items = new ItemsOfFields(all[0]!.sliced.cache.fields, data, context);
  return all.flatMap(({ sheet, item, items: old, sliced }): Op[] => {
    const now = old.from === 'dates' ? withBounds(workbook, old, sliced, items) : withItems(old, sliced, data, items, context);
    return equal(old, now) ? [] : [{ path: ['sheets', sheet, 'drawings', item, 'slicer', 'items'], set: now }];
  });
}

// In their order, and what is blank at the end; groups as they follow each other. Items of calculations have no data that could be missing.
function withItems(old: ItemList, sliced: Sliced, { count }: PivotData, items: ItemsOfFields, context: PivotContext): ItemList {
  const { field, place, cache: { fields, calculated = [] }, tables: [table] } = sliced, { items: values, codes } = items.of(place), isShown = shownBy(sliced);
  const isOut = table && leftOut(table.pivot, fields, items, count, context, place), there = new Set<string>(), left = new Set<string>();
  for (let record = 0; record < count; record++) {
    const key = itemKey(values[codes[record]!]!);
    there.add(key);
    if (!isOut?.[record]) left.add(key);
  }
  for (const one of calculated) if (one.field === place) for (const keys of [there, left]) keys.add(itemKey(one.item));
  const known = (field.items ?? values).filter((item) => old.gone !== false || there.has(itemKey(item))), were = new Map(old.list.map((one) => [itemKey(one.value ?? one.text), one]));
  const isBySteps = field.group !== undefined && field.group.by !== 'items', side = old.descending ? -1 : 1, places = new Map(known.map((item, i) => [item, i]));
  const inOrder = known.toSorted((a, b) => (a === null || b === null ? compareItems(a, b) : side * (isBySteps ? places.get(a)! - places.get(b)! : compareItems(a, b, old.listOrder !== false))));
  const list = inOrder.map((value) => {
    const key = itemKey(value), text = captionOf(value, {}, field, context), chosen = isShown?.(value) ?? were.get(key)?.chosen ?? true;
    return { text, ...(value !== text && { value }), ...(chosen && { chosen }), ...(!left.has(key) && { empty: true }) };
  });
  return { ...old, list };
}

// Whole years, as Excel has them.
function withBounds(workbook: Workbook, old: TimelineItems, { place, cache: { fields } }: Sliced, items: ItemsOfFields): TimelineItems {
  const { date1904 = false } = workbook.calculation, group = fields[place]?.group;
  let first = Infinity, last = -Infinity;
  for (const value of items.column(group?.of ?? place).values) {
    if (typeof value !== 'number') continue;
    first = Math.min(first, value);
    last = Math.max(last, value);
  }
  const { chosen: _, ...rest } = old, chosen = chosenDays(workbook, old);
  if (first > last) return defined({ ...rest, chosen });
  const newYear = (serial: number, years: number): string => dayOf(toSerial(fromSerial(Math.floor(serial), date1904).year + years, 1, 1, date1904), date1904);
  return defined({ ...rest, start: newYear(first, 0), end: newYear(last, 1), chosen });
}

// What a table has of slicers that somebody took away since: what is hidden of a field counts only where the field is shown.
export function withoutGone(pivot: PivotTable, cache: PivotCache, filtered: ReadonlySet<string>): PivotTable {
  const { rows, columns } = axesOf(pivot), placed = new Set([...rows, ...columns, ...pivot.pageFields ?? []].map((field) => cache.fields[field]?.name));
  const isOld = (name: string, { sliced, filters }: PivotField): boolean =>
    !filtered.has(name) && (sliced === true || (!placed.has(name) && filters?.some(isOfTimeline) === true));
  const all = Object.entries(pivot.fields ?? {});
  if (!all.some(([name, field]) => isOld(name, field))) return pivot;
  const fields = Object.fromEntries(all.map(([name, field]) => {
    if (!isOld(name, field)) return [name, field];
    const { sliced: _, hidden, filters, ...rest } = field, left = placed.has(name) ? filters : filters?.filter((filter) => !isOfTimeline(filter));
    return [name, { ...rest, ...(hidden && placed.has(name) && { hidden }), ...(left?.length && { filters: left }) }];
  }));
  return { ...pivot, fields };
}

// Slicers know their tables by name.
export const renamedIn = (workbook: Workbook, sheet: string, from: string, to: string): Op[] =>
  slicersIn(workbook).flatMap(({ sheet: index, item, slicer: { items } }): Op[] => (items.from === 'table' ? [] : (items.pivots ?? []).flatMap((pivot, i) =>
    (pivot.sheet === sheet && pivot.name === from ? [{ path: ['sheets', index, 'drawings', item, 'slicer', 'items', 'pivots', i, 'name'], set: to }] : []))));
