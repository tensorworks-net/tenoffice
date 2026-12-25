// What Excel does on Refresh, as plain data: the fields of a cache as its data has them now, and a pivot table worked out
// from them. Which operations make that of a workbook is in edit.ts.
import { setEntry } from '../../core/entries.ts';
import type { PivotCache, PivotCacheField, PivotDataField, PivotField, PivotGroup, PivotTable, PivotValue } from '../model.ts';
import { type PivotCell, layPivot, type PivotShape, type PivotWords } from './cells.ts';
import { computePivot, type PivotContext } from './compute.ts';
import { settingsOf } from './fields.ts';
import { orderOf } from './items.ts';
import { groupByItems, groupBySteps } from './groups.ts';
import { coded, type PivotColumn, type PivotData } from './source.ts';
import { compareItems, itemKey, VALUES } from './values.ts';

// ---- the fields of the data ----

// Whether the data has a field, and not only the table.
export const isOfData = ({ formula, group }: PivotCacheField, place: number): boolean =>
  formula === undefined && (group === undefined || group.of === place);

export interface RefreshedCache {
  readonly cache: PivotCache;
  readonly placeOf: (field: number) => number | undefined; // where a field of before is now
  readonly isSame: boolean;                // all fields are where they were
}

// Fields are the same if they have the same name. Items stay in their places, for slicers and formats name them by these,
// and new ones follow. `needed` are the fields that have to be told apart by items.
export function refreshCache(
  { records: _, ...cache }: PivotCache,
  data: PivotData, needed: ReadonlySet<number>,
  context: PivotContext = {},
): RefreshedCache {
  const { fields: before, calculated } = cache,
    names = data.columns.map(({ name }) => name.toLowerCase());
  const own = before.flatMap((field, i) => (isOfData(field, i) ? [i] : [])),
    isSame = own.length === names.length && own.every((i, at) => before[i]!.name.toLowerCase() === names[at]);
  const places = new Map<number, number>();
  if (isSame) before.forEach((_field, i) => places.set(i, i));
  else {
    for (const i of own) {
      const at = names.indexOf(before[i]!.name.toLowerCase());
      if (at >= 0) places.set(i, at);
    }
    let next = names.length;
    before.forEach(({ group }, i) => {
      if (!own.includes(i) && (!group || places.has(group.of))) places.set(i, next++);
    });
  }
  const old = new Map([...places].map(([from, to]) => [to, from]));
  const columns = new Map<number, PivotColumn>(
    isSame ? own.map((i, at) => [i, data.columns[at]!]) : data.columns.map((column, at) => [at, column]),
  );
  const items = new Map<number, readonly PivotValue[]>(); // of the data, for fields and for what is grouped
  const itemsOf = (place: number): readonly PivotValue[] => {
    let found = items.get(place);
    if (!found) items.set(place, (found = coded(columns.get(place)?.values ?? []).items));
    return found;
  };
  const steps = (
    group: Exclude<PivotGroup, { by: 'items' }>,
    of: number, known: readonly PivotValue[] | undefined,
  ): Pick<PivotCacheField, 'items' | 'group'> => {
    const { items: captions, start, end } = groupBySteps(group, itemsOf(of), known, context);
    return { items: captions, group: { ...group, of, span: [start, end] } };
  };
  const refreshed = (place: number): PivotCacheField => {
    const from = old.get(place),
      field = from === undefined ? undefined : before[from],
      column = columns.get(place),
      { dates: _, items: known, ...rest } = field ?? { name: '' };
    const kind = column?.dates ? { dates: true } : {};
    if (!field) return { name: column!.name, ...(column!.number !== undefined && { number: column!.number }) };
    const { group } = field;
    if (field.formula !== undefined) return field;
    if (group?.by === 'items') {
      const base = places.get(group.of)!,
        whole = coded(columns.get(base)!.values, before[group.of]!.items).items,
        groups = groupByItems(group, field, before[group.of]!.items ?? [], whole);
      return { ...field, items: groups.items, group: { ...group, of: base, items: groups.places } };
    }
    if (group) {
      const base = places.get(group.of)!;
      return { ...rest, ...steps(group, base, known) };
    }
    return {
      ...rest,
      name: column!.name,
      ...(known || needed.has(from!) ? { items: coded(column!.values, known).items, ...kind } : {}),
    };
  };
  const fields = Array.from({ length: Math.max(-1, ...places.values(), ...columns.keys()) + 1 }, (_field, place) =>
    refreshed(place),
  );
  const kept = calculated?.flatMap((one) => {
    const field = places.get(one.field);
    return field === undefined ? [] : [{ ...one, field }];
  });
  return { cache: { ...cache, fields, ...(kept && { calculated: kept }) }, placeOf: (field) => places.get(field), isSame };
}

// ---- the table ----

