import { expect, test } from 'vitest';
import { NOWHERE, pathBounds, pointBounds, transformRect } from './bounds.ts';
import { transformPoint, type Matrix } from './scene.ts';

test('the outer bounds include all control points and skip close commands', () => {
  expect(pathBounds([['Z']])).toBe(NOWHERE);
  expect(pathBounds([['M', 2, 0], ['C', 1, 4, 0, 3, 1, 0], ['Z'], ['Q', -1, 5, 4, 0]])).toEqual({ x: -1, y: 0, width: 5, height: 5 });
});

test('transforming a rectangle agrees with transforming each corner under skew, reflection and projection', () => {
  const rect = { x: -4, y: 3, width: 10, height: 8 };
  for (const a of [-2, 0, 0.4]) for (const b of [3, -1, 0]) for (const c of [0, -1, 2]) for (const d of [-5, 1, 0]) {
    const matrix: Matrix = [a, b, c, d, 8, -1];
    const corners = [-4, 6].flatMap((x) => [3, 11].map((y) => transformPoint(matrix, x, y)));
    expect(transformRect(matrix, rect)).toEqual(pointBounds(corners));
    expect(transformRect(matrix, NOWHERE)).toBe(NOWHERE);
  }
});
