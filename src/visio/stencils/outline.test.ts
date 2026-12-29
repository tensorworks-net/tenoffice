import { describe, expect, test } from 'vitest';
import { geometryOf, Grid, spotsOf, stepsOf, stretched, type Units } from './outline.ts';

const units = (): Units => ({ fix: 'User.Fix', inch: 72, room: { Width: 0, Height: 0, isUsed: false } });
// 72 by 144 points, with a rim of 9 all around that stays so.
const plain = (): Grid => new Grid([72, 144], units(), stretched(72), stretched(144)), rimmed = (): Grid => new Grid([72, 144], units(), stretched(72, 9, 9), stretched(144, 9, 9));
const rows = (path: string, grid = plain()): unknown[] => Object.values(geometryOf(path, grid).rows).map(({ type, cells }) => [type, ...['X', 'Y'].map((name) => cells[name]!.formula ?? cells[name]!.value)]);

describe('the notation of outlines', () => {
  test('reads the commands that SVG has, from anywhere or from the last point', () => {
    expect(stepsOf('M10 10h20v5l-20 0z')).toEqual([['M', 10, 10], ['L', 30, 10], ['L', 30, 15], ['L', 10, 15], ['Z']]);
    expect(stepsOf('M0 0 10 10 20 0')).toEqual([['M', 0, 0], ['L', 10, 10], ['L', 20, 0]]);
    expect(stepsOf('M0 0A10 10 0 0 1 10 10').at(-1)!.slice(-2)).toEqual([10, 10]);
    expect(stepsOf('B0 0 10 20')).toHaveLength(5);
  });

  test('says what is wrong with one', () => {
    for (const wrong of ['M0', 'M0 0X5', 'B{Width} 0 5 5', 'M0 0C1 2 3 4']) expect(() => stepsOf(wrong)).toThrow(RangeError);
  });

  test('points may be formulas', () => { expect(spotsOf('0 5,{Width*0.5} 10')).toEqual([[0, 5], ['Width*0.5', 10]]); });
});

describe('as geometry', () => {
  test('all is a part of the size, from below', () => {
    expect(rows('M0 0L72 72L36 144Z')).toEqual([['RelMoveTo', 0, 1], ['RelLineTo', 1, 0.5], ['RelLineTo', 0.5, 0], ['RelLineTo', 0, 1]]);
  });

  test('but what is in the rim keeps its distance', () => {
    const grid = rimmed();
    expect(rows('M9 9L63 135', grid)).toEqual([['RelMoveTo', '0.125*User.Fix/Width', '1-0.125*User.Fix/Height'], ['RelLineTo', '1-0.125*User.Fix/Width', '0.125*User.Fix/Height']]);
    expect(grid.units.room).toEqual({ Width: 9, Height: 9, isUsed: true });
  });

  test('a circle alone is a row of its own, and a line or a fill alone says so', () => {
    expect(rows('O36 72 36 72')).toEqual([['Ellipse', 'Width*0.5', 'Height*0.5']]);
    expect(rows('O36 72 36 72M0 0L5 5').length).toBe(7);
    expect(['-M0 0L1 1', '+M0 0L1 1', 'M0 0L1 1'].map((path) => { const { cells } = geometryOf(path, plain()); return [cells!['NoFill']!.value, cells!['NoLine']!.value]; })).toEqual([[1, 0], [0, 1], [0, 0]]);
    expect(geometryOf('M0 0L1 1', plain(), 'User.On').cells!['NoShow']!.formula).toBe('NOT(User.On)');
  });

  test('a piece of a pie goes to its middle, one of a ring does not', () => {
    expect(Object.values(geometryOf('W36 72 36 0 0 {User.Share}', plain()).rows).map(({ type }) => type)).toEqual(['MoveTo', 'LineTo', 'EllipticalArcTo', 'LineTo']);
    expect(Object.values(geometryOf('W36 72 36 18 0 0.25', plain()).rows).map(({ type }) => type)).toEqual(['MoveTo', 'EllipticalArcTo', 'LineTo', 'EllipticalArcTo', 'LineTo']);
  });
});
