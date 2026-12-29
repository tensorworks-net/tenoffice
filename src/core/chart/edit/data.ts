// A chart's own data as a small table, as "Edit data" shows it: names of series along the top, categories (or x values)
// at the left, a row for each. For charts of cells the cells are to be edited instead, and `setSource` says which.
import type { Edit, Path } from '../../document/op.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import type { ChartSource } from '../cells.ts';
import { createChart, type ChartKind, type CreateOptions } from '../create.ts';
import type { Chart, ChartData, DataValue, Series } from '../model.ts';
import { isFromCells, onChart, renumbered, setHidden, touched, type ChartSelection } from './context.ts';
import { countOf as categoriesOf } from '../filter.ts';
import { isNewer } from '../paint/newer.ts';
import { simpleText } from '../paint/number.ts';
import { columnsOf, mainsOf, sharedCategories, tableOf } from '../table.ts';
import { followBranches, isTree, plotOf } from './points.ts';
import { fill, followLegend, insertSeries } from './series.ts';
import { areaOf, formulaOf, type Area } from '../areas.ts';

// ---- new charts ----

const SAMPLE: ChartSource = {
  categories: { values: [1, 2, 3, 4].map((n) => `Category ${n}`) },
  series: [[4.3, 2.5, 3.5, 4.5], [2.4, 4.4, 1.8, 2.8], [2, 2, 3, 5]].map((values, i) => ({ name: { values: [`Series ${i + 1}`] }, values: { values } })),
};
const PAIRS: ChartSource = { categories: { values: [0.7, 1.8, 2.6] }, series: [{ name: { values: ['Y-Values'] }, values: { values: [2.7, 3.2, 0.8] } }] };
const DAYS = [45658, 45659, 45660, 45661, 45662], DATE = 'm/d/yyyy';
const prices = (...columns: readonly (readonly [string, readonly number[]])[]): ChartSource =>
  ({ categories: { values: DAYS, format: DATE }, series: columns.map(([name, values]) => ({ name: { values: [name] }, values: { values } })) });
const HIGH = ['High', [55, 57, 57, 58, 58]] as const, LOW = ['Low', [11, 12, 13, 11, 25]] as const, CLOSE = ['Close', [32, 35, 34, 35, 43]] as const, OPEN = ['Open', [44, 25, 38, 50, 34]] as const, VOLUME = ['Volume', [70, 120, 150, 135, 148]] as const;
const single = (name: string, categories: readonly DataValue[] | undefined, values: readonly DataValue[], levels?: readonly (readonly DataValue[])[]): ChartSource =>
  ({ ...(categories && { categories: { values: categories, ...(levels && { levels }) } }), series: [{ name: { values: [name] }, values: { values } }] });
const TREE = single('Size', ['Leaf 1', 'Leaf 2', 'Leaf 3', 'Leaf 4', 'Leaf 5', 'Leaf 6'], [22, 12, 18, 87, 88, 17], [['Branch 1', null, null, 'Branch 2', null, 'Branch 3']]);
const QUARTERS = single('Sales', ['1st Quarter', '2nd Quarter', '3rd Quarter', '4th Quarter'], [8.2, 3.2, 1.4, 1.2]);

