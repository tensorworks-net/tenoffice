import { expect, test } from 'vitest';
import type { TextBody } from '../../drawing/model.ts';
import type { ParagraphProps } from '../../text/properties.ts';
import { oldBody, ownMargins, readPlace, writePlace } from './text-place.ts';

const LEFT = 1, CENTER = 2, RIGHT = 3, JUSTIFY = 4, TOP = 1, BOTTOM = 3;
const flags = (across: number, down: number): number => (across << 1) | (down << 4);

// As in Excel's own conversions of its old files.
test.each<[name: string, across: number, down: number, turn: number, align: ParagraphProps['align'], anchor: TextBody['anchor']]>([
  ['lying', RIGHT, BOTTOM, 0, 'right', 'bottom'], ['lying, at the left', LEFT, TOP, 0, undefined, 'top'],
  ['going up, from the bottom', LEFT, BOTTOM, 2, undefined, 'top'], ['going up, from the top', RIGHT, TOP, 2, 'right', 'bottom'],
  ['going down, from the top', LEFT, TOP, 3, undefined, 'bottom'], ['going down, to the bottom', RIGHT, BOTTOM, 3, 'right', 'top'],
  ['letters below one another', RIGHT, TOP, 1, undefined, 'bottom'],
])('text %s', (_, across, down, turn, align, anchor) => {
  const place = readPlace(flags(across, down), turn);
  expect([place.align, place.body.anchor]).toEqual([align, anchor]);
  expect(writePlace(place.align, place.body)).toEqual({ flags: flags(across, down), turn });
});

test('lines that go up and are justified are in the middle from side to side', () => {
  expect(readPlace(flags(JUSTIFY, JUSTIFY), 2)).toEqual({ align: 'justify', body: { anchor: 'center', direction: 'rotated270' } });
});

test('text keeps a distance only from the sides that it is at', () => {
  expect(ownMargins(flags(LEFT, TOP), 0)).toEqual({ insetLeft: 2.16, insetTop: 1.8, insetRight: 0, insetBottom: 0 });
  expect(ownMargins(flags(LEFT, TOP), 0, 14)).toEqual({ insetLeft: 2.88, insetTop: 2.16, insetRight: 0, insetBottom: 0 });
  expect(ownMargins(flags(CENTER, BOTTOM), 0)).toEqual({ insetLeft: 2.16, insetTop: 0, insetRight: 2.16, insetBottom: 1.8 });
  expect(ownMargins(flags(RIGHT, TOP), 1)).toEqual({ insetLeft: 0, insetTop: 0, insetRight: 2.16, insetBottom: 0 });
});

test('what texts of old files are like, and that a box as large as its text breaks no line', () => {
  expect(oldBody()).toEqual({ upright: true, verticalOverflow: 'clip' });
  expect(oldBody({ wrap: true, upright: false })).toMatchObject({ wrap: true, upright: false });
  expect(oldBody({ wrap: true, fit: { type: 'shape' } })).toMatchObject({ wrap: false, fit: { type: 'shape' } });
});
