// Turns what someone wants a pivot table to show (create.ts) into the fields of its cache and the table of the model, new or
// over what there is.
import { defined, entryOf, setEntry } from '../../core/entries.ts';
import { dateNumber } from '../content.ts';
import type { PivotCacheField, PivotDataField, PivotField, PivotGroup, PivotShare, PivotTable, PivotValue } from '../model.ts';
import type { NewPivot, PivotItemOf, PivotLevel, PivotMeasure, PivotStep } from './create.ts';
import { dataNames } from './fields.ts';
import { withDataAt } from './refresh.ts';
import { itemKey, VALUES } from './values.ts';

type Table = Omit<PivotTable, 'range'>;
export interface Described {
  readonly fields: readonly PivotCacheField[];
  readonly pivot: Table;
}

// `old` is the table as it is so far: what is not said stays. `isNumeric` says whether a field has only numbers.
export function describePivot(
  known: readonly PivotCacheField[], wanted: Partial<NewPivot>, old: Table,
  isNumeric: (field: string) => boolean,
  date1904 = false,
): Described {
  const all = new Fields(known, old.fields, date1904);
  for (const [name, formula] of Object.entries(wanted.formulas ?? {})) all.calculate(name, formula);
  const axes = axesOf(wanted, old, all);
  const measures = wanted.values?.map((measure) => measureOf(measure, all, isNumeric)) ?? old.dataFields ?? [];
  const names = dataNames({ dataFields: measures }, all.fields, wanted.values !== undefined),
    dataFields = measures.map((field, i) => ({ ...field, name: names[i]! }));
  for (const [name, more] of Object.entries(wanted.fields ?? {})) all.set(all.find(name), more);
  // One item alone is only for the filters above, and forgotten with them.
  all.fields.forEach((_, i) => { if (!axes.pageFields?.includes(i)) all.set(i, { selected: undefined }); });
  if (wanted.values) all.moveData(placesIn(old.dataFields ?? [], dataFields));
  const { settings } = all;
  const { rowFields: _r, columnFields: _c, pageFields: _p, dataFields: _d, fields: _f, options, style, ...rest } = old;
  const nowOptions = defined({ ...options, ...wanted.options }),
    nowStyle = wanted.style ?? style;
  return {
    fields: all.fields,
    pivot: {
      ...rest,
      ...(wanted.name !== undefined && { name: wanted.name }),
      ...withValues(axes, dataFields.length > 1),
      ...(dataFields.length && { dataFields }),
      ...(Object.keys(settings).length && { fields: settings }),
      ...(Object.keys(nowOptions).length && { options: nowOptions }),
      ...(nowStyle && { style: nowStyle }),
    },
  };
}

// ---- fields ----

const NO_ITEMS = { order: undefined, hidden: undefined, collapsed: undefined, captions: undefined, number: undefined };
type Changes = { readonly [K in keyof PivotField]?: PivotField[K] | undefined }; // undefined takes away

// The fields of the cache and their settings in the table, as they come to be.
class Fields {
  readonly fields: PivotCacheField[];
  readonly settings: Record<string, PivotField>;
  readonly #said = new Map<string, Changes>(); // of the settings those that are new
  readonly #date1904: boolean;

  constructor(fields: readonly PivotCacheField[], settings: PivotTable['fields'], date1904: boolean) {
    this.fields = [...fields];
    this.settings = { ...settings };
    this.#date1904 = date1904;
  }