const SAMPLES: Readonly<Partial<Record<ChartKind, ChartSource>>> = {
  pie: QUARTERS, pie3D: QUARTERS, doughnut: QUARTERS, pieOfPie: QUARTERS, barOfPie: QUARTERS,
  scatter: PAIRS, scatterSmoothMarkers: PAIRS, scatterSmooth: PAIRS, scatterLinesMarkers: PAIRS, scatterLines: PAIRS,
  ...Object.fromEntries((['bubble', 'bubble3D'] as const).map((kind) => [kind, { ...PAIRS, series: PAIRS.series.map((one) => ({ ...one, sizes: { values: [10, 4, 8] } })) }])),
  stockHighLowClose: prices(HIGH, LOW, CLOSE), stockOpenHighLowClose: prices(OPEN, HIGH, LOW, CLOSE), stockVolumeHighLowClose: prices(VOLUME, HIGH, LOW, CLOSE), stockVolumeOpenHighLowClose: prices(VOLUME, OPEN, HIGH, LOW, CLOSE),
  treemap: TREE, sunburst: TREE,
  histogram: single('Values', undefined, [1, 3, 3, 4, 6, 7, 7, 8, 8, 9, 10, 11, 11, 12, 14, 15, 18, 21]),
  pareto: single('Complaints', ['Price', 'Noise', 'Food', 'Service', 'Parking'], [105, 65, 45, 30, 12]),
  boxWhisker: { categories: { values: ['A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'B'] }, series: [{ name: { values: ['Series 1'] }, values: { values: [-7, 5, 10, 14, 22, 3, 8, 13, 18, 30] } }] },
  waterfall: single('Series 1', ['Start', 'Gain', 'Loss', 'Gain', 'Loss', 'End'], [100, 20, -50, 40, -10, 100]),
  funnel: single('Series 1', ['Stage 1', 'Stage 2', 'Stage 3', 'Stage 4', 'Stage 5'], [500, 425, 200, 150, 100]),
  map: single('Series 1', ['Australia', 'Brazil', 'Canada', 'China', 'India', 'United States'], [25, 215, 39, 1412, 1408, 333]),
};

// A chart with a table of its own, for slides and texts. Without data it has something to show, to be typed over.
export function newChart(kind: ChartKind, source?: ChartSource, options: CreateOptions = {}): Chart {
  const made: Chart = { ...createChart(kind, source ?? SAMPLES[kind] ?? SAMPLE, options), workbook: { edited: true } };
  return source || kind !== 'waterfall' ? made : { ...made, series: made.series.map((one) => ({ ...one, subtotals: [5] })) }; // it ends with what there is then
}

// ---- cells ----

function setCell(draft: Draft<unknown>, list: Path, row: number, value: DataValue): void {
  const old = draft.get<readonly DataValue[]>(list);
  if (!old) { if (value !== null) draft.set(list, [...Array.from({ length: row }, () => null), value]); return; }
  if (row < old.length) return draft.set([...list, row], value);
  if (value !== null) draft.insert(list, old.length, [...Array.from({ length: row - old.length }, () => null), value]);
}

// What is typed into a chart of cells, and has no place among these: from then on the chart has its data for itself.
const isBeyond = ({ series }: Chart): boolean => series.some(({ categories, values, sizes }) => [categories, values, sizes].some((data) => {
  const area = areaOf(data?.formula);
  return area !== undefined && data!.values.length > Math.max(area.rows, area.columns);
}));
function letGo(draft: Draft<unknown>, at: Path): void {
  const chart = draft.get<Chart>(at)!;
  if (isFromCells(chart)) for (const [i, series] of chart.series.entries()) for (const key of ['name', 'categories', 'values', 'sizes'] as const) if (series[key]?.formula !== undefined) draft.set([...at, 'series', i, key, 'formula'], undefined);
}

// Values as if typed or pasted into the table, from a row and column on; row 0 has the names of the series. What goes
// beyond the table adds categories and series to it.
export const setCells = (document: unknown, selection: ChartSelection, row: number, column: number, values: readonly (readonly DataValue[])[]): Edit<ChartSelection> =>
  onChart(document, selection, (draft, at, chart) => {
    const width = values.reduce((most, line) => Math.max(most, line.length), 0), step = mainsOf(chart).at(-1)?.[1].sizes ? 2 : 1, beyond = column + width - columnsOf(chart).columns.length;
    if (beyond > 0) insertSeries(draft, at, mainsOf(chart).length, Array.from({ length: Math.ceil(beyond / step) }, () => ({ values: { values: [] }, ...(step === 2 && { sizes: { values: [] } }) })));
    const { columns } = columnsOf(draft.get<Chart>(at)!), mains = mainsOf(draft.get<Chart>(at)!);
    for (const [i, line] of values.entries()) {
      for (const [j, value] of line.entries()) {
        const found = columns[column + j], r = row + i - 1;
        if (!found || (found.cells[r] ?? null) === value && r >= 0) continue;
        const { role, series, level = 0 } = found;
        if (role !== 'categories') {
          if (r >= 0) setCell(draft, [...at, 'series', series!, role, 'values'], r, value);
          else if (role === 'values' && found.name !== value) draft.set([...at, 'series', series!, 'name'], value === null ? undefined : { ...draft.get<Chart>(at)!.series[series!]!.name, values: [value] });
        } else if (r >= 0) {
          for (const [index] of series === undefined ? mains : [[series]]) {
            const data = [...at, 'series', index!, 'categories'];
            if (level && !draft.get([...data, 'levels', level - 1])) continue; // one whose categories are in no groups
            setCell(draft, level ? [...data, 'levels', level - 1] : [...data, 'values'], r, value);
          }
        }
      }
    }
    if (!draft.ops.length) return;
    for (const [index, series] of mainsOf(chart)) if (isTree(plotOf(chart, series))) followBranches(draft, [...at, 'series', index], series);
    if (isBeyond(draft.get<Chart>(at)!)) letGo(draft, at);
    touched(draft, at);
  });

// ---- rows ----

type Rows = { readonly at: number; readonly remove: number; readonly insert: number } | { readonly move: number; readonly count: number; readonly to: number };

// Everything that goes by the number of a point: values, names, the looks of single points, which of them are totals.
function changeRows(draft: Draft<unknown>, at: Path, rows: Rows): void {
  const moved = 'move' in rows, chart = draft.get<Chart>(at)!;
  const list = (path: Path): void => {
    const all = draft.get<readonly unknown[]>(path), length = all?.length ?? 0;
    if (!all) return;
    if (!moved) {
      if (rows.remove) draft.remove(path, Math.min(rows.at, length), Math.max(0, Math.min(rows.remove, length - rows.at)));
      else if (rows.at <= length) draft.insert(path, rows.at, Array.from({ length: rows.insert }, () => null));
    } else {
      if (Math.max(rows.move, rows.to) + rows.count > length) draft.insert(path, length, Array.from({ length: Math.max(rows.move, rows.to) + rows.count - length }, () => null));
      draft.move(path, rows.move, rows.count, rows.to);
    }
  };
  const to = (index: number): number | undefined => {
    if (!moved) return index < rows.at ? index : index < rows.at + rows.remove ? undefined : index - rows.remove + rows.insert;
    const other = index < rows.move ? index : index - rows.count;
    return index >= rows.move && index < rows.move + rows.count ? index - rows.move + rows.to : other < rows.to ? other : other + rows.count;
  };
  const data = (path: Path): void => {
    const own = draft.get<ChartData>(path);
    if (!own) return;
    list([...path, 'values']);
    for (const level of (own.levels ?? []).keys()) list([...path, 'levels', level]);
    if (own.formats) draft.set([...path, 'formats'], renumbered(own.formats, to));
  };
  const numbers = (path: Path): void => { const own = draft.get<readonly number[]>(path); if (own) draft.set(path, own.flatMap((index) => to(index) ?? [])); };
  for (const [i, series] of mainsOf(chart)) {
    const own = [...at, 'series', i];
    for (const key of ['categories', 'values', 'sizes']) data([...own, key]);
    data([...own, 'labels', 'range']);
    for (const bar of (series.errorBars ?? []).keys()) for (const key of ['plus', 'minus']) if ((series.errorBars![bar]![key as 'plus']?.values.length ?? 0) > 1) data([...own, 'errorBars', bar, key]);
    numbers([...own, 'subtotals']);
    if (isTree(plotOf(chart, series))) { followBranches(draft, own, series, to); continue; }
    if (series.points) draft.set([...own, 'points'], renumbered(series.points, to));
    if (series.labels?.points) draft.set([...own, 'labels', 'points'], renumbered(series.labels.points, to));
  }
  if (chart.hiddenCategories) setHidden(draft, at, chart.hiddenCategories.flatMap((index) => to(index) ?? []));
  for (const [i, { splitPoints }] of chart.plots.entries()) if (splitPoints) numbers([...at, 'plots', i, 'splitPoints']);
  followLegend(draft, at, chart, (name) => { const [plot, point] = name.split(':'), now = point === undefined ? undefined : to(Number(point)); return point === undefined ? name : now === undefined ? undefined : `${plot}:${now}`; });
}

const onRows = (document: unknown, selection: ChartSelection, rows: (count: number) => Rows | undefined): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  const wanted = rows(columnsOf(chart).rows);
  if (wanted) changeRows(draft, at, wanted);
  if (!draft.ops.length) return;
  letGo(draft, at);
  touched(draft, at);
});

export const insertCategories = (document: unknown, selection: ChartSelection, at: number, count = 1): Edit<ChartSelection> => onRows(document, selection, (all) => (at < 0 || at > all ? undefined : { at, remove: 0, insert: count }));
export const removeCategories = (document: unknown, selection: ChartSelection, at: number, count = 1): Edit<ChartSelection> => onRows(document, selection, (all) => (at < 0 || at >= all || count < 1 ? undefined : { at, remove: count, insert: 0 }));

// Before the one that is at `to` now.
export const moveCategories = (document: unknown, selection: ChartSelection, from: number, count: number, to: number): Edit<ChartSelection> => onRows(document, selection, (all) => {
  const many = Math.min(count, all - from), before = Math.max(0, Math.min(to, all));
  return from < 0 || many <= 0 || (before >= from && before <= from + many) ? undefined : { move: from, count: many, to: before > from ? before - many : before };
});

// Hidden categories stay in the table, and are not drawn: the filter of a chart. The newer kinds have none, and one is always left.
export const hideCategories = (document: unknown, selection: ChartSelection, which: readonly number[], hidden: boolean): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  if (chart.plots.some(isNewer)) return;
  const all = new Set(chart.hiddenCategories), count = categoriesOf(chart);
  for (const index of which) if (hidden && index >= 0 && index < count) all.add(index); else all.delete(index);
  if (all.size < count || !hidden) setHidden(draft, at, [...all]);
  followLegend(draft, at, chart);
});

