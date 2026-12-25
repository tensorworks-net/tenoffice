// What someone wants a pivot table to show, by the names of its fields, as the table and the fields of its data.
//
//   { source: 'Orders', rows: ['Region', { field: 'Date', group: ['years', 'months'] }], values: ['Price', { field: 'Price', function: 'average' }] }
import { newId } from '../../core/document/patch.ts';
import { dateNumber } from '../content.ts';
import type {
  PivotCache, PivotCacheField, PivotDataField, PivotField, PivotFunction, PivotGroup, PivotOptions, PivotShare, PivotTable,
  Workbook,
} from '../model.ts';
import { parseRange } from '../refs.ts';
import { dataNames } from './fields.ts';
import { withDataAt } from './refresh.ts';
import { type PivotData, sourceName, type SourcePlace } from './source.ts';
import { VALUES } from './values.ts';

export interface NewPivot {
  readonly source: string; // with the names of its columns in the first row: 'Orders' for a table, 'Data!A1:F500', or a name
  readonly name?: string; // default: 'PivotTable1', or the next that is free
  readonly rows?: readonly PivotItemOf[];
  readonly columns?: readonly PivotItemOf[];
  readonly pages?: readonly (string | PivotLevel)[]; // the filters above
  readonly values?: readonly (string | PivotMeasure)[]; // of a name alone: the sum, or the count if there are texts
  readonly fields?: Readonly<Record<string, Partial<PivotField>>>; // more about fields wherever they are
  readonly formulas?: Readonly<Record<string, string>>; // calculated fields: { Net: 'Price - Discount' }
  readonly options?: PivotOptions;
  readonly style?: PivotTable['style'];
}
// `values` is where the names of the values stand, if there are several. Default: after all else in the columns.
export type PivotItemOf = string | PivotLevel | { readonly values: true };

type By = Exclude<PivotGroup['by'], 'items'>;
export interface PivotLevel extends PivotField {
  readonly field: string;
  readonly group?: PivotSteps | By | readonly By[]; // of dates by several, from the outermost on. Each but the last becomes a field: 'Years (Date)'
}
// By `step` numbers or days, from `start` to `end`: default from the first to the last there is.
export interface PivotSteps {
  readonly by?: By;                        // default 'numbers'
  readonly start?: number | string | Date;
  readonly end?: number | string | Date;
  readonly step?: number;
}
export interface PivotMeasure extends Omit<PivotDataField, 'field' | 'function' | 'showAs'> {
  readonly field: string;
  readonly function?: PivotFunction;
  readonly showAs?: PivotShare['as'] | (Omit<PivotShare, 'field'> & { readonly field?: string });
}

export interface Described {
  readonly fields: readonly PivotCacheField[];
  readonly pivot: Omit<PivotTable, 'range'>;
}

