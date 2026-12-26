// The filter of a chart, as Excel 2013 and later write it. The lists of a series refer to the cells of the categories that
// are left, and have only those; where all of them are is beside that (c15:fullRef), and how the points looked that are
// hidden is in a list by their cells (c15:categoryFilterExceptions).
import { only, shownCategories, withCategories } from '../filter.ts';
import type { Chart, ChartData, DataLabel, DataPoint, Series } from '../model.ts';
import { areaOf, formulaOf, type Area } from '../areas.ts';

export const FILTER = '{02D57815-91ED-43cb-92C2-25804820EDAC}';

// What only a file has.
export interface FileData extends ChartData {
  readonly full?: string;                           // the formula of all, where `formula` is of those that are left
}
export interface HiddenPoint {
  readonly cell: string;
  readonly look?: DataPoint;
  readonly label?: DataLabel;
}
export interface FileSeries extends Series {
  readonly hiddenPoints?: readonly HiddenPoint[];
}

const MOST_CELLS = 1 << 20; // the rows of a sheet

// The rows, or columns, of a list: one for each category. Undefined for anything but cells beside each other on one sheet.
interface Cells {
  readonly area: Area;                              // the first of its parts
  readonly at: readonly number[];
}

function cellsOf(formula: string | undefined, down: boolean): Cells | undefined {
  const areas = (formula?.trim().replace(/^\((.*)\)$/s, '$1').match(/(?:'(?:[^']|'')*'|[^',])+/g) ?? []).map(areaOf), [area] = areas;
  const isBeside = (one: Area | undefined): one is Area => one !== undefined && one.sheet === area!.sheet
    && (down ? one.column === area!.column && one.columns === area!.columns : one.row === area!.row && one.rows === area!.rows);
  if (!area || !areas.every(isBeside)) return undefined;
  const count = areas.reduce((sum, one) => sum + (down ? one.rows : one.columns), 0);
  if (count > MOST_CELLS) return undefined;
  return { area, at: areas.flatMap((one) => Array.from({ length: down ? one.rows : one.columns }, (_, i) => (down ? one.row : one.column) + i)) };
}

function formulaOfCells(area: Area, at: readonly number[], down: boolean): string {
  const starts = at.flatMap((place, i) => (i && at[i - 1] === place - 1 ? [] : [i]));
  const parts = starts.map((from, i) => {
    const size = (starts[i + 1] ?? at.length) - from;
    return formulaOf({ ...area, ...(down ? { row: at[from]!, rows: size } : { column: at[from]!, columns: size }) });
  });
  return parts.length > 1 ? `(${parts.join(',')})` : parts[0] ?? '';
}

const WAYS = [true, false] as const; // down, across

// ---- reading ----

interface Left {
  readonly shown: readonly number[];                // the places of those that are left among all
  readonly count: number;                           // of all
}

function leftOf({ full, formula, values }: FileData): Left | undefined {
  if (full === undefined) return undefined;
  for (const down of WAYS) {
    const all = cellsOf(full, down), left = cellsOf(formula, down);
    if (!all || !left || all.at.length <= left.at.length || (values.length && values.length !== left.at.length)) continue;
    const places = new Map(all.at.map((cell, i) => [cell, i])), shown = left.at.map((cell) => places.get(cell));
    if (shown.every((place, i): place is number => place !== undefined && (i === 0 || place > shown[i - 1]!))) return { shown, count: all.at.length };
  }
  return undefined;
}

// The chart with all categories, as the model has it. What the hidden ones were is not in the file.
export function readFilter(chart: Chart): Chart {
  const all = (chart.series as readonly FileSeries[]).flatMap(({ values, sizes, categories }) => [values, sizes, categories]);
  const left = all.reduce<Left | undefined>((found, data) => found ?? (data && leftOf(data)), undefined);
  if (!left) return chart;
  // A series may have more values, or sizes, than there are categories: those stand behind all of them.
  const further = Math.max(0, ...all.map((data) => (data?.values.length ?? 0) - left.shown.length)), count = left.count + further;
  const shown = [...left.shown, ...Array.from({ length: further }, (_, i) => left.count + i)], isShown = new Set(shown);
  const spread = <T>(list: readonly T[]): (T | null)[] => { const next = new Array<T | null>(count).fill(null); shown.forEach((place, i) => { next[place] = list[i] ?? null; }); return next; };
  const revealed = withCategories(chart, ({ full, ...data }: FileData) => ({
    ...data, ...(full !== undefined && { formula: full }), values: spread(data.values), ...(data.levels && { levels: data.levels.map(spread) }),
    ...(data.formats && { formats: Object.fromEntries(Object.entries(data.formats).map(([i, format]) => [shown[Number(i)] ?? i, format])) }),
  }), (index) => shown[index]);
  return {
    ...revealed, series: revealed.series.map(withHiddenPoints),
    hiddenCategories: Array.from({ length: count }, (_, i) => i).filter((index) => !isShown.has(index)),
  };
}

function withHiddenPoints({ hiddenPoints, ...series }: FileSeries): Series {
  const placeOf = (cell: string): number | undefined => {
    const area = areaOf(cell), all = areaOf(series.values?.formula);
    if (!area || !all || area.sheet !== all.sheet) return undefined;
    const place = all.rows > 1 ? area.row - all.row : area.column - all.column;
    return place >= 0 && place < series.values!.values.length ? place : undefined;
  };
  const placed = (hiddenPoints ?? []).flatMap((point) => { const place = placeOf(point.cell); return place === undefined ? [] : [{ ...point, place }]; });
  const points = placed.flatMap(({ place, look }) => (look ? [[place, look] as const] : [])), labels = placed.flatMap(({ place, label }) => (label ? [[place, label] as const] : []));
  return {
    ...series, ...(points.length && { points: { ...series.points, ...Object.fromEntries(points) } }),
    ...(labels.length && { labels: { ...series.labels, points: { ...series.labels?.points, ...Object.fromEntries(labels) } } }),
  };
}

// ---- writing ----

export function writeFilter(chart: Chart): Chart {
  const shown = shownCategories(chart);
  if (!shown?.length) return chart;
  const places = new Map(shown.map((index, i) => [index, i])), hidden = new Set(chart.hiddenCategories);
  const file = withCategories(chart, (data): FileData => {
    const formula = partOf(data, shown);
    return { ...only(data, shown), ...(formula !== undefined && { formula, full: data.formula! }) };
  }, (index) => places.get(index));
  return { ...file, series: file.series.map((series, i): FileSeries => {
    const { points, labels, values } = chart.series[i]!;
    const hiddenPoints = [...hidden].flatMap((index): HiddenPoint[] => {
      const look = points?.[index], label = labels?.points?.[index], cell = values && partOf(values, [index]);
      return cell && (look || label) ? [{ cell, ...(look && { look }), ...(label && { label }) }] : [];
    });
    return { ...series, ...(hiddenPoints.length && { hiddenPoints }) };
  }) };
}

function partOf({ formula, values }: ChartData, shown: readonly number[]): string | undefined {
  for (const down of WAYS) {
    const cells = cellsOf(formula, down);
    if (cells?.at.length === values.length) return formulaOfCells(cells.area, shown.flatMap((index) => cells.at[index] ?? []), down);
  }
  return undefined;
}
