// A chart's data as a small table: names of series along the top, categories (or x values) at the left, a row for each.
import { equal } from '../equal.ts';
import type { ChartSource } from './cells.ts';
import type { Chart, ChartData, DataValue, Series } from './model.ts';

export interface ChartColumn {
  readonly role: 'categories' | 'values' | 'sizes';
  readonly series?: number;                         // whose. Absent: the categories of all
  readonly level?: number;                          // of categories in groups: 0 for the names themselves, then outwards. The outermost comes first
  readonly name: DataValue;                         // at the top
  readonly cells: readonly DataValue[];
  readonly format?: string;
}

export interface ChartTable {
  readonly columns: readonly ChartColumn[];
  readonly rows: number;                            // below the names
}

const lengthOf = (data: ChartData | undefined): number => data?.values.length ?? 0;
export const sameNames = (a: ChartData, b: ChartData): boolean => equal(a.values, b.values) && equal(a.levels, b.levels);

// The series that have data of their own: not the line of a Pareto chart.
export const mainsOf = ({ series }: Pick<Chart, 'series'>): (readonly [number, Series])[] => [...series.entries()].filter(([, { owner }]) => owner === undefined);

export const nameOfSeries = ({ name }: Series): DataValue => { const said = name?.values.filter((value) => value !== null) ?? []; return said.length > 1 ? said.join(' ') : said[0] ?? null; };

// The categories if they are the same for all series, 'none' if there are none.
export function sharedCategories(chart: Pick<Chart, 'series'>): ChartData | 'none' | undefined {
  const all = mainsOf(chart).flatMap(([, { categories }]) => categories ?? []);
  return !all.length ? 'none' : all.every((one) => sameNames(one, all[0]!)) ? all[0] : undefined;
}

export function tableOf(chart: Pick<Chart, 'series'>): ChartTable {
  const { rows, columns } = columnsOf(chart);
  return { rows, columns: columns.map((column) => ({ ...column, cells: Array.from({ length: rows }, (_, i) => column.cells[i] ?? null) })) };
}

// For reading a window of a large table or changing a few values. Columns share
// the chart's arrays. Read past the end of a shorter one as a blank cell.
export function columnsOf(chart: Pick<Chart, 'series'>): ChartTable {
  const mains = mainsOf(chart), shared = sharedCategories(chart);
  const rows = mains.reduce((most, [, { categories, values, sizes }]) => Math.max(most, lengthOf(categories), lengthOf(values), lengthOf(sizes)), 0);
  const column = (role: ChartColumn['role'], data: Pick<ChartData, 'values' | 'format'> | undefined, name: DataValue, more: Pick<ChartColumn, 'series' | 'level'> = {}): ChartColumn =>
    ({ role, ...more, name, cells: data?.values ?? [], ...(data?.format !== undefined && { format: data.format }) });
  const names = (data: ChartData | undefined, series?: number): ChartColumn[] => {
    const levels = (data?.levels ?? []).map((values, i) => column('categories', { values }, null, { ...(series !== undefined && { series }), level: i + 1 }));
    return [...levels.reverse(), column('categories', data, null, { ...(series !== undefined && { series }), level: 0 })];
  };
  return {
    rows,
    columns: [
      ...(shared ? names(shared === 'none' ? undefined : shared) : []),
      ...mains.flatMap(([series, one]) => [
        ...(shared ? [] : names(one.categories, series)), column('values', one.values, nameOfSeries(one), { series }), ...(one.sizes ? [column('sizes', one.sizes, null, { series })] : []),
      ]),
    ],
  };
}

// The same as what `createChart` and `setSource` take.
export function sourceOf(chart: Pick<Chart, 'series'>): ChartSource {
  const shared = sharedCategories(chart), all = shared === 'none' ? undefined : shared;
  return {
    ...(all && { categories: all }),
    series: mainsOf(chart).map(([, { name, categories, values, sizes }]) => ({ ...(name && { name }), values: values ?? { values: [] }, ...(!all && categories && { categories }), ...(sizes && { sizes }) })),
  };
}
