// What fingers do on a slide.
import { expect, test } from 'vitest';
import { shape, textBox } from '../../core/drawing/edit/index.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { painters } from '../../core/drawing/paint/testing.ts';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { createPresentation } from '../create.ts';
import { caretAt, type SlideEnvironment } from '../layout/index.ts';
import { sheetAt } from '../resolve/index.ts';
import { Person } from './testing.ts';

const environment: SlideEnvironment = { fonts: fixedFonts(), ...painters, presets: await loadPresets() };
const blank = createPresentation(), layout = Object.keys(blank.layouts).find((id) => blank.layouts[id]!.name === 'Blank')!;
const box = (id: string, x: number, y: number, text = ''): Shape => ({ ...textBox({ x, y, width: 200, height: 50 }, text), id });
const filled = (id: string, x: number, y: number): Shape => ({ ...shape('rect', { x, y, width: 200, height: 100 }, { fill: { type: 'solid', color: { rgb: 'FF0000' } } }), id });
const at = (...shapes: Drawing[]): Person => new Person({ ...blank, slides: [{ id: '256', layout, shapes }] }, environment);
const frame = (me: Person, index = 0) => me.document.slides[0]!.shapes[index]!.frame!;

function letter({ document }: Person, index: number, offset: number): Point {
  const { from, to } = caretAt(sheetAt(document, ['slides', 0])!, { path: ['slides', 0, 'shapes', index, 'text'], offset }, environment)!;
  return [(from[0] + to[0]) / 2 + 0.5, (from[1] + to[1]) / 2];
}

test('only what is selected goes along with a finger, everything else scrolls', () => {
  const me = at(filled('2', 100, 100), filled('3', 400, 100));
  expect(me.finger([[150, 150], [250, 150]])).toBe(false);
  expect([me.selected, frame(me).x]).toEqual(['', 100]);
  me.finger([[150, 150]]);
  expect(me.selected).toBe('0');
  expect(me.finger([[450, 150], [450, 300]])).toBe(false);
  expect(me.finger([[150, 150], [250, 170]])).toBe(true);
  expect(frame(me)).toMatchObject({ x: 200, y: 120 });
  expect(me.finger([[610, 330], [650, 400]])).toBe(false); // beside all
  me.finger([[700, 450]]);
  expect(me.selected).toBe('');
});

test('a corner is taken from further away than with a mouse', () => {
  const me = at(filled('2', 100, 100));
  me.finger([[150, 150]]);
  expect(me.finger([[311, 209], [361, 239]])).toBe(true);
  expect(frame(me)).toMatchObject({ width: 250, height: 130 });
});

test('the first tap takes a shape, the next goes into its text, and there a finger scrolls', () => {
  const me = at(box('2', 100, 100, 'one two three'));
  me.finger([letter(me, 0, 5)]);
  expect([me.selected, me.commands.field(me.document, me.selection)]).toMatchObject(['0', { quiet: true }]);
  me.finger([letter(me, 0, 5)]);
  expect(me.selected).toBe('0: 5');
  expect(me.commands.field(me.document, me.selection)).not.toHaveProperty('quiet');
  expect(me.finger([letter(me, 0, 5), letter(me, 0, 9)])).toBe(false);
  me.finger([letter(me, 0, 5)], 'tap', 2);
  expect(me.selected).toBe('0: 4-8');
});

test('a finger that is held takes a word and goes on from there, but a shape that was not selected as a whole', () => {
  const me = at(box('2', 100, 100, 'one two three'));
  me.finger([letter(me, 0, 5), [letter(me, 0, 5)[0], 300]], 'hold');
  expect([me.selected, Math.round(frame(me).y)]).toEqual(['0', 100 + Math.round(300 - letter(at(box('2', 100, 100, 'one two three')), 0, 5)[1])]);
  me.finger([letter(me, 0, 5)], 'hold');
  expect(me.selected).toBe('0: 4-8');
  me.finger([letter(me, 0, 5)], 'hold'); // within what is selected: for its menu
  expect(me.selected).toBe('0: 4-8');
  me.finger([letter(me, 0, 1), letter(me, 0, 6)], 'hold');
  expect(me.selected).toBe('0: 0-8');
});

test('selected text has a knob at each end, for fingers', () => {
  const me = at(box('2', 100, 100, 'one two three'));
  me.finger([letter(me, 0, 5)]);
  me.finger([letter(me, 0, 5)], 'hold');
  const knob = (offset: number): Point => { const { to } = caretAt(sheetAt(me.document, ['slides', 0])!, { path: ['slides', 0, 'shapes', 0, 'text'], offset }, environment)!; return [to[0], to[1] + 7]; };
  const by = letter(me, 0, 13)[0] - letter(me, 0, 8)[0], [x, y] = knob(7);
  expect(me.finger([[x, y], [x + by, y]])).toBe(true);
  expect(me.selected).toBe('0: 4-13');
  expect(me.finger([knob(4), [knob(0)[0], knob(0)[1]]])).toBe(true);
  expect(me.selected).toBe('0: 13-0');
});

test('two fingers size, turn and move what is selected', () => {
  const me = at(filled('2', 100, 100));
  expect(me.pinch([[150, 150], [250, 150]], [[100, 150], [300, 150]])).toBe(false); // for the page
  me.finger([[150, 150]]);
  let seen = 0;
  expect(me.pinch([[150, 150], [250, 150]], [[120, 170], [320, 170]], () => { seen = me.shown.slides[0]!.shapes[0]!.frame!.width; })).toBe(true);
  expect(seen).toBe(400);
  expect(frame(me)).toMatchObject({ x: 20, y: 70, width: 400, height: 200 });
  me.pinch([[150, 150], [250, 150]], [[200, 100], [200, 200]]);
  expect(frame(me)).toMatchObject({ rotation: 90, width: 400, height: 200 });
  expect(me.pinch([[600, 450], [700, 450]], [[600, 450], [800, 450]])).toBe(false);
});

test('while something is dragged a second finger calls it off', () => {
  const me = at(filled('2', 100, 100));
  me.finger([[150, 150]]);
  const release = me.hold([[150, 150], [250, 250]], { touch: 'drag' });
  expect(me.shown.slides[0]!.shapes[0]!.frame!.x).toBe(200);
  me.done(me.commands.cancel(me.document, me.selection));
  expect(me.shown.slides[0]!.shapes[0]!.frame!.x).toBe(100);
  release();
  expect(frame(me).x).toBe(100);
});
