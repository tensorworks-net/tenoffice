// Charts with what their cells hold now. A file has the values as they were when it was saved, which is what is left where
// a formula is not a plain range of this workbook.
import type { Chart, ChartData, ChartTitle, DataLabel, DataLabels, DataValue } from '../../core/chart/model.ts';
import { append } from '../../core/lists.ts';
import type { CellRange } from '../grid.ts';
import type { Scalar, Workbook } from '../model.ts';
import { formatValue } from '../number/index.ts';
import { formatAt } from '../format.ts';
import { parseArea, rangeOf, sameName } from '../refs.ts';
import { valuesIn, type Shown } from './area-values.ts';
import type { CellSource } from './environment.ts';

export interface ChartCells {
  readonly workbook: Workbook;
  readonly sheet: number;                  // the one the chart is on
  readonly cells: CellSource;
  readonly geometry?: (sheet: number) => Shown; // to leave out hidden rows and columns
  readonly locale?: string;
}

export type SheetPlace = CellRange & { readonly sheet: number };

// The ranges of 'Sheet1!$A$1:$A$9' or '(Sheet1!$A$1,Sheet1!$A$3)', or of a name for one of these.
export function placesOf(formula: string, { workbook, sheet }: Pick<ChartCells, 'workbook' | 'sheet'>, depth = 0): SheetPlace[] | undefined {
  const parts = formula.replace(/^\((.*)\)$/s, '$1').match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? [], places: SheetPlace[] = [];
  for (const part of parts) {
    const area = parseArea(part.trim());
    if (!area) {
      const name = part.trim().replace(/^(?:'(?:[^']|'')*'|[^'!]*)!/, ''), own = workbook.sheets[sheet]?.id;
      const known = workbook.names.filter((defined) => sameName(defined.name, name));
      const found = known.find((defined) => defined.sheet === own) ?? known.find((defined) => defined.sheet === undefined);
      const inner = found && depth < 4 ? placesOf(found.formula, { workbook, sheet }, depth + 1) : undefined;
      if (!inner) return undefined;
      append(places, inner);
      continue;
    }
    const { sheet: prefix } = area;
    if (prefix?.book !== undefined || prefix?.last !== undefined) return undefined;
    const index = prefix?.sheet === undefined ? sheet : workbook.sheets.findIndex(({ name }) => sameName(name, prefix.sheet!));
    if (index < 0) return undefined;
    places.push({ ...rangeOf(area), sheet: index });
  }
  return places.length ? places : undefined;
}

const valueOf = (value: Scalar | undefined): DataValue =>
  (value === undefined ? null : typeof value === 'object' ? value.error : typeof value === 'boolean' ? (value ? 1 : 0) : value);

const read = new WeakMap<ChartData, ChartData>();  // what was read last, to give the same object while nothing changes

function dataOf(data: ChartData, context: ChartCells, visibleOnly: boolean, categories = false): ChartData {
  const { formula } = data, places = formula === undefined ? undefined : placesOf(formula, context);
  if (!places) return data;
  const { cells, workbook, locale } = context;
  const written = { ...(locale && { locale }), ...(workbook.calculation.date1904 && { date1904: true }) };
  const parts = places.map((place) => ({
    sheet: place.sheet, ...valuesIn(cells, workbook.sheets[place.sheet], place, visibleOnly ? context.geometry?.(place.sheet) : undefined),
  }));
  const [first] = parts;
  const code = first?.rows.length && first.columns.length
    ? formatAt(workbook, workbook.sheets[first.sheet]!, first.rows[0]!, first.columns[0]!).number : undefined;
  let values: DataValue[], levels: DataValue[][] | undefined;
  if (categories && parts.length === 1 && first!.rows.length > 1 && first!.columns.length > 1 && (data.levels || !data.values.length)) {
    // Several columns, or rows, of names: the innermost is the last one. The newer kinds of charts are saved without any.
    const lines = data.byRow || first!.columns.length > first!.rows.length ? first!.values : first!.columns.map((_, i) => first!.values.map((row) => row[i]));
    const all = lines.map((line) => line.map((value) => (value === undefined || value === '' ? null : typeof value === 'number' ? value : String(valueOf(value)))));
    [values, levels] = [all.at(-1)!, all.slice(0, -1).toReversed()];
  } else values = parts.flatMap(({ values }) => values.flat().map(valueOf));
  // Names that are numbers among text are shown as in their cells.
  if (categories && code && values.some((value) => typeof value === 'string')) {
    values = values.map((value) => (typeof value === 'number' ? formatValue(value, code, written).text : value));
  }
  const before = read.get(data) ?? data;
  const isWorded = values.some((value) => typeof value === 'string' && !value.startsWith('#')); // it has no format, for words are no numbers
  const isSame = same(before.values, values) && same(before.levels?.flat() ?? [], levels?.flat() ?? []) && (isWorded || (before.format ?? 'General') === (code ?? 'General'));
  if (isSame) return before;
  const { formats: _, levels: __, format: ___, ...rest } = data, now = { ...rest, values, ...(levels && { levels }), ...(!isWorded && { format: code ?? 'General' }) };
  read.set(data, now);
  return now;
}

const same = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

// ---- all that a chart takes from cells ----

const lives = new WeakMap<Chart, { readonly parts: readonly ChartData[]; readonly chart: Chart }>();

// Gives the same chart as before while nothing in its cells changes, so that it need not be painted again.
export function withCells(chart: Chart, context: ChartCells): Chart {
  // The filter of a chart counts all of its cells, also those in hidden rows.
  const visibleOnly = chart.visibleOnly !== false && !chart.hiddenCategories?.length, parts: ChartData[] = [];
  const live = (data: ChartData, categories = false): ChartData => {
    const now = dataOf(data, context, visibleOnly, categories);
    parts.push(now);
    return now;
  };
  const sourced = <T extends ChartTitle | DataLabel>(value: T): T => (value.source ? { ...value, source: live(value.source) } : value);
  const labelled = ({ range, points, ...labels }: DataLabels): DataLabels => ({
    ...labels, ...(range && { range: live(range) }),
    ...(points && { points: Object.fromEntries(Object.entries(points).map(([key, label]) => [key, sourced(label)])) }),
  });
  const now: Chart = {
    ...chart, ...(chart.title && { title: sourced(chart.title) }),
    axes: chart.axes.map((axis) => (axis.title ? { ...axis, title: sourced(axis.title) } : axis)),
    series: chart.series.map(({ name, values, categories, sizes, labels, errorBars, ...series }) => ({
      ...series, ...(name && { name: live(name) }), ...(values && { values: live(values) }), ...(categories && { categories: live(categories, true) }),
      ...(sizes && { sizes: live(sizes) }), ...(labels && { labels: labelled(labels) }),
      ...(errorBars && { errorBars: errorBars.map(({ plus, minus, ...bars }) => ({
        ...bars, ...(plus && { plus: live(plus) }), ...(minus && { minus: live(minus) }),
      })) }),
    })),
  };
  const known = lives.get(chart);
  if (known && same(known.parts, parts)) return known.chart;
  lives.set(chart, { parts, chart: now });
  return now;
}
