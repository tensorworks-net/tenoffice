import { expect, test } from 'vitest';
import { rangeName } from '../../sheets/refs.ts';
import { createWorkbook } from '../../sheets/create.ts';
import { select } from '../../sheets/edit/selection.ts';
import { nameOf, namesToGoTo, placeNamed } from './names.ts';

const book = createWorkbook({
  sheets: [{ name: 'Plan', rows: [[1, 2], [3, 4]] }, { name: 'My data', cells: { B2: { table: 'Orders', columns: ['A', 'B'], rows: [[1, 2]] } } }],
  names: { Rate: 'Plan!$B$2', Tax: '0.2' },
});
const place = (text: string, index = 0) => { const found = placeNamed(book, index, text); return found && [found.sheet, found.ranges.map(rangeName).join(' ')]; };

test('goes to cells, ranges, other sheets, names and tables', () => {
  expect(place('b5')).toEqual([0, 'B5']);
  expect(place('B2:C9')).toEqual([0, 'B2:C9']);
  expect(place('A1, C3:D4')).toEqual([0, 'A1 C3:D4']);
  expect(place('Plan!C3', 1)).toEqual([0, 'C3']);
  expect(place("'My data'!A1")).toEqual([1, 'A1']);
  expect(place('rate', 1)).toEqual([0, 'B2']);
  expect(place('orders')).toEqual([1, 'B2:C3']);
  expect(place('A:A')?.[0]).toBe(0);
});

test('and not to what are no cells', () => {
  expect(place('Tax')).toBeUndefined();
  expect(place('Nowhere!A1')).toBeUndefined();
  expect(place('New name')).toBeUndefined();
});

test('lists the names that lead somewhere', () => {
  expect(namesToGoTo(book, 0).map(({ name }) => name)).toEqual(['Orders', 'Rate']);
});

test('says what the selected cells are called', () => {
  expect(nameOf(book, select(0, 'B2'))).toBe('Rate');
  expect(nameOf(book, select(0, 'A1:B2'))).toBe('A1');
  expect(nameOf(book, select(1, 'B2:C3'))).toBe('Orders');
});
