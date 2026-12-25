import { expect, test } from 'vitest';
import type { CellAlign, CellFormat, CellValue } from '../model.ts';
import { paintCells } from './cells.ts';
import { environment, leaves, round, type SheetInput, textsIn, wordsIn, workbookOf } from './testing.ts';

const COLUMN = 50.29, LETTER = 5.5;

const paint = (value: CellValue, format: CellFormat, input: SheetInput = {}) =>
  paintCells(workbookOf({ ...input, cells: { ...input.cells, A1: { value, format } } }), 0, { top: 0, left: 0, bottom: 0, right: 0 }, environment, { gridLines: false });
const aligned = (value: CellValue, align: CellAlign, input?: SheetInput) => textsIn(paint(value, { align }, input));

test('sides, and indents from them', () => {
  const x = (value: CellValue, align: CellAlign): number => aligned(value, align)[0]!.x, width = 2 * LETTER;
  const left = x('ab', {}), right = x(12, {});
  expect(left).toBeLessThan(3);
  expect(right + width).toBeGreaterThan(COLUMN - 4);
  expect(x(12, { horizontal: 'left' })).toBe(left);
  expect(x('ab', { horizontal: 'right' })).toBe(right);
  expect(x('ab', { horizontal: 'center' })).toBeCloseTo((left + right) / 2, 0);
  expect(x('ab', { horizontal: 'left', indent: 2 }) - left).toBeCloseTo(right - x('ab', { horizontal: 'right', indent: 2 }));
  expect(x('ab', { horizontal: 'left', indent: 2 })).toBeGreaterThan(left + 10);
  expect(x(true, {})).toBeCloseTo((COLUMN - 4 * LETTER) / 2, 0);
});

test('top, center and bottom', () => {
  const y = (vertical: CellAlign['vertical']): number => aligned('a', { ...(vertical && { vertical }) }, { rows: { 1: { height: 60 } } })[0]!.y;
  expect(y(undefined)).toBe(y('bottom'));
  expect(y('center')).toBeCloseTo((y('top') + y('bottom')) / 2, 0);
  expect(y('bottom') - y('top')).toBeCloseTo(60 - 12.75, 0);
});

test('shrunk to fit: smaller, and no wider than the cell', () => {
  const [text] = leaves(paint('x'.repeat(20), { align: { shrink: true } }));
  const { matrix: [scale] } = text!, size = text!.type === 'text' ? text!.font.size * scale : 0;
  expect(20 * size / 2).toBeLessThanOrEqual(COLUMN);
  expect(20 * size / 2).toBeGreaterThan(COLUMN - 8);
});

test('repeated as often as it fits', () => {
  expect(wordsIn(paint('ab', { align: { horizontal: 'fill' } })).join('')).toBe('abababab');
});

test('what a format repeats fills the cell, and stays apart from the rest', () => {
  const texts = textsIn(paint(5, { number: '"$"* 0' }));
  expect(texts[0]).toMatchObject({ text: '$' });
  expect(texts[0]!.x).toBeLessThan(3);
  expect(texts.at(-1)!.text).toMatch(/5$/);
  expect(textsIn(paint(5, { number: '0*-' })).map(({ text }) => text).join('')).toMatch(/^5-+$/);
});

test('text turned upwards runs up the cell', () => {
  const [item] = leaves(paint('abc', { align: { rotation: 90 } }, { rows: { 1: { height: 60 } } }));
  expect(item!.matrix.slice(0, 4).map(round)).toEqual([0, -1, 1, 0]);
});

test('letters one below the other', () => {
  const texts = aligned('abc', { rotation: 'stacked' }, { rows: { 1: { height: 60 } } });
  expect(texts.map(({ text }) => text)).toEqual(['a', 'b', 'c']);
  expect(texts[1]!.y - texts[0]!.y).toBeGreaterThan(10);
  expect(texts[1]!.x).toBe(texts[0]!.x);
});

test('text that is read from right to left begins on the right', () => {
  expect(aligned('\u05d0\u05d1', {})[0]!.x).toBeGreaterThan(COLUMN / 2);
  expect(aligned('\u05d0\u05d1', { readingOrder: 'ltr' })[0]!.x).toBeLessThan(5);
});

test('rich text keeps its parts, wrapped or not', () => {
  const rich = { blocks: [{ type: 'paragraph' as const, props: {}, content: [{ text: 'one ', props: {} }, { text: 'two', props: { bold: true } }] }] };
  expect(wordsIn(paint(rich, {})).join('')).toBe('one two');
  const words = [{ text: 'one two ', props: {} }, { text: 'three', props: { bold: true } }];
  const wrapped = textsIn(paint({ blocks: [{ ...rich.blocks[0]!, content: words }] }, { align: { wrap: true } }, { rows: { 1: { height: 40 } } }));
  expect(new Set(wrapped.map(({ y }) => y)).size).toBe(2);
});
