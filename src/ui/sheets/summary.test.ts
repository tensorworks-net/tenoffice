import { expect, test } from 'vitest';
import { createWorkbook } from '../../sheets/create.ts';
import { select } from '../../sheets/edit/selection.ts';
import { Calculation } from '../../sheets/formula/calculation.ts';
import { inWords, summaryOf } from './summary.ts';

const book = createWorkbook({ sheets: [{ name: 'A', rows: [['Item', 'Price'], ['Tea', { value: 0.1, format: { number: '"$"0.00' } }], ['Milk', 0.2], [null, { formula: 'B2+B3' }]] }] });
const cells = new Calculation(book);
await cells.finish();
const of = (ranges: string) => summaryOf(book, { ...select(0, 'A1'), ranges }, cells);

test('adds what is in the cells, with the results of formulas', () => {
  expect(of('A1:B4')).toMatchObject({ count: 7, numbers: 3, least: 0.1, code: '"$"0.00' });
  expect(inWords(of('B2:B4')!.sum, 'General')).toBe('0.6');
  expect(inWords(of('B2:B4')!.sum, '"$"0.00')).toBe('$0.60');
});

test('counts a cell once if it is selected twice, and nothing where nothing is', () => {
  expect(of('B2:B3 B3:B4')).toMatchObject({ count: 3 });
  expect(of('D1:E9')).toBeUndefined();
});
