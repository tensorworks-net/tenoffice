import { expect, test } from 'vitest';
import { applyAll, get } from '../../document/op.ts';
import { fixedFonts } from '../../fonts/fixed-fonts.ts';
import { plainText, type RichText } from '../../text/text.ts';
import { layoutChart, textIn, type ChartElement } from '../paint/index.ts';
import { chartText } from '../paint/texts.ts';
import type { ChartFrame } from '../../drawing/model.ts';
import { newChart, openPart, setLabels, setTrendline, pathOf } from './index.ts';

const environment = { fonts: fixedFonts() }, at = { path: ['chart'] };
const sceneOf = ({ chart }: { readonly chart: ChartFrame }) => layoutChart(chart.chart, 400, 300, environment).scene;
const page = (() => {
  const chart = newChart('column'), start = { chart: { type: 'chart', id: 'c', frame: { x: 0, y: 0, width: 400, height: 300 }, chart: { ...chart, title: {}, axes: chart.axes.map((axis, i) => (i ? axis : { ...axis, title: {} })) } } as ChartFrame };
  const labeled = applyAll(start, setLabels(start, { ...at, element: { element: 'labels', series: 0 } }, { showValue: true }).ops);
  return applyAll(labeled, setTrendline(labeled, { ...at, element: { element: 'series', series: 0 } }, { type: 'linear', showEquation: true }).ops);
})();

test.each<ChartElement>([
  { element: 'title' }, { element: 'axisTitle', axis: page.chart.chart.axes[0]!.id }, { element: 'label', series: 0, point: 1 }, { element: 'trendlineLabel', series: 0, index: 0 },
])('what $element shows by itself becomes its text, in the place where it was', (element) => {
  const shown = textIn(sceneOf(page), element)!, { ops, selection } = openPart(page, { ...at, element }, shown)!, next = applyAll(page, ops), text = get(next, selection.anchor.path) as RichText;
  const said = typeof shown.said === 'string' ? shown.said : plainText(shown.said);
  expect([plainText(text), selection.focus.offset]).toEqual([said, said.length]);
  expect(selection.anchor.path).toEqual(['chart', 'chart', ...pathOf(page.chart.chart, element)!, 'text']);
  const after = chartText(next.chart.chart, selection.anchor.path.slice(2), sceneOf(next))!;
  expect([after.text, after.matrix.slice(0, 4)]).toEqual([text, shown.matrix.slice(0, 4)]);
  expect(Math.hypot(after.matrix[4] - shown.matrix[4], after.matrix[5] - shown.matrix[5])).toBeLessThan(3);
  expect(openPart(next, { ...at, element }, after)).toEqual({ ops: [], selection }); // the second time there is nothing to do but select
});

test('there is nothing to write in an axis, a legend, or a title that is not shown', () => {
  expect(openPart(page, { ...at, element: { element: 'legend' } }, undefined)).toBeUndefined();
  const { title: _, ...chart } = page.chart.chart, none = { chart: { ...page.chart, chart } };
  expect(openPart(none, { ...at, element: { element: 'title' } }, textIn(sceneOf(none), { element: 'title' }))).toBeUndefined();
});
