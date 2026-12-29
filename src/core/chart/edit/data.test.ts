import { expect, test } from 'vitest';
import { sourceFromCells } from '../cells.ts';
import { createChart } from '../create.ts';
import type { Chart } from '../model.ts';
import { columnsOf, tableOf } from '../table.ts';
import { hideCategories, insertCategories, moveCategories, newChart, removeCategories, setCells, switchRowsAndColumns } from './data.ts';
import { setKind } from './kind.ts';
import { addSeries, hideSeries, moveSeries, removeSeries, setSource } from './series.ts';
import { edited } from './testing.ts';

const source = {
  categories: { values: ['a', 'b', 'c'] },
  series: [{ name: { values: ['one'] }, values: { values: [1, 2, 3] } }, { name: { values: ['two'] }, values: { values: [4, 5, 6] } }],
};
const chart = (): Chart => newChart('column', source);
const cells = (of: Chart): unknown[] => tableOf(of).columns.map(({ name, cells }) => [name, ...cells]);

test('a window into the data can use the series arrays without padding the shorter ones', () => {
  const made = newChart('column', { ...source, series: [...source.series, { values: { values: [7] } }] });
  const { rows, columns } = columnsOf(made);
  expect(rows).toBe(3);
  expect(columns.at(-1)!.cells).toBe(made.series.at(-1)!.values!.values);
  expect(columns.at(-1)!.cells).toEqual([7]);
  expect(tableOf(made).columns.at(-1)!.cells).toEqual([7, null, null]);
});

test('a new chart without data has a sample to be typed over', () => {
  expect(cells(newChart('column'))[0]).toEqual([null, 'Category 1', 'Category 2', 'Category 3', 'Category 4']);
  expect(newChart('bubble').series[0]!.sizes!.values.length).toBe(3);
});

test('typing beyond the table adds categories and series', () => {
  const next = edited(chart(), (document, selection) => setCells(document, selection, 4, 0, [['d', 7, 8, 9]]));
  expect(cells(next)).toEqual([[null, 'a', 'b', 'c', 'd'], ['one', 1, 2, 3, 7], ['two', 4, 5, 6, 8], [null, null, null, null, 9]]);
  expect(next.series[2]!.plot).toBe(next.series[0]!.plot);
});

test('of most kinds since 2016 one series is shown, as Office has them', () => {
  const behind = ({ series }: Chart): unknown[] => series.map(({ hidden = false, owner }) => owner ?? hidden), of = (kind: Parameters<typeof newChart>[0]): Chart => newChart(kind, source);
  expect([behind(of('treemap')), behind(of('boxWhisker')), behind(of('pareto'))]).toEqual([[false, true], [false, false], [false, true, 0, 1]]);
  const tree = edited(chart(), (document, selection) => setKind(document, selection, 'treemap')), more = edited(tree, (document, selection) => addSeries(document, selection, { values: { values: [7, 8, 9] } }));
  expect([behind(tree), behind(more)]).toEqual([[false, true], [false, true, true]]);
  expect(behind(edited(more, (document, selection) => removeSeries(document, selection, [0])))).toEqual([false, true]);
  expect(behind(edited(more, (document, selection) => hideSeries(document, selection, false), { element: 'series', series: 2 }))).toEqual([true, true, false]);
  expect(behind(edited(more, (document, selection) => setKind(document, selection, 'funnel')))).toEqual([false, true, true]);
  expect(behind(edited(more, (document, selection) => setKind(document, selection, 'line')))).toEqual([false, false, false]);
});

test('names are above the values', () => {
  const next = edited(chart(), (document, selection) => setCells(document, selection, 0, 1, [['uno', 'dos'], [10, 20]]));
  expect(cells(next)).toEqual([[null, 'a', 'b', 'c'], ['uno', 10, 2, 3], ['dos', 20, 5, 6]]);
});

