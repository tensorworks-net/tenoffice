import { expect, test } from 'vitest';
import { createChart } from '../chart/create.ts';
import { richText } from '../text/text.ts';
import type { Group, ObjectFrame } from './model.ts';
import { shownBy, withEditedCharts } from './object-charts.ts';

const chart = createChart('column', { series: [{ name: { values: ['Sold'] }, values: { values: [1, 2, 3] } }], categories: { values: ['a', 'b', 'c'] } });
const object: ObjectFrame = {
  type: 'object', id: '7', name: 'Sales', frame: { x: 0, y: 0, width: 200, height: 100 }, program: 'MSGraph.Chart.8', data: 'object1', image: { type: 'image', media: 'image1' }, ...shownBy(chart),
};

test('an object whose chart nobody touched stays what it is, also after it was sent somewhere', () => {
  expect(withEditedCharts(object)).toBe(object);
  const sent = JSON.parse(JSON.stringify({ ...object, frame: { x: 9, y: 9, width: 400, height: 200 } })) as ObjectFrame;
  expect(withEditedCharts(sent)).toBe(sent);
});

test('an object whose chart was edited becomes the chart, which gets a workbook when it is written', () => {
  const edited = { ...chart, title: { text: richText('Sales by month') } };
  const { id, name, frame } = object, expected = { type: 'chart', id, name, frame, chart: { ...edited, workbook: { edited: true } } };
  const changed = { ...object, chart: edited };
  expect(withEditedCharts(changed)).toEqual(expected);
  expect(withEditedCharts(changed)).toBe(withEditedCharts(changed));
  const group = (child: ObjectFrame): Group => ({ type: 'group', id: '1', inner: { x: 0, y: 0, width: 1, height: 1 }, children: [child] }), untouched = group(object);
  expect(withEditedCharts(group({ ...object, chart: edited }))).toMatchObject({ children: [expected] });
  expect(withEditedCharts(untouched)).toBe(untouched);
});