  #place(name: string): number {
    return this.fields.findIndex((field) => field.name.toLowerCase() === name.toLowerCase());
  }

  find(name: string): number {
    const place = this.#place(name);
    if (place < 0)
      throw new RangeError(`There is no field '${name}'. There are: ${this.fields.map((field) => field.name).join(', ')}`);
    return place;
  }

  set(field: number, changes: Changes): void {
    const more = eachOnce(changes);
    const { name } = this.fields[field]!, own = defined({ ...entryOf(this.settings, name), ...more }) as PivotField;
    this.#said.set(name, { ...this.#said.get(name), ...more });
    if (Object.keys(own).length) setEntry(this.settings, name, own);
    else delete this.settings[name];
  }

  // What was sorted or filtered by a sum stays so if the sum is still there; what is new goes by the sums as they are now.
  moveData(placeOf: (data: number) => number | undefined): void {
    const moved = withDataAt(this.settings, placeOf);
    this.fields.forEach(({ name }, i) => {
      if (Object.hasOwn(moved, name)) setEntry(this.settings, name, entryOf(moved, name)!);
      this.set(i, this.#said.get(name) ?? {});
    });
  }

  calculate(name: string, formula: string): void {
    const place = this.#place(name), known = this.fields[place];
    if (!known) this.fields.push({ name, formula });
    else if (known.formula !== undefined) this.fields[place] = { ...known, formula };
    else throw new RangeError(`There is a field '${name}' already`);
  }

  // The fields that something in rows, columns or pages stands for.
  level(item: PivotItemOf): number[] {
    if (typeof item === 'string') return [this.find(item)];
    if ('values' in item) return [VALUES];
    const { field: name, group, ...own } = item,
      field = this.find(name),
      places = group === undefined ? [field] : this.#grouped(field, group);
    if (Object.keys(own).length) for (const place of places) this.set(place, own);
    return places;
  }

  #grouped(field: number, group: NonNullable<PivotLevel['group']>): number[] {
    if (typeof group === 'string') return [this.#regroup(field, { of: field, by: group })];
    if (isList(group)) {
      return group.map((by, i) => (i === group.length - 1 ? this.#regroup(field, { of: field, by }) : this.#derived(field, by)));
    }
    const { by = 'numbers', step, start, end } = group;
    const number = (at: typeof start): number | undefined =>
      at === undefined || typeof at === 'number' ? at : dateNumber(at, this.#date1904);
    const size = { start: number(start), end: number(end), step: step === 1 ? undefined : step };
    return [this.#regroup(field, { of: field, by, ...defined(size) } as PivotGroup)];
  }

  // The items of a field are those of its groups, and are found when the table is worked out.
  #regroup(field: number, group: PivotGroup): number {
    const { items: _, group: before, ...rest } = this.fields[field]!;
    if (!before || before.by !== group.by || 'step' in group || 'start' in group || 'end' in group) {
      this.fields[field] = { ...rest, group };
      this.set(field, NO_ITEMS);
    }
    return field;
  }

  // Another field with larger groups of the same, as 'Years (Date)'.
  #derived(field: number, by: PivotStep): number {
    const there = this.fields.findIndex(({ group }, i) => group?.of === field && i !== field && group.by === by);
    if (there >= 0) return there;
    const name = `${by[0]!.toUpperCase()}${by.slice(1)} (${this.fields[field]!.name})`;
    return this.fields.push({ name, group: { of: field, by } }) - 1;
  }
}
// 'North' and 'north' are one item: what was said last counts.
const once = <T>(list: readonly T[], itemOf: (one: T) => PivotValue): T[] =>
  [...new Map(list.map((one) => [itemKey(itemOf(one)), one])).values()];
const eachOnce = (own: Changes): Changes => {
  const { hidden, collapsed, order, captions } = own;
  return {
    ...own,
    ...(hidden && { hidden: once(hidden, (item) => item) }),
    ...(collapsed && { collapsed: once(collapsed, (item) => item) }),
    ...(order && { order: once(order, (item) => item) }),
    ...(captions && { captions: once(captions, ([item]) => item) }),
  };
};
const isList = (group: NonNullable<PivotLevel['group']>): group is readonly PivotStep[] => Array.isArray(group);

// ---- rows, columns and pages ----

type Axes = Pick<PivotTable, 'rowFields' | 'columnFields' | 'pageFields'>;

// A field that is wanted somewhere is no longer where it was.
function axesOf({ rows, columns, pages }: Partial<NewPivot>, old: Table, all: Fields): Axes {
  const taken = new Set<number>(), free = (field: number): boolean => !taken.has(field);
  const listed = (list: readonly PivotItemOf[] | undefined): readonly number[] | undefined => {
    const fields = list && [...new Set(list.flatMap((item) => all.level(item)))].filter(free);
    fields?.forEach((field) => taken.add(field));
    return fields;
  };
  const now = { rowFields: listed(rows), columnFields: listed(columns), pageFields: listed(pages) };
  const rest = (key: keyof Axes): readonly number[] => now[key] ?? (old[key] ?? []).filter(free);
  return { rowFields: rest('rowFields'), columnFields: rest('columnFields'), pageFields: rest('pageFields') };
}

// Several sums have a place among the rows or columns, the last column if nothing is said; one has none.
function withValues({ rowFields = [], columnFields = [], pageFields = [] }: Axes, isSeveral: boolean): Axes {
  const own = (list: readonly number[]): readonly number[] => (isSeveral ? list : list.filter((field) => field !== VALUES));
  const isPlaced = !isSeveral || rowFields.includes(VALUES) || columnFields.includes(VALUES);
  const axes = {
    rowFields: own(rowFields),
    columnFields: [...own(columnFields), ...(isPlaced ? [] : [VALUES])],
    pageFields: own(pageFields),
  };
  return Object.fromEntries(Object.entries(axes).filter(([, list]) => list.length));
}

// ---- values ----

function measureOf(measure: string | PivotMeasure, all: Fields, isNumeric: (field: string) => boolean): PivotDataField {
  const {
    field: name, function: wanted, showAs,
    ...own
  }: PivotMeasure = typeof measure === 'string' ? { field: measure } : measure;
  const field = all.find(name),
    usual = all.fields[field]!.formula !== undefined || isNumeric(name) ? 'sum' : 'count',
    summary = wanted ?? usual;
  return {
    ...own, field, ...(summary !== 'sum' && { function: summary }),
    ...(showAs && { showAs: shareOf(typeof showAs === 'string' ? { as: showAs } : showAs, all) }),
  };
}

const shareOf = ({ field, ...share }: Exclude<PivotMeasure['showAs'], string | undefined>, all: Fields): PivotShare =>
  ({ ...share, ...(field !== undefined && { field: all.find(field) }) });

// Where each of the sums before is now.
const placesIn = (before: readonly PivotDataField[], now: readonly PivotDataField[]) => (data: number): number | undefined => {
  const was = before[data],
    place = was ? now.findIndex((one) => one.field === was.field && (one.function ?? 'sum') === (was.function ?? 'sum')) : data;
  return place < 0 ? undefined : place;
};
