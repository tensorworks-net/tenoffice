import { expect, test } from 'vitest';
import { newChart, setLegend } from '../../core/chart/edit/index.ts';
import type { ChartElement } from '../../core/chart/paint/elements.ts';
import { boundsOfElement } from '../../core/chart/paint/hit.ts';
import { layoutChart, paintChart } from '../../core/chart/paint/paint.ts';
import { chartText } from '../../core/chart/paint/texts.ts';
import type { ChartFrame } from '../../core/drawing/model.ts';
import { transformPoint } from '../../core/paint/scene.ts';
import { paragraph, plainText, richText, run } from '../../core/text/text.ts';
import { toggleText } from '../edit/format.ts';
import { insertTable } from '../edit/tables/insert.ts';
import { wordDocument } from '../layout/testing.ts';
import { areaOf, placeOf, selectedRects } from './moving.ts';
import { chartAround, isDrawn, onText, type WordSelection } from './selection.ts';
import { drawn, FIRST, holding, sit } from './testing.ts';

type At = readonly [x: number, y: number];
const TITLE = { element: 'title' } as const, BAR = { element: 'series', series: 0, point: 1 } as const, TEXT = [...FIRST, 'chart', 'title', 'text'];

// A chart in a line of text, which is selected, with its parts loaded.
async function begin() {
  const chart = { ...newChart('column'), title: { text: richText('Sold in May') } };
  const document = wordDocument([paragraph([run('ab'), holding({ type: 'chart', id: '7', name: 'Chart', frame: { x: 0, y: 0, width: 300, height: 200 }, chart }), run('cd')]), paragraph('below')], { section: { width: 600, height: 800 } });
  const desk = await sit(document, drawn(FIRST), { charts: paintChart, chartText }), { editor, pointer } = desk;
  await pointer.charts.load();
  const own = () => (desk.drawing() as ChartFrame).chart;
  const at = ([x, y]: At): At => transformPoint(areaOf(desk.layout(), FIRST)!.matrix, x, y);
  const middle = (element: ChartElement): At => {
    const { x, y, width, height } = boundsOfElement(layoutChart(own(), 300, 200, { ...desk.layout().context.environment, transparentCharts: true }), element)!;
    return at([x + width / 2, y + height / 2]);
  };
  return {
    ...desk, own, at, middle, part: () => pointer.chart(editor.document, editor.selection)?.element, click: (element: ChartElement, clicks = 1) => { desk.drag([middle(element)], { clicks }); },
    title: () => { const { text } = own().title ?? {}; return text && plainText(text); },
    run: (command: (document: typeof editor.document, selection: WordSelection) => ReturnType<typeof desk.commands.press>) => desk.done(command(editor.document, editor.selection!)),
  };
}

test('a click on a bar takes the whole series, and the next one the bar; Escape goes back out', async () => {
  const { click, part, press, editor } = await begin();
  expect(part()).toBeUndefined();
  click(BAR);
  expect(part()).toEqual({ element: 'series', series: 0 });
  click(BAR);
  expect(part()).toEqual(BAR);
  press('escape');
  expect([part(), isDrawn(editor.selection!)]).toEqual([undefined, true]);
  press('escape');
  expect(isDrawn(editor.selection!)).toBe(false);
});

test('the title is dragged, and taken away with Delete', async () => {
  const { click, middle, drag, own, press, input } = await begin(), [x, y] = middle(TITLE);
  click(TITLE);
  drag([[x, y], [x + 20, y + 5], [x + 40, y + 10]]);
  expect(own().title?.layout?.x).toBeGreaterThan(0);
  press({ does: 'move', to: 'right', extend: false });
  click(TITLE);
  input({ does: 'delete', unit: 'letter', direction: 1 });
  expect(own().title).toBeUndefined();
});

test('a click on the title that is selected goes into it, and the keys and the pointer stay there', async () => {
  const { click, type, title, editor, press, drag, middle, layout, part, said } = await begin();
  click(TITLE);
  click(TITLE);
  const caret = editor.selection!;
  expect([isDrawn(caret), !isDrawn(caret) && caret.focus.path]).toEqual([false, TEXT]);
  press({ does: 'move', to: 'end', extend: false });
  type('!');
  expect([title(), said().includes('!'), part()]).toEqual(['Sold in May!', false, TITLE]);
  const place = placeOf(layout(), editor.selection!)!, [x, y] = middle(TITLE);
  expect([place.page, Math.abs(place.y + place.height / 2 - y) < 6, place.x > x]).toEqual([0, true, true]);
  press({ does: 'move', to: 'home', extend: false }, { does: 'move', to: 'left', extend: false }, { does: 'move', to: 'up', extend: false }, { does: 'move', to: 'pageDown', extend: true });
  expect(selectedRects(layout(), editor.selection!)).toHaveLength(1);
  type('Lost');
  expect([title(), part()]).toEqual(['Lost', TITLE]);
  drag([[x - 13, y], [x, y], [x + 60, y]]);
  type('Kept');
  expect(title()).toBe('Kept');
  click(TITLE, 2);
  type('Won');
  expect(title()).toBe('Won');
  press('escape');
  expect([editor.selection, part()]).toEqual([drawn(FIRST), TITLE]);
});

test('typing takes the place of the title that is selected, and Enter goes into it', async () => {
  const { click, type, title, input, press, editor } = await begin();
  click(TITLE);
  type('New');
  expect(title()).toBe('New');
  press('escape');
  input({ does: 'enter' });
  expect(chartAround(editor.selection as Exclude<WordSelection, { drawings: unknown }>)).toEqual(drawn(FIRST));
});

test('buttons are for the part, and those for text for what is written in it, which has room for nothing but letters', async () => {
  const { click, own, run, pointer, press } = await begin();
  run((document, selection) => pointer.onChart(document, selection, (document, chart) => setLegend(document, chart, { position: 'top' })));
  expect(own().legend?.position).toBe('top');
  click(TITLE);
  click(TITLE);
  press('all');
  const before = own();
  run(onText((document, selection) => insertTable(document, selection, 2, 2)));
  expect(own()).toBe(before);
  run(onText((document, selection) => toggleText(document, selection, 'bold'), true));
  const [bold] = own().title!.text!.blocks;
  run(onText((document, selection) => toggleText(document, selection, 'bold'), true));
  expect([bold, ...own().title!.text!.blocks].map((block) => /"bold":(true|false)/.exec(JSON.stringify(block))?.[1])).toEqual(['false', 'true']); // as a title is without saying so
});