test('names of groups go to the series that have groups, also where another series had no categories at all', () => {
  const { series: [one, two], ...rest } = newChart('column', { ...source, categories: { values: ['a', 'b', 'c'], levels: [['A', null, 'C']] } }), { categories: _, ...plain } = two!;
  const next = edited({ ...rest, series: [one!, plain] }, (document, selection) => setCells(document, selection, 1, 0, [['Z', 'z'], ['Y', 'y']]));
  expect(next.series.map(({ categories }) => [categories!.values, categories!.levels])).toEqual([[['z', 'y', 'c'], [['Z', 'Y', 'C']]], [['z', 'y'], undefined]]);
});

test('looks of points and entries of the legend follow the categories', () => {
  const { series: [first], ...rest } = newChart('pie', { categories: source.categories, series: source.series.slice(0, 1) });
  const pie: Chart = { ...rest, legend: { entries: { 1: { hidden: true } } }, series: [{ ...first!, points: { 1: { explosion: 10 } } }] };
  const inserted = edited(pie, (document, selection) => insertCategories(document, selection, 1, 2));
  expect([cells(inserted)[0], inserted.series[0]!.points, inserted.legend!.entries]).toEqual([[null, 'a', null, null, 'b', 'c'], { 3: { explosion: 10 } }, { 3: { hidden: true } }]);
  const moved = edited(pie, (document, selection) => moveCategories(document, selection, 1, 1, 0));
  expect([cells(moved)[1], moved.series[0]!.points, moved.legend!.entries]).toEqual([['one', 2, 1, 3], { 0: { explosion: 10 } }, { 0: { hidden: true } }]);
  const removed = edited(pie, (document, selection) => removeCategories(document, selection, 1));
  expect([cells(removed)[1], removed.series[0]!.points, removed.legend!.entries]).toEqual([['one', 1, 3], undefined, undefined]);
});

test('rows become series', () => {
  const next = edited(chart(), switchRowsAndColumns);
  expect(cells(next)).toEqual([[null, 'one', 'two'], ['a', 1, 4], ['b', 2, 5], ['c', 3, 6]]);
  expect(cells(edited(next, switchRowsAndColumns))).toEqual(cells(chart()));
});

test('a new series looks like the others, in the next color', () => {
  const next = edited(chart(), (document, selection) => addSeries(document, selection, { name: { values: ['three'] }, values: { values: [7, 8, 9] } }));
  expect(next.series[2]!.fill).toEqual({ type: 'solid', color: { theme: 'accent3' } });
  expect(next.series[2]!.categories).toEqual(source.categories);
});

test('entries of the legend belong to their series, in whatever order these are', () => {
  const mixed: Chart = { ...newChart('columnLine', { ...source, series: [...source.series, ...source.series] }), legend: { entries: { 3: { hidden: true } } } }; // the last line
  const moved = edited(mixed, (document, selection) => moveSeries(document, selection, 3, 1, 0));
  expect(moved.legend!.entries).toEqual({ 2: { hidden: true } });
  const removed = edited(mixed, (document, selection) => removeSeries(document, selection, [0]));
  expect(removed.legend!.entries).toEqual({ 2: { hidden: true } });
});

test('other cells for a chart that is fed from cells stay references', () => {
  const fed = (formula: string, ...values: number[]) => ({ name: { formula: `Sheet1!${formula}$1`, values: [formula] }, values: { formula: `Sheet1!${formula}$2:${formula}$3`, values } });
  const { workbook: _, ...own } = newChart('line', { series: [fed('$B', 1, 2)] });
  const next = edited(own, (document, selection) => setSource(document, selection, { series: [fed('$C', 3, 4), fed('$D', 5, 6)] }));
  expect(next.series.map(({ values }) => values!.formula)).toEqual(['Sheet1!$C$2:$C$3', 'Sheet1!$D$2:$D$3']);
  expect(next.workbook).toBe(undefined);
});

