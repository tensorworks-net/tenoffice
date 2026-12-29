import { expect, test } from 'vitest';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import type { PathData } from '../../core/paint/scene.ts';
import { headAt, HEAD_NUMBERS, headOf, type Head } from './heads.ts';
import { penStroke } from './freehand.ts';
import { hatched, loops, seedOf, strokes } from './sketch.ts';

const BOX: PathData = [['M', 0, 0], ['L', 120, 0], ['L', 120, 60], ['L', 0, 60], ['Z']], hand = { roughness: 1, seed: 7, unit: 0.75 };
const count = (path: PathData, letter: string): number => path.filter(([one]) => one === letter).length, wide = (path: PathData): number => outlineBounds(path).width;

test('a line is drawn twice, and near to where it should be', () => {
  const drawn = strokes(BOX, hand), { x, y, width, height } = outlineBounds(drawn);
  expect(count(drawn, 'M')).toBe(8);
  for (const [is, should] of [[x, 0], [y, 0], [width, 120], [height, 60]] as const) expect(Math.abs(is - should)).toBeLessThan(5);
  expect(strokes(BOX, { ...hand, roughness: 0 })).toBe(BOX);
});

test('the same seed draws the same, and another one something else', () => {
  expect(strokes(BOX, hand)).toEqual(strokes(BOX, { ...hand }));
  expect(strokes(BOX, { ...hand, seed: 8 })).not.toEqual(strokes(BOX, hand));
  expect(seedOf('a')).not.toBe(seedOf('b'));
});

test('a shape that is made a little larger does not tremble', () => {
  const ends = (path: PathData): readonly (readonly [number, number])[] => path.map((piece) => piece.slice(-2) as unknown as readonly [number, number]), before = ends(strokes(BOX, hand)), after = ends(strokes([['M', 0, 0], ['L', 121, 0], ['L', 121, 60], ['L', 0, 60], ['Z']], hand));
  expect(after).toHaveLength(before.length);
  for (const [i, [x, y]] of after.entries()) { expect(Math.abs(x - before[i]![0])).toBeLessThan(1.5); expect(Math.abs(y - before[i]![1])).toBeLessThan(0.5); }
});

test('hatching stays inside, and leaves out holes', () => {
  const ruler = { ...hand, roughness: 0 }, lines = hatched(BOX, { gap: 6, angle: 0 }, ruler), { x, width } = outlineBounds(lines);
  expect(count(lines, 'M')).toBe(9);
  expect([x, width]).toEqual([0, 120]);
  expect(count(hatched([...BOX, ['M', 40, 0], ['L', 80, 0], ['L', 80, 60], ['L', 40, 60], ['Z']], { gap: 6, angle: 0 }, ruler), 'M')).toBe(18);
  expect(hatched([['M', 0, 0], ['L', 1e9, 0], ['L', 1e9, 1e9], ['Z']], { gap: 0.001, angle: 45 }, hand).length).toBeLessThan(50_000);
  expect(hatched([], { gap: 6, angle: 0 }, hand)).toEqual([]);
});

test('what leads back to its beginning has an inside', () => {
  const line: PathData = [['M', 0, 0], ['L', 50, 0], ['L', 50, 50], ['L', 2, 2]];
  expect(loops(line, 6)).not.toEqual([]);
  expect(loops(line, 1)).toEqual([]);
});

test('a stroke of a pen is wider where it was pressed', () => {
  const points = [[0, 0], [40, 0], [80, 0]] as const, across = (pressures?: readonly number[]): number => outlineBounds(penStroke(points, 2, pressures)).height;
  expect(across([1, 1, 1])).toBeGreaterThan(across([0.2, 0.2, 0.2]) * 1.5);
  expect(across()).toBeGreaterThan(1);
  expect(wide(penStroke([[5, 5]], 2))).toBeGreaterThan(1);
  expect(penStroke([], 2)).toEqual([]);
});

test('every head has a number of its own, and something to be seen', () => {
  const heads = Object.keys(HEAD_NUMBERS) as Head[];
  for (const head of heads) {
    expect(headOf(HEAD_NUMBERS[head]), head).toBe(head);
    const parts = headAt(head, [['M', 0, 0], ['L', 100, 0]], 0.75, 1.5);
    expect(parts.length, head).toBeGreaterThan(0);
    for (const { path } of parts) { const { x, width } = outlineBounds(path); expect(x, head).toBeGreaterThan(-12); expect(x + width, head).toBeLessThan(40); } // where the line begins
  }
});
