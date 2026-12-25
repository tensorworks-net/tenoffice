// The items that the fields of a pivot table have in the data, and the order they are shown in.
import type { PivotCacheField, PivotField, PivotValue } from '../model.ts';
import { groupByItems, groupBySteps, type GroupOptions } from './groups.ts';
import { coded, type CodedColumn, type PivotColumn, type PivotData } from './source.ts';
import { compareItems, itemKey } from './values.ts';

// The items of all fields as they are in the data now.
export class ItemsOfFields {
  readonly #fields: readonly PivotCacheField[];
  readonly #data: PivotData;
  readonly #context: GroupOptions;
  readonly #known = new Map<number, CodedColumn>();
  readonly #columns: ReadonlyMap<string, PivotColumn>;

  constructor(fields: readonly PivotCacheField[], data: PivotData, context: GroupOptions) {
    this.#fields = fields;
    this.#data = data;
    this.#context = context;
    this.#columns = new Map(data.columns.map((column) => [column.name, column]));
  }

  // What the data has for a field, or for the one that it groups.
  column(field: number): Pick<PivotColumn, 'values' | 'counts'> {
    const { name = '', group } = this.#fields[field] ?? {};
    return (
      this.#columns.get(name) ??
      (group && group.of !== field ? this.#columns.get(this.#fields[group.of]?.name ?? '') : undefined) ??
      NO_VALUES
    );
  }

  of(field: number): CodedColumn {
    let found = this.#known.get(field);
    if (!found) {
      this.#known.set(field, NONE); // lest groups go in circles
      this.#known.set(field, (found = this.#read(field)));
    }
    return found;
  }

  #read(field: number): CodedColumn {
    const own = this.#fields[field],
      group = own?.group,
      base = group?.of ?? field;
    if (!group) return this.#sized(coded(this.column(field).values));
    if (group.by === 'items') {
      const { items, codes } = this.of(base),
        groups = groupByItems(group, own!, this.#fields[base]?.items ?? [], items);
      return { items: groups.items, codes: codes.map((item) => groups.places[item]!) };
    }
    const raw = coded(this.column(base).values),
      { items, place } = groupBySteps(group, raw.items, own!.items, this.#context),
      places = raw.items.map(place);
    return this.#sized({ items, codes: raw.codes.map((item) => places[item]!) });
  }

  #sized<T extends CodedColumn>(column: T): T {
    return column.codes.length >= this.#data.count
      ? column
      : { ...column, items: column.items.length ? column.items : [null], codes: new Int32Array(this.#data.count) };
  }
}
const NO_VALUES = { values: [] };
const NONE = { items: [], codes: new Int32Array(0) };

// The items of a field, by their places in the cache, in the order they are shown.
export function orderOf(
  items: readonly PivotValue[],
  { order, sort, sortBy, captions }: PivotField,
  field: PivotCacheField | undefined, byLists: boolean, context: GroupOptions,
): number[] {
  const all = items.map((_, i) => i),
    isBySteps = field?.group !== undefined && field.group.by !== 'items';
  const places = new Map(order?.map((item, i) => [itemKey(item), i])),
    isKnown = order !== undefined && items.every((item) => places.has(itemKey(item)));
  if (sort && sortBy === undefined && !isBySteps && !isKnown) {
    const texts = captions && new Map(captions.map(([item, caption]) => [itemKey(item), caption])),
      shown = (i: number): PivotValue => texts?.get(itemKey(items[i]!)) ?? items[i]!;
    all.sort(
      (a, b) =>
        compareItems(shown(a), shown(b), byLists) * (sort === 'descending' && items[a] !== null && items[b] !== null ? -1 : 1),
    );
    return all;
  }
  if (sort === 'descending' && sortBy === undefined && isBySteps) return all.reverse();
  if (!isBySteps || order) all.sort((a, b) => (isBySteps ? a - b : compareItems(items[a]!, items[b]!, byLists)));
  if (!order) return all;
  const last = order.length;
  return all.sort((a, b) => (places.get(itemKey(items[a]!)) ?? last) - (places.get(itemKey(items[b]!)) ?? last));
}
