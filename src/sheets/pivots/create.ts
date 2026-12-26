// What someone wants a pivot table to show, by the names of its fields, as the table and the fields of its data.
//
//   { source: 'Orders', rows: ['Region', { field: 'Date', group: ['years', 'months'] }], values: ['Price', { field: 'Price', function: 'average' }] }
import { newId } from '../../core/document/patch.ts';
import { entryOf } from '../../core/entries.ts';
import type { PivotCache, PivotDataField, PivotField, PivotFunction, PivotGroup, PivotOptions, PivotShare, PivotTable, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { describePivot, type Described } from './describe.ts';
import { type PivotData, sourceName, type SourcePlace } from './source.ts';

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

export type PivotStep = Exclude<PivotGroup['by'], 'items'>;
export interface PivotLevel extends PivotField {
  readonly field: string;
  readonly group?: PivotSteps | PivotStep | readonly PivotStep[]; // of dates by several, from the outermost on. Each but the last becomes a field: 'Years (Date)'
}
// By `step` numbers or days, from `start` to `end`: default from the first to the last there is.
export interface PivotSteps {
  readonly by?: PivotStep;                        // default 'numbers'
  readonly start?: number | string | Date;
  readonly end?: number | string | Date;
  readonly step?: number;
}
export interface PivotMeasure extends Omit<PivotDataField, 'field' | 'function' | 'showAs'> {
  readonly field: string;
  readonly function?: PivotFunction;
  readonly showAs?: PivotShare['as'] | (Omit<PivotShare, 'field'> & { readonly field?: string });
}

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
  const shared = Object.keys(caches).find((key) => entryOf(caches, key)!.source?.toLowerCase() === source.toLowerCase()),
    key = shared ?? id ?? newId('p', caches);
  const cache = withColumns(shared === undefined ? { source, fields: [] } : entryOf(caches, shared)!, read());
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

// The source may have columns that are newer than what others share. Their order is set right when all of them are refreshed.
function withColumns(cache: PivotCache, { columns }: PivotData): PivotCache {
  const known = new Set(cache.fields.map(({ name }) => name.toLowerCase()));
  const added = columns.flatMap(({ name }) => (known.has(name.toLowerCase()) ? [] : [{ name }]));
  return added.length ? { ...cache, fields: [...cache.fields, ...added] } : cache;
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
