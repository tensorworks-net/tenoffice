import { expect, test } from 'vitest';
import { filterPixels } from './filters.ts';
import type { ImageFilter } from './scene.ts';

const filtered = (pixel: number[], ...filters: ImageFilter[]): number[] => {
  const pixels = Uint8ClampedArray.from(pixel);
  filterPixels(pixels, filters);
  return [...pixels];
};

test('gray keeps the lightness and the transparency', () => {
  expect(filtered([255, 0, 0, 100], { type: 'grayscale' })).toEqual([76, 76, 76, 100]);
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

test('one color becomes another, and transparent if that is', () => {
  const recolor: ImageFilter = { type: 'recolor', from: [255, 255, 255, 1], to: [0, 0, 0, 0] };
  expect(filtered([252, 255, 250, 255], recolor)).toEqual([0, 0, 0, 0]);
  expect(filtered([200, 255, 250, 255], recolor)).toEqual([200, 255, 250, 255]);
});
