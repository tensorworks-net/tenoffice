import { expect, test } from 'vitest';
import type { Chart } from '../model.ts';
import { tableOf } from '../table.ts';
import { insertCategories, moveCategories, newChart, removeCategories, setCells, switchRowsAndColumns } from './data.ts';
import { setKind } from './kind.ts';
import { addSeries, moveSeries, removeSeries, setSource } from './series.ts';
import { edited } from './testing.ts';

const source = {
  categories: { values: ['a', 'b', 'c'] },
  series: [{ name: { values: ['one'] }, values: { values: [1, 2, 3] } }, { name: { values: ['two'] }, values: { values: [4, 5, 6] } }],
};
const chart = (): Chart => newChart('column', source);
const cells = (of: Chart): unknown[] => tableOf(of).columns.map(({ name, cells }) => [name, ...cells]);

test('a new chart without data has a sample to be typed over', () => {
  expect(cells(newChart('column'))[0]).toEqual([null, 'Category 1', 'Category 2', 'Category 3', 'Category 4']);
  expect(newChart('bubble').series[0]!.sizes!.values.length).toBe(3);
});

test('typing beyond the table adds categories and series', () => {
  const next = edited(chart(), (document, selection) => setCells(document, selection, 4, 0, [['d', 7, 8, 9]]));
  expect(cells(next)).toEqual([[null, 'a', 'b', 'c', 'd'], ['one', 1, 2, 3, 7], ['two', 4, 5, 6, 8], [null, null, null, null, 9]]);
  expect(next.series[2]!.plot).toBe(next.series[0]!.plot);
});

test('names are above the values', () => {
  const next = edited(chart(), (document, selection) => setCells(document, selection, 0, 1, [['uno', 'dos'], [10, 20]]));
  expect(cells(next)).toEqual([[null, 'a', 'b', 'c'], ['uno', 10, 2, 3], ['dos', 20, 5, 6]]);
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
