import { expect, test } from 'vitest';
import { dataNames } from './fields.ts';

const fields = [{ name: 'Price' }, { name: 'Sum of Price' }];

test('values are called after what is done to which field, by a name that is free', () => {
  expect(dataNames({ dataFields: [{ field: 0 }, { field: 0, function: 'max' }, { field: 0, function: 'max' }] }, fields))
    .toEqual(['Sum of Price ', 'Max of Price', 'Max of Price ']);
});

test('a name that is given stays, unless it is new and that of a field', () => {
  const dataFields = [{ field: 0, name: 'price' }];
  expect(dataNames({ dataFields }, fields)).toEqual(['price']);
  expect(dataNames({ dataFields }, fields, true)).toEqual(['price ']);
});
