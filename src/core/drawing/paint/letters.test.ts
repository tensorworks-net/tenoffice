// How large the effects of letters are, as measured in pictures of PowerPoint 2021.
import { expect, test } from 'vitest';
import type { Effect } from '../../paint/scene.ts';
import type { Effects } from '../model.ts';
import { OFFICE_THEME } from '../office-theme.ts';
import type { PaintEnvironment } from './environment.ts';
import { letterLook } from './letters.ts';

const environment = { colors: { theme: OFFICE_THEME.colors }, theme: OFFICE_THEME } as unknown as PaintEnvironment, color = { rgb: 'FF0000' };
const place = { x: 0, y: 10, width: 50, height: 30 }, line = { baseline: 40, bottom: 50 };
const madeOf = (effects: Effects, size?: number, at: typeof line | undefined = line): Effect => {
  const made = letterLook({ effects }, undefined, environment, size).effects;
  return (typeof made === 'function' ? made(place, at) : made ?? [])[0]!;
};

test('the shadow of large letters is larger, but not that of bent ones or of those in a Word document', () => {
  const shadow = { outerShadow: { color, blur: 0, distance: 8, direction: 0 } }, far = (...how: [number?, undefined?]): number => (madeOf(shadow, ...how) as { dx: number }).dx;
  expect([24, 72].map((size) => far(size))).toEqual([4, 8]);
  expect((letterLook({ effects: shadow }, undefined, environment, 24).effects as (at: typeof place) => readonly Effect[])(place)).toMatchObject([{ dx: 8 }]);
  expect(far()).toBe(8);
});

test('what falls into letters is smaller still', () => expect(madeOf({ innerShadow: { color, blur: 0, distance: 4, direction: 0 } }, 72)).toMatchObject({ dx: -2.56 }));

test('a shadow that is turned over stands on the bottom of the line', () => {
  expect(madeOf({ outerShadow: { color, blur: 0, distance: 0, direction: 0, scaleY: -1, align: 'bl' } }, 24)).toMatchObject({ transform: [1, 0, 0, -1, 0, 100] });
});

test('a reflection begins at the baseline, fades over the size of the letters, and is paler further away', () => {
  const reflection = { blur: 0, distance: 4, direction: 90, startOpacity: 1, startAt: 0, endOpacity: 0, endAt: 1, fadeDirection: 90, scaleY: -1, align: 'bl', rotateWithShape: false } as const;
  expect(madeOf({ reflection }, 36)).toMatchObject({
    transform: [1, 0, 0, -1, 0, 88].map((value) => expect.closeTo(value)), // 4 points are 8 with letters of 36
    from: 40, to: expect.closeTo(40 - 0.97 * 36), startOpacity: 0.9, endOpacity: 0,
  });
});