// `old` is the table as it is so far: what is not said stays. `isNumeric` says whether a field has only numbers.
export function describePivot(
  known: readonly PivotCacheField[], wanted: Partial<NewPivot>,
  old: Omit<PivotTable, 'range'>,
  isNumeric: (field: string) => boolean,
  date1904 = false,
): Described {
  const fields = [...known],
    settings: Record<string, PivotField> = { ...old.fields };
  const find = (name: string): number => {
    const place = fields.findIndex((field) => field.name.toLowerCase() === name.toLowerCase());
    if (place < 0)
      throw new RangeError(`There is no field '${name}'. There are: ${fields.map((field) => field.name).join(', ')}`);
    return place;
  };
  // Properties that are said to be undefined go.
  const set = (field: number, more: Partial<PivotField>): void => {
    const { name } = fields[field]!,
      own = Object.fromEntries(Object.entries({ ...settings[name], ...more }).filter(([, value]) => value !== undefined));
    if (Object.keys(own).length) settings[name] = own;
    else delete settings[name];
  };
  for (const [name, formula] of Object.entries(wanted.formulas ?? {})) {
    const place = fields.findIndex((field) => field.name.toLowerCase() === name.toLowerCase());
    if (place < 0) fields.push({ name, formula });
    else if (fields[place]!.formula !== undefined) fields[place] = { ...fields[place]!, formula };
    else throw new RangeError(`There is a field '${name}' already`);
  }

  // ---- rows, columns and pages ----

  const level = (item: PivotItemOf): number[] => {
    if (typeof item === 'string') return [find(item)];
    if ('values' in item) return [VALUES];
    const { field: name, group, ...own } = item,
      field = find(name),
      places = group === undefined ? [field] : grouped(field, group);
    if (Object.keys(own).length) for (const place of places) set(place, own);
    return places;
  };
  const number = (at: number | string | Date | undefined): number | undefined =>
    at === undefined || typeof at === 'number' ? at : dateNumber(at, date1904);
  const grouped = (field: number, group: NonNullable<PivotLevel['group']>): number[] => {
    if (typeof group === 'string' || isList(group)) {
      const steps = typeof group === 'string' ? [group] : group,
        last = steps.at(-1);
      return steps.map((by, i) => (i === steps.length - 1 ? regroup(field, { of: field, by: last! }) : derived(field, by)));
    }
    const { by = 'numbers', step, start, end } = group,
      first = number(start),
      final = number(end);
    return [
      regroup(field, {
        of: field, by,
        ...(first !== undefined && { start: first }),
        ...(final !== undefined && { end: final }),
        ...(step !== undefined && { step }),
      }),
    ];
  };
  // The items of a field are those of its groups, and are found when the table is worked out.
  const regroup = (field: number, group: PivotGroup): number => {
    const { items: _, group: before, ...rest } = fields[field]!;
    if (!before || before.by !== group.by || 'step' in group || 'start' in group || 'end' in group) {
      fields[field] = { ...rest, group };
      set(field, {
        order: undefined, hidden: undefined, collapsed: undefined, captions: undefined, number: undefined,
      } as Partial<PivotField>);
    }
    return field;
  };
  const derived = (field: number, by: By): number => {
    const there = fields.findIndex(({ group }, i) => group?.of === field && i !== field && group.by === by);
    return there >= 0
      ? there
      : fields.push({ name: `${by[0]!.toUpperCase()}${by.slice(1)} (${fields[field]!.name})`, group: { of: field, by } }) - 1;
  };

  const lists = { rowFields: wanted.rows, columnFields: wanted.columns, pageFields: wanted.pages },
    axes: { rowFields?: readonly number[]; columnFields?: readonly number[]; pageFields?: readonly number[] } = {};
  const taken = new Set<number>();
  // A field that is wanted somewhere is no longer where it was.
  for (const [key, list] of Object.entries(lists) as [keyof typeof lists, readonly PivotItemOf[] | undefined][])
    if (list) axes[key] = [...new Set(list.flatMap(level))].filter((field) => !taken.has(field) && taken.add(field));
  for (const key of Object.keys(lists) as (keyof typeof lists)[])
    axes[key] ??= (old[key] ?? []).filter((field) => !taken.has(field));

  // ---- values ----

  const { dataFields: before = [] } = old,
    dataFields =
      wanted.values?.map((measure): PivotDataField => {
        const {
            field: name, function: summary, showAs,
            ...own
          } = typeof measure === 'string' ? ({ field: measure } as PivotMeasure) : measure,
          field = find(name);
        const isOther =
            summary === undefined
              ? fields[field]!.formula === undefined && !isNumeric(name) && 'count'
              : summary !== 'sum' && summary,
          share = typeof showAs === 'string' ? { as: showAs } : showAs;
        return {
          ...own,
          field,
          ...(isOther && { function: isOther }),
          ...(share && {
            showAs: { ...share, ...(share.field !== undefined ? { field: find(share.field) } : {}) } as PivotShare,
          }),
        };
      }) ?? before;
  const names = dataNames({ dataFields } as PivotTable, fields),
    measures = dataFields.map((field, i): PivotDataField => ({ ...field, name: names[i]! }));
  for (const [name, more] of Object.entries(wanted.fields ?? {})) set(find(name), more);

  const isSame = (a: PivotDataField, b: PivotDataField): boolean =>
    a.field === b.field && (a.function ?? 'sum') === (b.function ?? 'sum');
  const kept =
    wanted.values && !wanted.fields
      ? withDataAt(settings, (data) => {
          const was = before[data],
            now = was ? measures.findIndex((one) => isSame(one, was)) : data;
          return now < 0 ? undefined : now;
        })
      : settings;
  const { rowFields: _r, columnFields: _c, pageFields: _p, dataFields: _d, fields: _f, options, style, ...rest } = old,
    given = { ...options, ...wanted.options };
  const isSeveral = measures.length > 1,
    own = (list: readonly number[] = []): readonly number[] => (isSeveral ? list : list.filter((field) => field !== VALUES)),
    nowStyle = wanted.style ?? style;
  const rowFields = own(axes.rowFields),
    pageFields = own(axes.pageFields),
    columnFields = [
      ...own(axes.columnFields),
      ...(isSeveral && ![...rowFields, ...(axes.columnFields ?? [])].includes(VALUES) ? [VALUES] : []),
    ];
  return {
    fields,
    pivot: {
      ...rest,
      ...(wanted.name !== undefined && { name: wanted.name }),
      ...(rowFields.length && { rowFields }),
      ...(columnFields.length && { columnFields }),
      ...(pageFields.length && { pageFields }),
      ...(measures.length && { dataFields: measures }),
      ...(Object.keys(kept).length && { fields: kept }),
      ...(Object.values(given).some((value) => value !== undefined) && {
        options: Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)),
      }),
      ...(nowStyle && { style: nowStyle }),
    },
  };
}
const isList = (group: NonNullable<PivotLevel['group']>): group is readonly By[] => Array.isArray(group);
export interface MadePivot extends Described {
  readonly key: string;                    // of its cache, which others may share: and with it, the groups
  readonly cache: PivotCache;              // as it is so far, new or not
}
// A new table of data that is in `place`; `read` gets the data, or as much of it as there is. `id` is for its cache, if it
// needs one of its own.
export function makePivot(
  workbook: Workbook, wanted: NewPivot, place: SourcePlace,
  read: () => PivotData,
  id?: string,
): MadePivot {
  const {
    pivotCaches: caches = {},
    sheets,
    calculation: { date1904 },
  } = workbook;
  const source = parseRange(wanted.source.replaceAll('$', '')) ? sourceName(sheets[place.sheet]!, place.range) : wanted.source;
  const shared = Object.keys(caches).find((key) => caches[key]!.source?.toLowerCase() === source.toLowerCase()),
    key = shared ?? id ?? newId('p', caches);
  const cache = shared === undefined ? { source, fields: read().columns.map(({ name }) => ({ name })) } : caches[shared]!;
  const name = freeName(sheets.flatMap(({ pivots = [] }) => pivots.map((pivot) => pivot.name)));
  return {
    key, cache,
    ...describePivot(
      cache.fields,
      wanted,
      { name, cache: key, style: USUAL_STYLE, options: { fitsColumns: true } },
      isNumericIn(read),
      date1904,
    ),
  };
}
const USUAL_STYLE: NonNullable<PivotTable['style']> = { name: 'PivotStyleLight16', rowHeaders: true, columnHeaders: true };

// Whether a field can be summed: it has no texts, as far as one can see.
export function isNumericIn(read: () => PivotData): (field: string) => boolean {
  let data: PivotData | undefined;
  return (field) =>
    (data ??= read()).columns
      .find(({ name }) => name.toLowerCase() === field.toLowerCase())
      ?.values.every((value) => typeof value !== 'string' && typeof value !== 'boolean') ?? true;
}

function freeName(taken: readonly string[]): string {
  const names = new Set(taken.map((name) => name.toLowerCase()));
  let i = 1;
  while (names.has(`pivottable${i}`)) i++;
  return `PivotTable${i}`;
}
