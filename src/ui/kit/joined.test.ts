import { expect, test } from 'vitest';
import { beside, type Box, hung, wayOf } from './joined.ts';

const WINDOW = { width: 1000, height: 800 }, box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });

test('a menu goes on from the edge of its button, and is square there', () => {
  const { left, top, corners, curves, square } = hung(box(100, 10, 36, 36), { width: 200, height: 300 }, WINDOW);
  expect([left, top]).toEqual([100, 46]);
  expect(corners).toEqual({ 'top-left': 0, 'top-right': 8, 'bottom-right': 8, 'bottom-left': 8 });
  expect(square).toEqual(['bottom-left', 'bottom-right']);
  expect(curves).toEqual([{ left: 136, top: 38, size: 8, around: 'top-right' }]);
});

test('or from the other one at the edge of the window, and above it where there is no room below', () => {
  const right = hung(box(950, 10, 36, 36), { width: 200, height: 300 }, WINDOW);
  expect(right.left).toBe(786);
  expect(right.corners).toMatchObject({ 'top-left': 8, 'top-right': 0 });
  expect(right.curves).toEqual([{ left: 942, top: 38, size: 8, around: 'top-left' }]);
  const up = hung(box(100, 760, 36, 36), { width: 200, height: 300 }, WINDOW);
  expect(up.top).toBe(460);
  expect(up.corners).toEqual({ 'top-left': 8, 'top-right': 8, 'bottom-right': 8, 'bottom-left': 0 });
  expect(up.square).toEqual(['top-left', 'top-right']);
  expect(up.curves).toEqual([{ left: 136, top: 760, size: 8, around: 'bottom-right' }]);
});

test('it is as wide as its button at least, and where it is hardly wider both get half of the room', () => {
  expect(hung(box(100, 10, 150, 36), { width: 120, height: 300 }, WINDOW)).toMatchObject({ width: 150, corners: { 'top-left': 0, 'top-right': 0 }, curves: [] });
  expect(hung(box(100, 10, 150, 36), { width: 160, height: 300 }, WINDOW)).toMatchObject({ corners: { 'top-right': 5 }, curves: [{ left: 250, top: 41, size: 5, around: 'top-right' }] });
});

test('what a row opens is beside it, the row halfway down', () => {
  const menu = box(100, 100, 200, 400), row = box(106, 250, 188, 36), { left, top, corners, curves, square, menuSquare } = beside(row, menu, { width: 180, height: 136 }, WINDOW);
  expect([left, top]).toEqual([294, 200]);
  expect(corners).toEqual({ 'top-left': 8, 'top-right': 8, 'bottom-right': 8, 'bottom-left': 8 });
  expect(curves).toEqual([{ left: 286, top: 242, size: 8, around: 'top-left' }, { left: 286, top: 286, size: 8, around: 'bottom-left' }]);
  expect([square, menuSquare]).toEqual([['top-right', 'bottom-right'], []]);
});

test('past the end of the menu, whose edge then curves into it, or level with that', () => {
  const menu = box(700, 100, 200, 200), row = box(706, 258, 188, 36), past = beside(row, menu, { width: 180, height: 136 }, WINDOW);
  expect([past.left, past.top]).toEqual([526, 208]); // on the left, where there is room
  expect(past.curves).toEqual([
    { left: 706, top: 250, size: 8, around: 'top-right' }, { left: 706, top: 294, size: 8, around: 'bottom-right' }, { left: 706, top: 300, size: 8, around: 'bottom-right', ofMenu: true },
  ]);
  expect([past.square, past.menuSquare]).toEqual([['top-left', 'bottom-left'], ['bottom-left']]);
  const level = beside(row, menu, { width: 180, height: 60 }, WINDOW); // it would end six pixels below the menu
  expect(level.top + 60).toBe(300);
  expect(level.corners['bottom-right']).toBe(0);
  expect(level.menuSquare).toEqual(['bottom-left']);
});

test('all rows of a menu open to one side, whether what they open is wide or not', () => {
  expect(wayOf(box(100, 0, 200, 0), WINDOW)).toBe('right');
  expect(wayOf(box(560, 0, 200, 0), WINDOW)).toBe('left'); // where a narrow one would fit on the right, but not a wide one
  expect(wayOf(box(10, 0, 200, 0), { width: 400, height: 800 })).toBe('right');
  expect(wayOf(box(300, 0, 200, 0), WINDOW, 'left')).toBe('left'); // for on its right is the menu that it is beside
  const menu = box(560, 100, 200, 400), row = box(566, 250, 188, 36);
  expect(beside(row, menu, { width: 100, height: 100 }, WINDOW).left).toBe(466);
  expect(beside(row, menu, { width: 100, height: 100 }, WINDOW, 'right').left).toBe(754);
  expect(beside(box(106, 250, 188, 36), box(100, 100, 200, 400), { width: 180, height: 100 }, WINDOW, 'left').left).toBe(294); // it does not fit there
});

test('on a phone it lies over the menu, and is by itself', () => {
  expect(beside(box(16, 200, 300, 36), box(10, 100, 312, 400), { width: 200, height: 100 }, { width: 390, height: 780 })).toMatchObject({ curves: [], square: [], menuSquare: [] });
});