// Makes series of the categories, and categories of the series. Not where there are sizes, or categories for each series.
// Of a chart of cells, these have to be one block; the application then brings the values in step, as after any edit of its cells.
export const switchRowsAndColumns = (document: unknown, selection: ChartSelection): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  const { hiddenCategories } = chart;
  if (isFromCells(chart)) {
    const source = turnedCells(chart);
    if (source) fill(draft, at, source);
    if (source && hiddenCategories) draft.set([...at, 'hiddenCategories'], undefined);
    return followLegend(draft, at, chart);
  }
  const { columns, rows } = tableOf(chart), names = columns.filter(({ role }) => role === 'categories'), series = columns.filter(({ role }) => role === 'values');
  if (!rows || !sharedCategories(chart) || columns.length !== names.length + series.length) return;
  const groups = names.map(({ cells }) => { let last: DataValue = null; return cells.map((cell) => (last = cell ?? last)); }), format = series[0]?.format; // a group's name is at its first member only
  // Names are texts: a date is written out as one.
  const nameOf = (row: number): DataValue => {
    const said = groups.flatMap((cells, i) => { const cell = cells[row] ?? null, format = names[i]!.format; return cell === null ? [] : typeof cell === 'number' ? simpleText(cell, format ?? 'General', chart.date1904) : cell; });
    return said.length ? said.join(' ') : null;
  };
  fill(draft, at, {
    ...(series.some(({ name }) => name !== null) && { categories: { values: series.map(({ name }) => name) } }),
    series: Array.from({ length: rows }, (_, row) => { const name = nameOf(row); return { ...(name !== null && { name: { values: [name] } }), values: { values: series.map(({ cells }) => cells[row]!), ...(format !== undefined && { format }) } }; }),
  });
  if (hiddenCategories) draft.set([...at, 'hiddenCategories'], undefined);
  touched(draft, at);
});