test('the data stay whatever the kind is', () => {
  const before = cells(chart());
  let now = chart();
  for (const kind of ['bar3D', 'pie', 'scatterSmooth', 'waterfall', 'stockHighLowClose', 'treemap', 'pareto', 'columnLineSecondary', 'column'] as const) {
    now = edited(now, (document, selection) => setKind(document, selection, kind));
    expect(cells(now), kind).toEqual(before);
  }
  expect(now.series.map(({ fill }) => fill)).toEqual(chart().series.map(({ fill }) => fill));
});

test('hidden categories go along with their rows, and one is always left', () => {
  const hide = (of: Chart, which: readonly number[], hidden = true): Chart => edited(of, (document, selection) => hideCategories(document, selection, which, hidden));
  const some = hide(newChart('column'), [2, 0]);
  expect(some.hiddenCategories).toEqual([0, 2]);
  expect(edited(some, (document, selection) => insertCategories(document, selection, 1, 2)).hiddenCategories).toEqual([0, 4]);
  expect(edited(some, (document, selection) => moveCategories(document, selection, 0, 1, 4)).hiddenCategories).toEqual([1, 3]);
  expect(edited(some, (document, selection) => removeCategories(document, selection, 0)).hiddenCategories).toEqual([1]);
  expect(hide(some, [1, 3]).hiddenCategories).toEqual([0, 2]);
  expect(hide(some, [0, 2], false).hiddenCategories).toBeUndefined();
  expect(hide(newChart('waterfall'), [1]).hiddenCategories).toBeUndefined();
});

test('rows and columns of a chart of cells are switched as references', () => {
  const formula = (top: number, left: number, bottom: number, right: number): string => { const at = (row: number, column: number): string => `$${'BCDEF'[column]!}$${row + 3}`; return `'My cells'!${at(top, left)}${top === bottom && left === right ? '' : `:${at(bottom, right)}`}`; };
  const cells = [['', 'North', 'South'], ['Q1', 1, 2], ['Q2', 3, 4], ['Q3', 5, 6]].map((row) => row.map((value) => ({ value })));
  const of = (byRow: boolean): Chart => createChart('column', sourceFromCells(cells, { byRow, formula }));
  const data = ({ series }: Chart): unknown => series.map(({ name, categories, values }) => ({ name, categories, values }));
  for (const byRow of [false, true]) {
    const turned = edited(of(byRow), switchRowsAndColumns);
    expect(data(turned)).toEqual(data(of(!byRow)));
    expect(data(edited(turned, switchRowsAndColumns))).toEqual(data(of(byRow)));
  }
  // Series from here and there are left alone.
  const apart: Chart = { ...of(false), series: of(false).series.map((one, i) => (i ? { ...one, values: { ...one.values!, formula: "'My cells'!$F$4:$F$6" } } : one)) };
  expect(edited(apart, switchRowsAndColumns)).toEqual(apart);
});

test('a chart of cells has its data for itself once something is typed that these have no place for', () => {
  const cellsOfSheet = [['', 'one'], ['a', 1], ['b', 2]].map((row) => row.map((value) => ({ value })));
  const fed = createChart('column', sourceFromCells(cellsOfSheet, { byRow: false, formula: (top, left, bottom) => `Data!$${'AB'[left]!}$${top + 1}:$${'AB'[left]!}$${bottom + 1}` }));
  const formulas = ({ series }: Chart): boolean[] => series.map(({ values }) => values!.formula !== undefined);
  const typed = edited(fed, (document, selection) => setCells(document, selection, 1, 1, [[9]])), more = edited(fed, (document, selection) => setCells(document, selection, 3, 0, [['c', 3]]));
  expect([formulas(typed), typed.workbook]).toEqual([[true], undefined]);
  expect([formulas(more), more.workbook]).toEqual([[false], { edited: true }]);
  expect(formulas(edited(fed, (document, selection) => insertCategories(document, selection, 1)))).toEqual([false]);
});
