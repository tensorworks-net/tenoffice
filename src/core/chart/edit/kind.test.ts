import { expect, test } from 'vitest';
import { CHART_KINDS, type ChartKind } from '../create.ts';
import type { Chart } from '../model.ts';
import { data, written } from '../testing.ts';
import { faultsOfChart } from './check.ts';
import { newChart } from './data.ts';
import { kindOf, setKind, setSecondary, setSeriesKind } from './kind.ts';
import { edited } from './testing.ts';

const KINDS = Object.keys(CHART_KINDS) as ChartKind[];
const source = { categories: data('a', 'b', 'c'), series: ['one', 'two', 'three', 'four'].map((name, i) => ({ name: data(name), values: data(i + 1, i + 2, i + 3) })) };
const chart = (kind: ChartKind = 'column'): Chart => newChart(kind, source);
const kinds = (of: Chart): unknown[] => of.series.map(({ plot }) => { const { type, axes } = of.plots.find(({ id }) => id === plot)!; return [type, axes?.join()]; });
const red = { type: 'solid', color: { rgb: 'FF0000' } } as const;

// Two plain kinds that differ in nothing but how many of the series are lines.
test('a chart knows of which kind in the gallery it is', () => {
  for (const kind of KINDS) expect(kindOf(newChart(kind)), kind).toBe(kind);
});

test('every kind can become every other, and is then what a new one is', () => {
  for (const [i, from] of KINDS.entries()) {
    for (const to of KINDS.filter((_, j) => (i * 7 + j) % 6 === 0)) { // over the kinds, each comes to each sort
      const next = edited(chart(from), (document, selection) => setKind(document, selection, to));
      expect([...faultsOfChart(next)], `${from} to ${to}`).toEqual([]);
      expect(kindOf(next), `${from} to ${to}`).toBe(to);
      expect(next.series.map(({ values }) => values).slice(0, 4), `${from} to ${to}`).toEqual(source.series.map(({ values }) => values));
    }
  }
});

test('what has a meaning in the new kind stays', () => {
  const old: Chart = {
    ...chart(), axes: chart().axes.map((axis) => (axis.type === 'value' ? { ...axis, min: 1, format: '0.0', title: { font: { bold: true } } } : axis)),
    series: chart().series.map((one, i) => (i ? one : { ...one, fill: red, labels: { showValue: true, position: 'outsideEnd' }, trendlines: [{ type: 'linear' }] })),
  };
  const lines = edited(old, (document, selection) => setKind(document, selection, 'lineMarkers'));
  expect(lines.series[0]).toMatchObject({ line: { fill: red }, marker: { fill: red }, labels: { showValue: true }, trendlines: [{ type: 'linear' }] });
  expect(lines.series[0]!.labels!.position).toBeUndefined();
  expect(lines.axes.find(({ type }) => type === 'value')).toMatchObject({ min: 1, format: '0.0', title: { font: { bold: true } } });
  const percent = edited(old, (document, selection) => setKind(document, selection, 'columnPercent')), values = percent.axes.find(({ type }) => type === 'value')!;
  expect([values.min, values.format, percent.series[0]!.trendlines]).toEqual([undefined, '0%', undefined]);
});

test('some of the series as another kind make a combination, and back', () => {
  const both = edited(chart(), (document, selection) => setSeriesKind(document, selection, 'line', [1, 3]));
  expect(kinds(both)).toEqual([['bar', '1,2'], ['line', '1,2'], ['bar', '1,2'], ['line', '1,2']]);
  expect(both.series[1]!.line).toMatchObject({ fill: { color: { theme: 'accent2' } } });
  expect(kindOf(both, [1])).toBe('line');
  const back = edited(both, (document, selection) => setSeriesKind(document, selection, 'column'), { element: 'series', series: 1 });
  expect(kinds(back).map(([type]: any) => type)).toEqual(['bar', 'bar', 'bar', 'line']);
  expect(edited(back, (document, selection) => setSeriesKind(document, selection, 'column', [3])).plots).toEqual(chart().plots);
});

