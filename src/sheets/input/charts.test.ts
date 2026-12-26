import { expect, test } from 'vitest';
import { setLegend } from '../../core/chart/edit/parts.ts';
import type { ChartElement } from '../../core/chart/paint/elements.ts';
import { boundsOfElement } from '../../core/chart/paint/hit.ts';
import { layoutChart, paintChart } from '../../core/chart/paint/paint.ts';
import { chartText, textIn } from '../../core/chart/paint/texts.ts';
import type { ChartFrame } from '../../core/drawing/model.ts';
import { plainText } from '../../core/text/text.ts';
import { insertChart } from '../edit/drawings.ts';
import { enterText } from '../edit/enter.ts';
import { select } from '../edit/selection.ts';
import { withCells } from '../layout/chart-data.ts';
import { cellsFor, chartEnvironmentFor } from '../layout/drawings.ts';
import { environment } from '../layout/testing.ts';
import { isText } from './index.ts';
import { sit } from './testing.ts';

type At = readonly [x: number, y: number];
const TITLE = { element: 'title' } as const, BAR = { element: 'series', series: 0, point: 1 } as const;

// A chart of the cells A1:B4, which is selected, with its parts loaded.
async function begin() {
  const desk = sit({ cells: { A1: 'Fruit', B1: 'Sold', A2: 'plums', B2: 3, A3: 'pears', B3: 8, A4: 'figs', B4: 5 } }, 'A1:B4', { painters: { charts: paintChart, chartText } }), { editor, input } = desk;
  const drawings = await input.drawings();
  editor.apply(insertChart(editor.document, select(0, 'A1:B4'), 'column', { fonts: environment.fonts, frame: { x: 120, y: 10, width: 400, height: 240 } }).ops);
  const chart = () => { const { drawing } = editor.document.sheets[0]!.drawings![0]!; return (drawing as ChartFrame).chart; };
  const layout = () => layoutChart(withCells(chart(), cellsFor(editor.document, 0, undefined, environment)), 400, 240, chartEnvironmentFor(editor.document, environment));
  const middle = (element: ChartElement): At => {
    const { x, y, width, height } = boundsOfElement(layout(), element)!, { cells } = desk.view().window;
    return [cells.x + 120 + x + width / 2, cells.y + 10 + y + height / 2];
  };
  desk.drag([[desk.view().window.cells.x + 124, desk.view().window.cells.y + 14]]);
  await desk.writing.drawings!.charts.load();
  return { ...desk, drawings, chart, middle, layout, click: (element: ChartElement, clicks = 1) => { desk.drag([middle(element)], { clicks }); } };
}

test('a click on a bar takes the whole series, and the next one the bar', async () => {
  const desk = await begin(), { input } = desk;
  expect(input.chart).toEqual({ path: ['sheets', 0, 'drawings', 0, 'drawing'] });
  desk.click(BAR);
  expect(input.chart?.element).toEqual({ element: 'series', series: 0 });
  desk.click(BAR);
  expect(input.chart?.element).toEqual(BAR);
  expect(input.marks().length).toBeGreaterThan(0);
  desk.press({ does: 'escape' });
  expect([input.chart?.element, 'drawings' in desk.editor.selection!]).toEqual([undefined, true]);
  desk.press({ does: 'escape' });
  expect(input.chart).toBeUndefined();
});

test('the bars are where the cells put them now', async () => {
  const desk = await begin();
  desk.editor.apply(enterText(desk.editor.document, select(0, 'B3'), '800').ops);
  desk.click({ ...BAR, point: 2 }); // which is low beside that one: between 0 and 1000
  expect(desk.input.chart?.element).toEqual({ element: 'series', series: 0 });
});

test('the title is dragged, written in and taken away', async () => {
  const desk = await begin(), { editor, input } = desk;
  desk.click(TITLE);
  expect(input.chart?.element).toEqual(TITLE);
  const [x, y] = desk.middle(TITLE);
  desk.drag([[x, y], [x + 40, y + 20]]);
  expect(desk.chart().title?.layout).toBeDefined();
  editor.undo();
  desk.click(TITLE);
  expect(isText(editor.selection!)).toBe(true);
  desk.press({ does: 'all' });
  desk.type('Fruit sold');
  expect(plainText(desk.chart().title!.text!)).toBe('Fruit sold');
  expect(input.caret!.from[0]).toBeGreaterThan(x);
  desk.does({ does: 'toggle', what: 'italic' });
  desk.type('!');
  expect(plainText(textIn(desk.layout().scene, TITLE)!.said as never)).toBe('Fruit sold!');
  desk.press({ does: 'escape' });
  expect([isText(editor.selection!), input.chart?.element]).toEqual([false, TITLE]);
  desk.press({ does: 'delete', back: false });
  expect([desk.chart().title, editor.document.sheets[0]!.drawings!.length]).toEqual([undefined, 1]);
});

test('typing over a selected title replaces it, and a button changes the legend', async () => {
  const desk = await begin(), { input } = desk;
  desk.click(TITLE);
  desk.type('New');
  expect(plainText(desk.chart().title!.text!)).toBe('New');
  desk.press({ does: 'escape' });
  input.run(input.onChart((document, chart) => setLegend(document, chart, { position: 'top' })));
  expect(desk.chart().legend?.position).toBe('top');
});

test('cutting takes the chart, also while a part of it is selected', async () => {
  const desk = await begin();
  desk.click(TITLE);
  desk.does({ does: 'cut' });
  expect(desk.editor.document.sheets[0]!.drawings ?? []).toEqual([]);
});