// The same cells, read the other way round: every row of values becomes a series, named by its category. Undefined unless
// the values of all series stand side by side, with their names and the categories beside them.
function turnedCells(chart: Chart): ChartSource | undefined {
  const mains = mainsOf(chart).map(([, one]) => one), shared = sharedCategories(chart), categories = shared === 'none' ? undefined : shared, [{ values: format }] = mains as [Series];
  const swapped = ({ sheet, row, column, rows, columns }: Area): Area => ({ sheet, row: column, column: row, rows: columns, columns: rows });
  for (const isTurned of [false, true]) {
    const area = (data: ChartData | undefined): Area | undefined => { const found = areaOf(data?.formula); return found && isTurned ? swapped(found) : found; };
    const formula = (own: Area): string => formulaOf(isTurned ? swapped(own) : own);
    const values = mains.map((one) => area(one.values)), names = mains.map((one) => area(one.name)), beside = area(categories), [first] = values, [top] = names;
    const inLine = (all: readonly (Area | undefined)[], like: Area): boolean => all.every((own, i) => own && own.sheet === first!.sheet && own.columns === 1 && own.column === first!.column + i && own.row === like.row && own.rows === like.rows);
    if (!first || !inLine(values, first) || (top && !inLine(names, top)) || (!top && names.some(Boolean)) || (categories && (beside?.row !== first.row || beside.rows !== first.rows)) || shared === undefined || mains.some(({ sizes }) => sizes)) continue;
    const across = mains.length, heads = mains.map((one) => one.name?.values ?? []), levels = [...(categories?.levels ?? []).toReversed(), categories?.values ?? []];
    const headed = (place: number): DataValue[] => heads.map((own) => own[place] ?? null);
    return {
      ...(top && { categories: { formula: formula({ ...top, columns: across }), values: headed(top.rows - 1), ...(top.rows > 1 && { levels: Array.from({ length: top.rows - 1 }, (_, i) => headed(top.rows - 2 - i)) }) } }),
      series: Array.from({ length: first.rows }, (_, row) => ({
        ...(beside && { name: { formula: formula({ ...beside, row: beside.row + row, rows: 1 }), values: levels.map((own) => own[row] ?? null) } }),
        values: { formula: formula({ ...first, row: first.row + row, rows: 1, columns: across }), values: mains.map((one) => one.values?.values[row] ?? null), ...(format?.format !== undefined && { format: format.format }) },
      })),
    };
  }
  return undefined;
}
