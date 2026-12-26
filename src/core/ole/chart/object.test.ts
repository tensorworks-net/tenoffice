import { expect, test } from 'vitest';
import type { Chart } from '../../chart/model.ts';
import { writeCfb } from '../../package/cfb.ts';
import { fitChart, readChartObject, type Around } from './object.ts';
import { CHART } from '../biff/records.ts';
import { graph, LATER } from './testing.ts';

test('a graph has its data from its own sheet', () => {
  const found = readChartObject(graph())!;
  expect(found).toMatchObject({ width: 400, height: 300, chart: { plots: [{ type: 'bar' }] } });
  expect(found.chart.series.map(({ name, categories, values }) => [name?.values, categories?.values, values])).toEqual([
    [['East'], ['Q1', 'Q2'], { values: [11, 21], format: '0.00%' }],
    [['West'], ['Q1', 'Q2'], { values: [12, 22], format: '0.00%' }],
  ]);
});

test('series of a graph may be the rows', () => {
  expect(readChartObject(graph({ inRows: true }))!.chart.series.map(({ name, values }) => [name?.values, values?.values])).toEqual([
    [['Q1'], [11, 12]], [['Q2'], [21, 22]],
  ]);
});

test('colors of series come from the palette, those that are automatic from the document', () => {
  const file = graph(), title = (found: ReturnType<typeof readChartObject>): unknown => found?.chart.title?.font?.color;
  expect(readChartObject(file)!.chart.series.map(({ fill }) => fill)).toEqual([
    { type: 'solid', color: { rgb: '101010' } }, { type: 'solid', color: { rgb: '111111' } },
  ]);
  expect(title(readChartObject(file))).toEqual({ rgb: '010203' });
  expect(title(readChartObject(file, { text: { theme: 'tx1' } }))).toEqual({ theme: 'tx1' });
  expect(title(readChartObject(graph({ sheet: LATER }), { text: { theme: 'tx1' } }))).toEqual({ theme: 'tx1' });
  expect(title(readChartObject(graph({ sheet: LATER, kind: CHART }), { text: { theme: 'tx1' } }))).toEqual({ rgb: '010203' }); // Excel's
});

test('those that Graph has for the scheme of a presentation are its own, if they are to follow it', () => {
  const colors = readChartObject(graph(), { follows: true })!.chart.series.map(({ fill }) => fill?.type === 'solid' && fill.color);
  expect(colors).toEqual([{ theme: 'accent1' }, { theme: 'accent2' }]);
});

test('lines that are automatic have the color of text in the window, as the chart says', () => {
  const lineOf = (chart: Chart): unknown => chart.series[0]!.line!.fill;
  expect(lineOf(readChartObject(graph())!.chart)).toEqual({ type: 'solid', color: { rgb: '070809' } });
  expect(lineOf(readChartObject(graph(), { text: { theme: 'tx1' } })!.chart)).toEqual({ type: 'solid', color: { theme: 'tx1' } });
});

test('so have those of axes, of which nothing is said', () => {
  const linesOf = (file: Uint8Array): unknown => readChartObject(file)!.chart.axes?.map(({ line }) => line?.fill);
  expect(linesOf(graph())).toEqual(Array(2).fill({ type: 'solid', color: { rgb: '070809' } }));
  expect(linesOf(graph({ colors: 2 }))).toEqual(Array(2).fill({ type: 'solid', color: { rgb: '010203' } })); // that of text
});

test('a workbook without a theme has that of Excel 2007, or of the presentation it is in', () => {
  const file = graph({ sheet: LATER, kind: CHART }), themeOf = (around?: Around): unknown => {
    const { theme, colorMap } = readChartObject(file, around)!.chart;
    return theme && [theme.colors?.accent1, colorMap?.tx1];
  };
  expect(themeOf()).toEqual([{ rgb: '4F81BD' }, 'dk1']);
  expect(themeOf({ sharesTheme: true })).toBeUndefined();
  file[Buffer.from(file.buffer).lastIndexOf(Uint8Array.of(0x00, 0x06, 0x20, 0x00)) + 13] = 3; // the version that wrote it
  expect(themeOf()).toBeUndefined();       // Excel 2003 knew none
});

test('a chart shown larger has larger text', () => {
  expect(fitChart(readChartObject(graph())!, { width: 800, height: 600 }).title?.font?.size).toBe(40);
});

test('what is no chart is none', () => {
  expect(readChartObject(new Uint8Array(600))).toBeUndefined();
  expect(readChartObject(writeCfb({ entries: [['Workbook', new Uint8Array(100)]] }))).toBeUndefined();
  const file = graph();
  for (let i = 512; i < file.length; i += 97) {
    const damaged = file.slice();
    damaged[i] = 255 - damaged[i]!;
    try { readChartObject(damaged); } catch (error) { expect((error as Error).name).toMatch(/Cfb|Damaged/); }
  }
});