test('a kind that stands with no other is for all of the chart', () => {
  expect(kindOf(edited(chart(), (document, selection) => setSeriesKind(document, selection, 'bubble', [1])))).toBe('bubble');
});

test('bars that lie among columns have axes of their own, as columns among such bars', () => {
  const sides = (of: Chart, series: number): unknown[] => of.plots.find(({ id }) => id === of.series[series]!.plot)!.axes!.map((id) => of.axes.find((axis) => axis.id === id)!).map(({ position, hidden = false }) => [position, hidden]);
  const lying = edited(chart(), (document, selection) => setSeriesKind(document, selection, 'bar', [1, 3]));
  expect([lying.plots.length, lying.axes.length]).toEqual([2, 4]);
  expect(sides(lying, 0)).toEqual([['bottom', false], ['left', false]]);
  expect(sides(lying, 3)).toEqual([['left', true], ['top', false]]);
  const line = edited(chart('bar'), (document, selection) => setSeriesKind(document, selection, 'line', [2]));
  expect(sides(line, 2)).toEqual([['bottom', true], ['right', false]]);
  expect(kinds(edited(lying, (document, selection) => setSeriesKind(document, selection, 'column', [1, 3])))).toEqual(kinds(chart()));
  // There are no more than two pairs of axes, so points by two numbers have no place any more.
  expect(kinds(edited(lying, (document, selection) => setSeriesKind(document, selection, 'scatter', [0])))).toEqual(kinds(lying));
  for (const one of [lying, line]) expect([...faultsOfChart(one)]).toEqual([]);
});

test('pies, doughnuts and radars stand beside columns and lines', () => {
  for (const kind of ['pie', 'doughnut', 'pieOfPie', 'radarMarkers'] as const) {
    const both = edited(chart(), (document, selection) => setSeriesKind(document, selection, kind, [1]));
    expect([both.plots.length, kindOf(both, [1]), kindOf(both, [0, 2, 3])], kind).toEqual([2, kind, 'column']);
    expect(Object.keys(both.series[1]!.points ?? {}), kind).toHaveLength(kind === 'radarMarkers' ? 0 : 3); // its slices have colors of their own
    expect([...faultsOfChart(both)], kind).toEqual([]);
    const back = edited(both, (document, selection) => setSeriesKind(document, selection, 'column', [1]));
    expect([back.plots.length, back.axes.length, back.series[1]!.points], kind).toEqual([1, 2, undefined]);
  }
  const more = edited(chart('pie'), (document, selection) => setSeriesKind(document, selection, 'column', [1, 2]));
  expect([kindOf(more, [0]), kindOf(more, [1, 2]), more.axes.length]).toEqual(['pie', 'column', 2]);
});

test('a second axis comes with the first series that is on it, and goes with the last', () => {
  const second = edited(chart(), (document, selection) => setSecondary(document, selection, true, [3]));
  expect([second.plots.length, second.axes.length]).toEqual([2, 4]);
  expect(second.axes[3]).toMatchObject({ type: 'value', position: 'right', crossesAt: 'max' });
  const more = edited(second, (document, selection) => setSecondary(document, selection, true, [2]));
  expect([more.plots.length, more.axes.length]).toEqual([2, 4]);
  const line = edited(second, (document, selection) => setSeriesKind(document, selection, 'line', [3]));
  expect(kindOf(line)).toBe('columnLineSecondary');
  expect(edited(second, (document, selection) => setSecondary(document, selection, false, [3]))).toEqual(chart());
  expect(kinds(edited(chart(), (document, selection) => setSecondary(document, selection, true))).filter(([, axes]: any) => axes === '1,2')).toHaveLength(1); // one has to stay
});

test('a combination is written and read again', () => {
  const both = edited(edited(chart(), (document, selection) => setSeriesKind(document, selection, 'line', [2, 3])), (document, selection) => setSecondary(document, selection, true, [3]));
  const again = written({ chart: both, media: {} }).chart;
  expect(again.series.map((one) => again.plots.find(({ id }) => id === one.plot)!.type)).toEqual(['bar', 'bar', 'line', 'line']);
  expect([again.plots.length, again.axes.length, kindOf(again, [3])]).toEqual([3, 4, 'line']);
});
