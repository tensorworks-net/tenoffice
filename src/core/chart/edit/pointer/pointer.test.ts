import { expect, test } from 'vitest';
import { applyAll, type Edit } from '../../../document/op.ts';
import { DrawingPointer, type HeldKeys } from '../../../drawing/edit/pointer/index.ts';
import type { DrawingSelection } from '../../../drawing/edit/places.ts';
import type { ChartFrame, Drawing } from '../../../drawing/model.ts';
import { fixedFonts } from '../../../fonts/fixed-fonts.ts';
import type { Rect } from '../../../paint/scene.ts';
import type { Press } from '../../../text/edit/input/index.ts';
import { boundsOfElement } from '../../paint/hit.ts';
import type { ChartElement } from '../../paint/elements.ts';
import { layoutChart } from '../../paint/paint.ts';
import { newChart } from '../data.ts';
import { setTitle } from '../parts.ts';
import { edited } from '../testing.ts';
import { PartEditing } from './index.ts';

interface Page { readonly shapes: readonly Drawing[] }
type At = readonly [number, number];
const environment = { fonts: fixedFonts() }, KEYS: HeldKeys = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
const frame = { x: 100, y: 50, width: 400, height: 300 };
const chart = edited(newChart('column'), (document, selection) => setTitle(document, selection, 'Sales'));

// Somebody who has selected the chart on a page.
class Hand {
  page: Page = { shapes: [{ type: 'chart', id: '7', frame, chart }] };
  selection: DrawingSelection = { drawings: [{ path: ['shapes', 0] }] };
  readonly parts = new PartEditing(() => environment);
  readonly pointer = new DrawingPointer<Page>({ hit: (_, [x, y]) => (x >= 100 && y >= 50 && x <= 500 && y <= 350 ? [['shapes', 0]] : []), list: () => ['shapes'], rectangle: true });
  constructor() { this.pointer.edit(this.parts); }

  done(edit: Edit<DrawingSelection> | undefined): boolean {
    if (!edit) return false;
    this.page = applyAll(this.page, edit.ops);
    this.selection = edit.selection;
    return true;
  }
  drag(from: At, to: At): this {
    for (const [at, phase] of [[from, 'down'], [to, 'drag'], [to, 'up']] as const) this.done(this.pointer.point(this.page, this.selection, { at, phase, event: KEYS }));
    return this;
  }
  click(at: At): this { return this.drag(at, at); }
  press(press: Press): boolean { return this.done(this.parts.press(this.page, this.selection, press, frame)); }

  get part(): unknown { return this.parts.within(this.page, this.selection)?.element; }
  get shown(): ChartFrame { return this.page.shapes[0] as ChartFrame; }
  box(element: ChartElement): Rect {
    const { x, y, width, height } = boundsOfElement(layoutChart(this.shown.chart, 400, 300, environment), element)!;
    return { x: x + 100, y: y + 50, width, height };
  }
  middle(element: ChartElement): At { const { x, y, width, height } = this.box(element); return [x + width / 2, y + height / 2]; }
}
const LEGEND = { element: 'legend' } as const, TITLE = { element: 'title' } as const, BAR = { element: 'series', series: 1, point: 2 } as const;

test('a click takes the whole series, and the next one the point', () => {
  const hand = new Hand(), at = hand.middle(BAR);
  expect(hand.click(at).part).toEqual({ element: 'series', series: 1 });
  expect(hand.click(at).part).toEqual(BAR);
  expect(hand.click(hand.middle({ element: 'series', series: 0, point: 0 })).part).toEqual({ element: 'series', series: 0 });
  expect(hand.click(hand.middle(TITLE)).part).toEqual(TITLE);
  expect(hand.click([102, 348]).part).toBeUndefined(); // the background is the chart itself
});

