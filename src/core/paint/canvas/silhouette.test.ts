import { expect, test } from 'vitest';
import { expandMask } from './silhouette.ts';

test('spreading a silhouette agrees with a disk around every visible pixel, including isolated dots', () => {
  for (const [width, height] of [[1, 6], [5, 2], [13, 11], [17, 9]] as const) {
    for (const invert of [false, true]) for (const radius of [0, 0.5, 1, 1.5, 2, Math.sqrt(18), 5.25, 200]) {
      const pixels = width * height, data = new Uint8ClampedArray(4 * pixels);
      const ink: [number, number][] = [];
      for (let i = 0; i < pixels; i++) {
        const value = (i * 17 + i * i) % 49;
        data[4 * i + 3] = value;
        if ((value > 35) !== invert) ink.push([i % width, Math.floor(i / width)]);
      }
      const expected = Array.from({ length: pixels }, (_, i) =>
        ink.some(([x, y]) => (i % width - x) ** 2 + (Math.floor(i / width) - y) ** 2 <= radius ** 2) ? 255 : 0);
      expandMask({ data, width, height }, radius, 35, invert);
      expect(Array.from(data.filter((_, i) => i % 4 === 3))).toEqual(expected);
    }
  }
});

test('a wide radius cannot draw a halo where nothing is painted', () => {
  const data = new Uint8ClampedArray(4 * 100);
  expandMask({ data, width: 100, height: 1 }, 400, 0, false);
  expect(data.some(Boolean)).toBe(false);
});
