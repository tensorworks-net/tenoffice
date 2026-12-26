import { expect, test } from 'vitest';
import type { Chart, PlotType } from '../chart/model.ts';
import type { Drawing } from '../drawing/model.ts';
import { richText } from '../text/text.ts';
import { describeChart, describeDrawing } from './describe.ts';
import { ENGLISH } from './words.ts';

const chart = (series: readonly (readonly [name: string, ...values: readonly (number | null)[]])[], more: Partial<Chart> = {}, type: PlotType = 'bar'): Chart => ({
  plots: [{ id: 'p', type, ...(type === 'bar' && { grouping: 'clustered' }) }], axes: [],
  series: series.map(([name, ...values], index) => ({ plot: 'p', index, name: { values: [name] }, categories: { values: [2024, 2025, 2026] }, values: { values } })), ...more,
});

test('a chart without a description is told by its data', () => {
  expect(describeChart(chart([['Sales', 3, 10, 7]]), ENGLISH)).toEqual({ name: 'Column chart: Sales, 2024 to 2026', description: 'Sales: from 3 to 10' });
});
test('its title counts more than the names of the series, which then come with their numbers', () => {
  expect(describeChart(chart([['North', 1, 2, 3], ['South', 4, 4, 4]], { title: { text: richText('Results') } }), ENGLISH))
    .toEqual({ name: 'Column chart: Results, 2024 to 2026', description: 'North: from 1 to 3; South: 4' });
});
test('bars that lie, stacks and combinations have names of their own', () => {
  const lying = chart([['a', 1]], { plots: [{ id: 'p', type: 'bar', horizontal: true, grouping: 'stacked' }] });
  expect(describeChart(lying, ENGLISH).name).toMatch(/^Stacked bar chart: a/);
  const both = chart([['a', 1], ['b', 2]], { plots: [{ id: 'p', type: 'bar' }, { id: 'q', type: 'line' }] });
  expect(describeChart({ ...both, series: [both.series[0]!, { ...both.series[1]!, plot: 'q' }] }, ENGLISH).name).toMatch(/^Combined chart: column chart and line chart: a and b/);
});
test('of many series only the first are named', () => {
  expect(describeChart(chart('abcdefg'.split('').map((name) => [name, 1] as const)), ENGLISH).name).toBe('Column chart: a, b, c, d, e and 2 more, 2024 to 2026');
});
test('a control of an OpenDocument is told by what is written on it', () => {
  const control: Drawing = { type: 'object', id: 'c', extra: '<draw:control draw:control="control1"/>', instead: { type: 'shape', id: 'c', geometry: { preset: 'rect' }, text: richText('Send') } };
  expect(describeDrawing(control, ENGLISH)).toEqual({ name: 'Control: Send' });
  expect(describeDrawing({ ...control, title: 'Last step' }, ENGLISH)).toEqual({ name: 'Last step', description: 'Send' });
});
test('one without data says so', () => {
  expect(describeChart(chart([]), ENGLISH)).toEqual({ name: 'Column chart: without data' });
});

test('what the author says of a drawing counts', () => {
  const picture: Drawing = { type: 'picture', id: '1', image: { type: 'image' }, name: 'Picture 1' };
  expect(describeDrawing({ ...picture, description: ' Our logo ' }, ENGLISH)).toEqual({ name: 'Our logo' });
  expect(describeDrawing({ ...picture, title: 'Logo' }, ENGLISH)).toEqual({ name: 'Logo' });
  expect(describeDrawing(picture, ENGLISH)).toEqual({ name: 'Picture' });
  expect(describeDrawing({ type: 'chart', id: '2', chart: chart([['Sales', 3]]), description: 'We grow' }, ENGLISH)).toEqual({ name: 'We grow', description: 'Column chart: Sales, 2024 to 2026. Sales: 3' });
});
test('a diagram is named by what it says', () => {
  const points = [{ id: '1', level: 0, text: richText('Plan') }, { id: '2', level: 1, text: richText('Think') }, { id: '3', level: 0, text: richText('Do') }];
  expect(describeDrawing({ type: 'diagram', id: '1', content: { points }, parts: {} }, ENGLISH)).toEqual({ name: 'Diagram: Plan, Do' });
});