test('a part goes where it is dragged, and by its handles it is sized', () => {
  const hand = new Hand(), [x, y] = hand.middle(TITLE), before = hand.box(TITLE);
  hand.drag([x, y], [x - 50, y + 30]);
  expect(hand.box(TITLE)).toMatchObject({ x: expect.closeTo(before.x - 50, 1), y: expect.closeTo(before.y + 30, 1) });
  const old = hand.click(hand.middle(LEGEND)).box(LEGEND);
  expect(hand.pointer.grips(hand.page, hand.selection).grips.map(({ grip }) => grip.does)).toContain('part');
  hand.drag([old.x + old.width, old.y + old.height], [old.x + old.width - 20, old.y + old.height + 15]);
  expect(hand.box(LEGEND)).toMatchObject({ x: expect.closeTo(old.x, 1), width: expect.closeTo(old.width - 20, 1), height: expect.closeTo(old.height + 15, 1) });
  expect([hand.shown.frame, hand.part]).toEqual([frame, LEGEND]);
});

test('an entry of the legend is clicked, but who drags it drags the legend', () => {
  const hand = new Hand(), entry = { element: 'legendEntry', entry: 1 } as const, at = hand.middle(entry), { x } = hand.box(LEGEND);
  expect(hand.click(at).part).toEqual(LEGEND);
  expect(hand.click(at).part).toEqual(entry);
  hand.drag(at, [at[0] - 30, at[1]]);
  expect([hand.part, hand.box(LEGEND).x]).toEqual([LEGEND, expect.closeTo(x - 30, 1)]);
});

test('by its background the chart is moved, and a series stays where it is', () => {
  const hand = new Hand(), at = hand.middle(BAR);
  hand.drag(at, [at[0] + 40, at[1]]);
  expect(hand.shown.chart).toEqual(chart);
  hand.drag([102, 348], [112, 358]);
  expect([hand.shown.frame, hand.part]).toMatchObject([{ x: 110, y: 60 }, undefined]);
});

test('the keys go into the chart, from part to part, and out again', () => {
  const hand = new Hand();
  expect([hand.press({ does: 'escape' }), hand.press({ does: 'move', to: 'right', extend: false })]).toEqual([false, false]);
  expect([hand.press({ does: 'edit' }), hand.part !== undefined]).toEqual([true, true]);
  const first = hand.part;
  hand.press({ does: 'move', to: 'right', extend: false });
  expect(hand.part).not.toEqual(first);
  hand.click(hand.middle(LEGEND));
  hand.press({ does: 'delete', back: false });
  expect([hand.shown.chart.legend, hand.part, hand.selection.drawings.length]).toEqual([undefined, undefined, 1]);
  const { x } = hand.click(hand.middle(TITLE)).box(TITLE);
  hand.press({ does: 'move', to: 'right', reach: 'far', extend: false });
  expect(hand.box(TITLE).x).toBeCloseTo(x + 1, 1);
  expect([hand.press({ does: 'escape' }), hand.part, hand.press({ does: 'escape' })]).toEqual([true, undefined, false]);
});

test('a series stays the selected one when others move it', () => {
  const hand = new Hand().click(new Hand().middle({ element: 'series', series: 2, point: 0 })), { series: [first, ...others] } = hand.shown.chart;
  hand.page = { shapes: [{ ...hand.shown, chart: { ...chart, series: [...others, first!] } }] };
  expect(hand.part).toEqual({ element: 'series', series: 1 });
  hand.page = { shapes: [{ ...hand.shown, chart: { ...chart, series: [first!, others[0]!] } }] };
  expect(hand.part).toBeUndefined();
});

test('a part that somebody else took away is not selected any more', () => {
  const hand = new Hand().click(new Hand().middle(LEGEND)), { legend: _, ...rest } = hand.shown.chart;
  hand.page = { shapes: [{ ...hand.shown, chart: rest }] };
  expect([hand.part, hand.pointer.grips(hand.page, hand.selection).grips.some(({ grip }) => grip.does === 'resize')]).toEqual([undefined, true]);
});
