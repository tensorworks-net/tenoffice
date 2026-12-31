import { expect, test } from 'vitest';
import { filterPixels } from './filters.ts';
import type { ImageFilter } from './scene.ts';

const filtered = (pixel: number[], ...filters: ImageFilter[]): number[] => {
  const pixels = Uint8ClampedArray.from(pixel);
  filterPixels(pixels, filters);
  return [...pixels];
};

test('gray keeps the lightness and the transparency', () => {
  expect(filtered([255, 0, 0, 100], { type: 'grayscale' })).toEqual([54, 54, 54, 100]);
});

test('black and white is decided by the lightness', () => {
  expect(filtered([120, 120, 120, 255], { type: 'threshold', at: 0.5 }).slice(0, 3)).toEqual([0, 0, 0]);
  expect(filtered([130, 130, 130, 255], { type: 'threshold', at: 0.5 }).slice(0, 3)).toEqual([255, 255, 255]);
});

test('a duotone runs from the dark color to the light one', () => {
  const duotone: ImageFilter = { type: 'duotone', dark: [10, 20, 30, 1], light: [110, 220, 130, 1] };
  expect(filtered([0, 0, 0, 255], duotone).slice(0, 3)).toEqual([10, 20, 30]);
  expect(filtered([255, 255, 255, 255], duotone).slice(0, 3)).toEqual([110, 220, 130]);
});

test('no contrast is gray, full contrast black and white', () => {
  expect(filtered([10, 200, 90, 255], { type: 'luminance', brightness: 0, contrast: -1 }).slice(0, 3)).toEqual([128, 128, 128]);
  expect(filtered([10, 200, 90, 255], { type: 'luminance', brightness: 0, contrast: 1 }).slice(0, 3)).toEqual([0, 255, 0]);
});

test('a washed out picture is pale, but its black is not white', () => {
  const pale = (level: number, brightness = 0.7, contrast = -brightness): number => filtered([level, level, level, 255], { type: 'luminance', brightness, contrast })[0]!;
  expect([pale(0), pale(255)]).toEqual([205, 255]);
  expect([pale(56, 0.72, -0.48), pale(104, 0.72, -0.48), pale(24, 0.2), pale(152, 0.2)]).toEqual([230, 255, 91, 193]); // as PowerPoint has it, give or take 3
  expect(filtered([255, 100, 0, 255], { type: 'luminance', brightness: -1, contrast: 0 }).slice(0, 3)).toEqual([0, 0, 0]);
});

test('a three by three median sees previously corrected pixels and leaves opacity alone', () => {
  const pixels = Uint8Array.from({ length: 64 }, (_, i) => i % 4 === 3 ? i : (i >> 2) * 101);
  const expected = [148, 148, 195, 94, 148, 148, 141, 195, 141, 141, 141, 141, 141, 141, 141, 235];
  filterPixels(pixels, [{ type: 'median' }], 4);
  expect([...pixels]).toEqual(expected.flatMap((v, i) => [v, v, v, i * 4 + 3]));
});

test('convolution mirrors the borders and truncates each pass, even on an unaligned view', () => {
  const size = 7, length = size * size * 4;
  for (const kernel of [[21, 17, 10, 4, 1], [-1, -2, -6, 21, -6, -2, -1], [1, 1, 1, 1], [0.25, 0.5, 0.25], [300, 81, -20]]) {
    const divisor = kernel.reduce((sum, weight) => sum + weight, 0);
    const reflect = (n: number) => n < 0 ? -n : n >= size ? 2 * (size - 1) - n : n;
    const shifted = (n: number, by: number) => reflect(n + by - Math.floor(kernel.length / 2));
    for (const offset of [0, 3]) {
      const pixels = Uint8Array.from({ length: offset + length }, (_, i) => i * 127 + (i >> 2) * 53).subarray(offset);
      let expected = Uint8ClampedArray.from(pixels);
      for (const horizontal of [true, false]) {
        expected = expected.map((_, i) => {
          const x = (i >> 2) % size, y = Math.floor(i / (4 * size));
          return Math.floor(kernel.reduce((sum, weight, j) => {
            const at = horizontal ? y * size + shifted(x, j) : shifted(y, 2 * Math.floor(kernel.length / 2) - j) * size + x;
            return sum + weight * expected[at * 4 + i % 4]!;
          }, 0) / divisor);
        });
      }
      filterPixels(pixels, [{ type: 'convolve', kernel }], size);
      expect([...pixels]).toEqual([...expected]);
    }
  }
});

test('an image smaller than a kernel in either direction stays untouched', () => {
  const pixels = Uint8Array.from({ length: 4 * 10 * 9 }, (_, i) => i * 119), before = pixels.slice();
  for (const width of [9, 10]) {
    filterPixels(pixels, [{ type: 'convolve', kernel: Array.from({ length: 10 }, () => 1) }], width);
    expect(pixels).toEqual(before);
  }
});

test('one color becomes another, and transparent if that is', () => {
  const recolor: ImageFilter = { type: 'recolor', from: [255, 255, 255, 1], to: [0, 0, 0, 0] };
  expect(filtered([252, 255, 250, 255], recolor)).toEqual([0, 0, 0, 0]);
  expect(filtered([200, 255, 250, 255], recolor)).toEqual([200, 255, 250, 255]);
});
