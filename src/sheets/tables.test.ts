import { expect, test } from 'vitest';
import { fullReference, totalIn } from './tables.ts';

test('totals are formulas that leave out hidden rows, own formulas, or labels', () => {
  const total = (column: object): object => totalIn({ name: 'Sales' }, { name: 'Net [$]', ...column });
  expect(total({ totalsFunction: 'sum' })).toEqual({ formula: "SUBTOTAL(109,Sales[Net '[$']])" });
  expect(total({ totalsFunction: 'custom', totalsFormula: 'MEDIAN(A1:A3)' })).toEqual({ formula: 'MEDIAN(A1:A3)' });
  expect(total({ totalsLabel: 'All' })).toEqual({ value: 'All' });
  expect(total({ totalsFunction: 'toString' })).toEqual({});
});

test.each([
  ['[@Price]', 'Sales[[#This Row],[Price]]'], ['[@[Unit Price]]', 'Sales[[#This Row],[Unit Price]]'], ['Other[@Price]', 'Other[[#This Row],[Price]]'],
  ['[@]', 'Sales[#This Row]'], ['Sales[Price]', 'Sales[Price]'],
])('what is short for this row is written out: %s', (short, whole) => {
  expect(fullReference(short, 'Sales')).toBe(whole);
});
