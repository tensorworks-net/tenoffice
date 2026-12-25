import { expect, test } from 'vitest';
import type { Cell, CellPicture } from '../model.ts';
import { paintCells } from './cells.ts';
import { environment, leaves, wordsIn, workbookOf } from './testing.ts';

// A cell that is 40.5 points high, and a picture that is twice as high as it is wide.
const sized = { ...environment, images: () => ({ width: 50, height: 100 }) };
const paint = (cell: Cell, picture: Partial<CellPicture> = {}) => {
  const A1: Cell = { value: { error: '#VALUE!' }, picture: { media: 'cat.png', ...picture }, ...cell };
  return paintCells(workbookOf({ cells: { A1 }, rows: { 1: { height: 40.5, custom: true } } }), 0, { top: 0, left: 0, bottom: 0, right: 0 }, sized, { gridLines: false });
};
const boundsOf = (...input: Parameters<typeof paint>) => leaves(paint(...input)).flatMap((item) => (item.type === 'image' ? [item.bounds] : []))[0]!;

test('a picture in a cell is as large as fits, on the left and at the lower edge like a text', () => {
  expect(boundsOf({})).toEqual({ x: 0, y: 0, width: 20.25, height: 40.5 });
  expect(boundsOf({ format: { align: { horizontal: 'right' } } }).x).toBeCloseTo(boundsOf({}, { size: 'fill' }).width - 20.25);
  expect(boundsOf({ format: { align: { vertical: 'top' } } }, { size: { width: 10, height: 10 } }).y).toBe(0);
  expect(boundsOf({}, { size: { width: 10, height: 10 } }).y).toBe(30.5);
});

test('a picture in its own size is cut off at the edges of the cell', () => {
  const [group] = paint({}, { size: 'original' });
  expect(group).toMatchObject({ type: 'group', items: [{ bounds: { y: -59.5, width: 50, height: 100 } }] });
});

test('a formula that no longer gives the picture shows what it gives', () => {
  expect(wordsIn(paint({ formula: 'IF(FALSE,IMAGE("https://example.com/cat.png"),"none")', value: 'none' }))).toEqual(['none']);
  expect(wordsIn(paint({}))).toEqual([]);
});
