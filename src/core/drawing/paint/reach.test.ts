import { expect, test } from 'vitest';
import { OFFICE_THEME } from '../office-theme.ts';
import type { Drawing, Shadow } from '../model.ts';
import { reachOf } from './reach.ts';

const EMU = 12700, color = { rgb: '000000' }, NO_LINE = { fill: { type: 'none' } };
const shape = (cx: number, cy: number, look: object, rotation = 0) => ({ type: 'shape', id: '1', frame: { x: 5, y: 5, width: cx / EMU, height: cy / EMU, ...(rotation && { rotation }) }, line: NO_LINE, ...look }) as unknown as Drawing;
const shadow = (blur: number, distance: number, direction: number, rest: Partial<Shadow> = {}) => ({ effects: { outerShadow: { color, blur: blur / EMU, distance: distance / EMU, direction, align: 'tl', ...rest } } });
const inPixels = (drawing: Drawing) => { const { left, top, right, bottom } = reachOf(drawing, OFFICE_THEME)!; return [left, top, right, bottom].map((side) => Math.round(side / 0.75)); };

// What Word wrote for them, in pixels. It is not said how, and its last pixel is not always there.
test.each([
  ['the same on all sides', shape(1828800, 1371600, shadow(190500, 0, 0)), [20, 20, 20, 20]],
  ['below, wider than high', shape(1447800, 307975, { ...shadow(50800, 38100, 90), line: { width: 0.75, fill: { type: 'solid', color } } }), [6, 2, 8, 12]],
  ['away to the right', shape(1435100, 1413510, { ...shadow(114300, 203200, 45), line: { width: 2, fill: { type: 'solid', color } } }), [0, 0, 29, 30]],
  ['a glow around a line', shape(1435100, 1413510, { effects: { glow: { radius: 8, color } }, line: { width: 2, fill: { type: 'solid', color } } }), [12, 12, 13, 14]],
])('the room for a shadow: %s', (_, drawing, word) => {
  inPixels(drawing).forEach((side, i) => expect(Math.abs(side - word[i]!), `side ${i}: ${side} and ${word[i]}`).toBeLessThanOrEqual(1));
});

test('a reflection is below, as high as the part of the shape that it shows', () => {
  const reflection = { blur: 1, distance: 0.4, direction: 90, scaleY: -1, align: 'bl', startAt: 0, endAt: 0.28, startOpacity: 0.38, endOpacity: 0 };
  expect(inPixels(shape(1828800, 1371600, { effects: { reflection } }))).toEqual([2, 0, 3, 44]); // Word: 2, 0, 2, 44
});

test('effects of the theme count, and what is turned needs the box around it', () => {
  const effects = [{}, shadow(50800, 0, 0).effects, {}];
  expect(reachOf(shape(EMU, EMU, { style: { effect: { index: 2 } } }), { ...OFFICE_THEME, effects })).toMatchObject({ left: 4.5 });
  expect(reachOf(shape(100 * EMU, 20 * EMU, {}, 90), OFFICE_THEME)).toEqual({ left: expect.closeTo(-40), right: expect.closeTo(-40), top: expect.closeTo(40), bottom: expect.closeTo(40) });
  expect(reachOf(shape(EMU, EMU, {}), OFFICE_THEME)).toBeUndefined();
});
