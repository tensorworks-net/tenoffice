import { expect, test } from 'vitest';
import { Draft } from '../../drawing/edit/draft.ts';
import type { Chart } from '../model.ts';
import { data } from '../testing.ts';
import { faultsOfChart, repairChart } from './check.ts';
import { newChart } from './data.ts';
import { documentOf, type ChartDocument } from './testing.ts';

const repaired = (chart: Chart): Chart => {
  const draft = new Draft<unknown>(documentOf(chart));
  repairChart(draft, ['shapes', 0, 'chart']);
  return (draft.document as ChartDocument).shapes[0]!.chart;
};
const chart = newChart('column');

test('two series that came at once get numbers and colors of their own', () => {
  const next = repaired({ ...chart, series: [...chart.series, chart.series[2]!] });
  expect(next.series.map(({ index, fill }) => [index, fill])).toEqual([0, 1, 2, 3].map((i) => [i, { type: 'solid', color: { theme: `accent${i + 1}` } }]));
});

test('a number far from all others is not counted on from', () => {
  const far = chart.series.map((one) => ({ ...one, index: 10_000 }));
  expect(repaired({ ...chart, series: far }).series.map(({ index }) => index).sort((a, b) => a - b)).toEqual([0, 1, 10_000]);
});

test('what is missing is put there again', () => {
  const broken: Record<string, Chart> = {
    'no plots': { ...chart, plots: [] }, 'no axes': { ...chart, axes: [] }, 'an axis': { ...chart, axes: chart.axes.slice(1) },
    'two of all': { ...chart, plots: [...chart.plots, ...chart.plots], axes: [...chart.axes, ...chart.axes] }, 'another plot': { ...chart, series: chart.series.map((one) => ({ ...one, plot: '9' })) },
    'an owner': { ...newChart('pareto'), series: newChart('pareto').series.slice(1) },
    'extras': { ...newChart('pie'), series: newChart('pie').series.map((one) => ({ ...one, trendlines: [{ type: 'linear' }], labels: { position: 'top', points: { 0: { position: 'left' } } } })) },
  };
  for (const [name, one] of Object.entries(broken)) {
    expect([...faultsOfChart(one)], name).not.toEqual([]);
    expect([...faultsOfChart(repaired(one))], name).toEqual([]);
  }
  expect([...faultsOfChart({ plots: [], series: [], axes: [] })]).toEqual([]);
  expect(data(1)).toEqual({ values: [1] });
});
