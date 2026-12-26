import { expect, test } from 'vitest';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import type { Fonts } from '../../../core/fonts/fonts.ts';
import { DOT } from '../sizes.ts';
import { inDots } from './in-dots.ts';

const calibri: Fonts = { ...fixedFonts(), width: (text, { size }) => text.length * size * 0.5068 }, font = { family: 'Calibri', size: 10 };

test('each letter takes whole dots, in a size of whole dots', () => { // 83 of them, and letters 42.06
  expect(inDots(calibri, 1).width('ab', font)).toBeCloseTo(2 * 42 * DOT);
  expect(inDots(calibri, 0.5).width('ab', font)).toBeCloseTo((2 * 21 * DOT) / 0.5);
  expect(inDots(calibri, 1).width('', font)).toBe(0);
});

test('letters that are joined are measured together', () => {
  expect(inDots(calibri, 1).width('سلام', font)).toBe(calibri.width('سلام', font));
});

test('all else is what the fonts say', () => {
  const fonts = inDots(calibri, 1);
  expect(fonts.metrics(font)).toEqual(calibri.metrics(font));
  expect(fonts.resolve('Calibri')).toBe(calibri.resolve('Calibri'));
  expect(fonts.shape).toBe(calibri.shape);
});
