import { expect, test } from 'vitest';
import { parseRange } from '../refs.ts';
import { RangeIndex } from './ranges.ts';

const index = new RangeIndex(['A1:B2', 'C5:C2000', 'D100:F101', 'B2:B2'].map((value) => ({ range: parseRange(value)!, value })));
const names = (area: string) => index.in(parseRange(area)!).map(({ value }) => value);

test('finds what covers a cell, in the order given', () => {
  expect(index.at(1, 1).map(({ value }) => value)).toEqual(['A1:B2', 'B2:B2']);
  expect(index.at(1500, 2).map(({ value }) => value)).toEqual(['C5:C2000']);
  expect(index.at(2, 0)).toEqual([]);
});

test('finds what reaches into an area, once each', () => {
  expect(names('A1:XFD1048576')).toEqual(['A1:B2', 'C5:C2000', 'D100:F101', 'B2:B2']);
  expect(names('C90:D100')).toEqual(['C5:C2000', 'D100:F101']);
});
