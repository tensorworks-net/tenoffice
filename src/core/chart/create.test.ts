import { describe, expect, test } from 'vitest';
import { sourceFromCells, type SourceCell } from './cells.ts';
import { CHART_KINDS, createChart, type ChartKind } from './create.ts';
import type { DataValue } from './model.ts';
import { plainText } from '../text/text.ts';
import { painted, textsIn, written } from './testing.ts';

const cells = (...rows: DataValue[][]): SourceCell[][] => rows.map((row) => row.map((value) => ({ value })));
const formula = (top: number, left: number, bottom: number, right: number): string => `${top},${left}:${bottom},${right}`;
const TABLE = cells([null, 'Ann', 'Bob'], ['Q1', 1, 2], ['Q2', 3, 4], ['Q3', 5, 6]);

describe('which cells are names, categories and values', () => {
  test('higher than wide: each column is a series', () => {
    expect(sourceFromCells(TABLE, { formula })).toEqual({
      categories: { formula: '1,0:3,0', values: ['Q1', 'Q2', 'Q3'] },
      series: [
        { name: { formula: '0,1:0,1', values: ['Ann'] }, values: { formula: '1,1:3,1', values: [1, 3, 5] } },
        { name: { formula: '0,2:0,2', values: ['Bob'] }, values: { formula: '1,2:3,2', values: [2, 4, 6] } },
      ],
    });
  });

  test('wider than high: each row is one, unless it is said otherwise', () => {
    const wide = cells([null, 'Q1', 'Q2', 'Q3'], ['Ann', 1, 3, 5], ['Bob', 2, 4, 6]);
    expect(sourceFromCells(wide, { formula }).series[0]).toEqual({ name: { formula: '1,0:1,0', values: ['Ann'] }, values: { formula: '1,1:1,3', values: [1, 3, 5] } });
    expect(sourceFromCells(wide, { byRow: false }).series.map(({ values }) => values.values)).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  test('only numbers: there are no names', () => {
    expect(sourceFromCells(cells([1, 2], [3, 4], [5, 6]))).toEqual({ series: [{ values: { values: [1, 3, 5] } }, { values: { values: [2, 4, 6] } }] });
    expect(sourceFromCells(cells([1], [2]))).toEqual({ series: [{ values: { values: [1, 2] } }] });
  });

  test('years and dates are categories', () => {
    expect(sourceFromCells(cells([null, 'Sales'], [2023, 5], [2024, 7])).categories?.values).toEqual([2023, 2024]);
    const dated = [[{ value: 'Day' }, { value: 'Sales' }], ...[45000, 45001].map((value) => [{ value, format: 'yyyy-mm-dd' }, { value: 1 }])];
    expect(sourceFromCells(dated).categories).toEqual({ values: [45000, 45001], format: 'yyyy-mm-dd' });
  });

  test('several columns of names are levels', () => {
    expect(sourceFromCells(cells([null, null, 'Sales'], ['Fruit', 'Apple', 1], [null, 'Pear', 2], ['Herb', 'Dill', 3])).categories).toEqual({ values: ['Apple', 'Pear', 'Dill'], levels: [['Fruit', null, 'Herb']] });
  });

  test('numbers among names are names, as the cells show them', () => {
    const table = [[{ value: 'Day' }, { value: 45000, text: '15 March', format: 'd mmmm' }], [{ value: 45000, text: '15 March', format: 'd mmmm' }, { value: 1 }], [{ value: 'later' }, { value: 2 }]];
    expect(sourceFromCells(table)).toEqual({ categories: { values: ['15 March', 'later'] }, series: [{ name: { values: ['15 March'] }, values: { values: [1, 2] } }] });
    const levels = [[{ value: 'Day' }, { value: 'Shop' }, { value: 'Sales' }], [{ value: 45000, text: '15 March', format: 'd mmmm' }, { value: 'A' }, { value: 1 }], [{ value: null }, { value: 'B' }, { value: 2 }]];
    expect(sourceFromCells(levels).categories).toEqual({ values: ['A', 'B'], levels: [['15 March', null]] });
  });

  test('x, y and sizes', () => {
    const table = cells(['x', 'y', 'size'], [1, 2, 3], [4, 5, 6], [7, 8, 9]);
    expect(sourceFromCells(table, { kind: 'scatter' })).toMatchObject({ categories: { values: [1, 4, 7] }, series: [{ name: { values: ['y'] } }, { name: { values: ['size'] } }] });
    expect(sourceFromCells(table, { kind: 'bubble' })).toMatchObject({ categories: { values: [1, 4, 7] }, series: [{ values: { values: [2, 5, 8] }, sizes: { values: [3, 6, 9] } }] });
  });

  test('nothing', () => expect(sourceFromCells([])).toEqual({ series: [] }));
});

describe('every kind', () => {
  test.each(Object.keys(CHART_KINDS) as ChartKind[])('%s is painted, and comes back from a file as it was', (kind) => {
    const chart = createChart(kind, sourceFromCells(TABLE, { kind, formula: () => 'S!$A$1' }), { title: 'What it is' });
    expect(textsIn(painted(chart)).join(' ')).toContain('What it is');
    const again = written({ chart, media: {} }).chart;
    expect(again.plots.map(({ id: _, axes: __, ...plot }) => plot)).toMatchObject(chart.plots.map(({ id: _, axes: __, ...plot }) => plot));
    expect(again.series.map(({ values, name }) => ({ values, name }))).toMatchObject(chart.series.map(({ values, name }) => ({ values, name })));
    expect(textsIn(painted(again))).toEqual(textsIn(painted(chart)));
  });
});

test('a title of two lines', () => {
  const { chart } = written({ chart: createChart('column', sourceFromCells(TABLE), { title: 'Sales\nin Spring' }), media: {} });
  expect(plainText(chart.title!.text!)).toBe('Sales\nin Spring');
});

test('a single series gives the title, more of them a legend', () => {
  expect(createChart('column', sourceFromCells(TABLE))).toMatchObject({ noAutoTitle: true, legend: { position: 'bottom' } });
  const single = createChart('column', sourceFromCells(TABLE.map((row) => row.slice(0, 2))));
  expect(single.legend).toBeUndefined();
  expect(textsIn(painted(single))).toContain('Ann');
});

test('the second half of a combination may have axes of its own', () => {
  const { plots, axes, series } = createChart('columnLineSecondary', sourceFromCells(TABLE));
  expect(series.map(({ plot }) => plots.find(({ id }) => id === plot)!.type)).toEqual(['bar', 'line']);
  expect(plots.map((plot) => plot.axes)).toEqual([['1', '2'], ['3', '4']]);
  expect(axes.find(({ id }) => id === '4')).toMatchObject({ crossesAt: 'max', position: 'right' });
});