// A table whose fields are in other places, without those that are gone.
function withFieldsAt(pivot: PivotTable, placeOf: (field: number) => number | undefined): PivotTable {
  const { rowFields, columnFields, pageFields, dataFields = [], fields, xml: _, ...rest } = pivot; // the XML names fields by their old places
  const kept = dataFields.flatMap((one, i): [PivotDataField, number][] => {
    const field = placeOf(one.field),
      along = one.showAs?.field,
      place = along === undefined ? undefined : placeOf(along),
      { showAs, ...own } = one;
    return field === undefined
      ? []
      : [
          [
            {
              ...own,
              field,
              ...(showAs &&
                (along === undefined || place !== undefined) && {
                  showAs: { ...showAs, ...(place !== undefined && { field: place }) },
                }),
            },
            i,
          ],
        ];
  });
  const list = (places: readonly number[] = []): readonly number[] =>
    places.flatMap((field) => (field === VALUES ? (kept.length > 1 ? [VALUES] : []) : (placeOf(field) ?? [])));
  const moved: Pick<PivotTable, 'rowFields' | 'columnFields' | 'pageFields'> = {
    rowFields: list(rowFields),
    columnFields: list(columnFields),
    pageFields: list(pageFields),
  };
  const places = new Map(kept.map(([, was], now) => [was, now]));
  return {
    ...rest,
    ...Object.fromEntries(Object.entries(moved).filter(([, places_]) => places_.length)),
    ...(kept.length && { dataFields: kept.map(([field]) => field) }),
    ...(fields && { fields: withDataAt(fields, (data) => places.get(data)) }),
  };
}

// Sorting and filters that go by the totals of a data field, after these have changed.
export const withDataAt = (
  fields: Readonly<Record<string, PivotField>>,
  placeOf: (data: number) => number | undefined,
): Readonly<Record<string, PivotField>> =>
  Object.fromEntries(
    Object.entries(fields).map(([name, { sortBy, sort, filters, ...field }]) => {
      const by = sortBy === undefined ? undefined : placeOf(sortBy),
        tests = filters?.flatMap((filter) => {
          const data = filter.data === undefined ? undefined : placeOf(filter.data);
          return filter.data !== undefined && data === undefined ? [] : [{ ...filter, ...(data !== undefined && { data }) }];
        });
      return [
        name,
        {
          ...field,
          ...(sort && (sortBy === undefined || by !== undefined) && { sort }),
          ...(by !== undefined && { sortBy: by }),
          ...(tests?.length && { filters: tests }),
        },
      ];
    }),
  );

// Items that the table did not know: they come last if its items are in an order of their own, or not at all if it wants no
// new ones.
function withNewItems(
  pivot: PivotTable, before: readonly PivotCacheField[], now: readonly PivotCacheField[],
  placeOf: (field: number) => number | undefined,
): PivotTable {
  const changed: Record<string, PivotField> = {};
  before.forEach((old, i) => {
    const place = placeOf(i),
      field = place === undefined ? undefined : now[place],
      { items } = old;
    if (!field?.items || !items || (field.group && field.group.by !== 'items')) return;
    const known = new Set(items.map(itemKey)),
      fresh = field.items.filter((item) => !known.has(itemKey(item))),
      settings = settingsOf(pivot, now, place!),
      { hidden = [], hidesNew, sort } = settings;
    if (!fresh.length) return;
    const order = sort
      ? undefined
      : [
          ...orderOf(items, settings, old, pivot.options?.listOrder !== false, {}).map((item) => items[item]!),
          ...fresh.toSorted((a, b) => compareItems(a, b)),
        ];
    const isUsual = order?.every((item, at) => at === 0 || compareItems(order[at - 1]!, item) <= 0) ?? true,
      { order: _, ...rest } = settings;
    setEntry(changed, field.name, { ...rest, ...(!isUsual && order && { order }), ...(hidesNew && { hidden: [...hidden, ...fresh] }) });
  });
  return Object.keys(changed).length ? { ...pivot, fields: { ...pivot.fields, ...changed } } : pivot;
}

export interface RefreshedPivot {
  readonly pivot: PivotTable;              // its `range` is still the old one
  readonly shape: PivotShape;
  readonly cells: readonly PivotCell[];
}

export function refreshPivot(
  old: PivotTable, before: PivotCache,
  { cache, placeOf, isSame }: RefreshedCache,
  data: PivotData, words: PivotWords,
  context: PivotContext = {},
): RefreshedPivot {
  const pivot = withNewItems(isSame ? old : withFieldsAt(old, placeOf), before.fields, cache.fields, placeOf);
  const result = computePivot(pivot, cache, data, context),
    { shape, cells } = layPivot(pivot, cache.fields, result, words, context),
    { top, left, pages } = shape;
  return {
    pivot: {
      ...pivot,
      body: {
        top, left,
        rows: result.rows.map(({ line }) => line),
        columns: result.columns.map(({ line }) => line),
        ...(pages && { pages }),
      },
    },
    shape, cells,
  };
}
