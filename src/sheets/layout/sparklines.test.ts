import { expect, test } from 'vitest';
import type { Chart } from '../../core/chart/model.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { SparklineGroup } from '../model.ts';
import { paintCells } from './cells.ts';
import { withCells } from './chart-data.ts';
import { cellsOf } from './environment.ts';
import { environment, leaves, type SheetInput, workbookOf } from './testing.ts';

const cells = { A1: 1, B1: 3, C1: -2 };
const paint = (group: Partial<SparklineGroup>, input: SheetInput = { cells }) =>
  paintCells(workbookOf({ ...input, sparklines: [{ type: 'column', lines: [{ source: 'Sheet1!A1:C1', cell: 'D1' }], ...group }] }), 0, { top: 0, left: 3, bottom: 0, right: 3 }, environment, { gridLines: false });

// Those of one color are one path.
const barsIn = (scene: Scene) => leaves(scene).flatMap((item) => {
  const ys = item.type === 'path' && item.fill ? item.path.flatMap((command) => (command[0] === 'M' || command[0] === 'L' ? [command[2]] : [])) : [];
  return Array.from({ length: ys.length / 4 }, (_, i) => {
    const own = ys.slice(4 * i, 4 * i + 4), top = Math.min(...own);
    return { top, height: Math.max(...own) - top };
  });
});

test('columns are as high as their values, down from zero for negative ones', () => {
  const [one, three, less] = barsIn(paint({}));
  expect(three!.height / one!.height).toBeCloseTo(3, 0);
  expect(less!.top).toBeCloseTo(one!.top + one!.height, 0);
});

test('wins and losses are all as high', () => {
  const heights = barsIn(paint({ type: 'winLoss' })).map(({ height }) => Math.round(height));
  expect(new Set(heights).size).toBe(1);
});

test('a line has gaps where there is nothing, or goes through zero', () => {
  const starts = (empty: SparklineGroup['empty']): number => leaves(paint({ type: 'line', ...(empty && { empty }) }, { cells: { A1: 1, C1: 3, D2: 1 } }))
    .flatMap((item) => (item.type === 'path' ? item.path : [])).filter(([command]) => command === 'L').length;
  expect(starts('gap')).toBe(0);
  expect(starts('span')).toBe(1);
  expect(starts('zero')).toBe(2);
});

test('the axis goes through zero where there are values on both sides of it', () => {
  const linesIn = (type: 'line' | 'column', values: SheetInput['cells']) => leaves(paint({ type, show: ['axis'] }, { cells: values! }))
    .filter((item) => item.type === 'path' && item.stroke !== undefined && item.path.length === 2);
  for (const type of ['line', 'column'] as const) expect(linesIn(type, cells), type).toHaveLength(1);
  expect(linesIn('column', { A1: 1, B1: 3, C1: 2 })).toHaveLength(0);
});

const chart: Chart = {
  plots: [{ id: 'p', type: 'bar' } as Chart['plots'][number]], axes: [],
  series: [{ plot: 'p', index: 0, name: { formula: 'Sheet1!$A$1', values: ['old'] }, values: { formula: 'Sheet1!$A$2:$A$4', values: [9, 9, 9] } }],
};

test('charts have the values that are in the cells now, and are the same while those are', () => {
  const input: SheetInput = { cells: { A1: 'New', A2: 1, A3: 2, A4: 3 } }, live = (given: SheetInput) => {
    const workbook = workbookOf(given);
    return withCells(chart, { workbook, sheet: 0, cells: cellsOf(workbook, environment) });
  };
  const now = live(input);
  expect(now.series[0]).toMatchObject({ name: { values: ['New'] }, values: { values: [1, 2, 3] } });
  expect(live({ cells: { ...input.cells, F9: 'elsewhere' } })).toBe(now);
  expect(live({ cells: { ...input.cells, A3: 7 } }).series[0]!.values!.values).toEqual([1, 7, 3]);
});

test('hidden rows are left out, but not where the filter of the chart counts the cells', () => {
  const workbook = workbookOf({ cells: { A2: 1, A3: 2, A4: 3 } }), size = (at: number): number => (at === 2 ? 0 : 10);
  const live = (one: Chart) => withCells(one, { workbook, sheet: 0, cells: cellsOf(workbook, environment), geometry: () => ({ rows: { size }, columns: { size: () => 10 } }) as never }).series[0]!.values!.values;
  expect(live(chart)).toEqual([1, 3]);
  expect(live({ ...chart, hiddenCategories: [2] })).toEqual([1, 2, 3]);
});

test('names in several columns are groups in groups, also where the file has no values at all', () => {
  const tree: Chart = { ...chart, series: [{ plot: 'p', index: 0, categories: { formula: '_xlchart.v1.0', values: [] }, values: { formula: '_xlchart.v1.1', values: [] } }] };
  const names = [{ name: '_xlchart.v1.0', formula: 'Sheet1!$A$1:$B$3' }, { name: '_xlchart.v1.1', formula: 'Sheet1!$C$1:$C$3' }];
  const live = (B1: string, A3: string): Chart => {
    const workbook = workbookOf({ cells: { A1: 'Fruit', B1, C1: 1, B2: 'Pear', C2: 2, A3, B3: 'Leek', C3: 3 } }, { names });
    return withCells(tree, { workbook, sheet: 0, cells: cellsOf(workbook, environment) });
  };
  expect(live('Fig', 'Greens').series[0]).toMatchObject({ categories: { values: ['Fig', 'Pear', 'Leek'], levels: [['Fruit', null, 'Greens']] }, values: { values: [1, 2, 3] } });
  expect(live('Fig', 'Roots').series[0]!.categories!.levels).toEqual([['Fruit', null, 'Roots']]);
});

test('what is not in this workbook stays as the file has it', () => {
  const other: Chart = { ...chart, series: [{ ...chart.series[0]!, values: { formula: '[1]Sheet1!$A$2:$A$4', values: [9, 8, 7] } }] };
  const workbook = workbookOf({});
  expect(withCells(other, { workbook, sheet: 0, cells: cellsOf(workbook, environment) }).series[0]!.values!.values).toEqual([9, 8, 7]);
});
