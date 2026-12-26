import { expect, test } from 'vitest';
import type { DrawingSelection } from '../../../drawing/edit/places.ts';
import { DrawingPointer } from '../../../drawing/edit/pointer/index.ts';
import { cropping } from '../../../drawing/edit/pointer/modes/index.ts';
import type { Drawing } from '../../../drawing/model.ts';
import { fixedFonts } from '../../../fonts/fixed-fonts.ts';
import { newChart } from '../data.ts';
import { setLegend, setTitle } from '../parts.ts';
import { edited } from '../testing.ts';
import { SelectedChart } from './selected.ts';

interface Page { readonly shapes: readonly Drawing[] }
const frame = { x: 0, y: 0, width: 400, height: 300 }, environment = { fonts: fixedFonts() };
const chart = edited(newChart('column'), (document, selection) => setTitle(document, selection, 'Sales'));
const page: Page = { shapes: [{ type: 'chart', id: '1', frame, chart }, { type: 'shape', id: '2', frame }] };
const at = (...places: readonly number[]): DrawingSelection => ({ drawings: places.map((place) => ({ path: ['shapes', place] })) });

function begin() {
  const pointer = new DrawingPointer<Page>({ hit: () => [], list: () => ['shapes'], rectangle: true });
  const charts = new SelectedChart<Page>({ pointer, environment: () => environment, gripAt: () => undefined, placed: () => ({ drawing: page.shapes[0]!, path: ['shapes', 0], frame, matrix: [1, 0, 0, 1, 0, 0] }) as never });
  return { pointer, charts };
}

test('the parts of a chart can be chosen as long as it is all that is selected, once what that takes is loaded', async () => {
  const { pointer, charts } = begin();
  expect([charts.parts(page, at(0)), charts.chart(page, at(0))]).toEqual([undefined, { path: ['shapes', 0] }]);
  await charts.load();
  const parts = charts.parts(page, at(0));
  expect([parts !== undefined, pointer.mode === parts]).toEqual([true, true]);
  for (const other of [at(1), at(0, 1), at()]) expect([charts.parts(page, other), pointer.mode, charts.chart(page, other)]).toEqual([undefined, undefined, undefined]);
});

test('what else is edited comes first, and what is called off leaves the parts', async () => {
  const { pointer, charts } = begin();
  await charts.load();
  pointer.edit(cropping);
  expect([charts.parts(page, at(0)), charts.cancel(), pointer.mode]).toEqual([undefined, true, undefined]);
  const parts = charts.parts(page, at(0));
  expect([charts.cancel(), pointer.mode === parts]).toEqual([false, true]);
});

test('a button changes the chart, and does nothing where none is selected', async () => {
  const { charts } = begin(), command = (document: Page, selection: Parameters<typeof setLegend>[1]) => setLegend(document, selection, { position: 'top' });
  await charts.load();
  expect(charts.run(page, at(0), command)!.ops).not.toEqual([]);
  expect(charts.run(page, at(1), command)).toBeUndefined();
});
