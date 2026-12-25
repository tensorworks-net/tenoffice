import { expect, test } from 'vitest';
import { nameProblem } from './names.ts';

const book = {
  names: [{ name: 'Rate' }, { name: 'Local', sheet: 's1' }],
  sheets: [{}, { tables: [{ name: 'Sales' }] }],
};

test.each([
  ['Total_2.net', undefined], ['Größe', undefined], ['\\x', undefined], ['_1', undefined], ['', 'empty'],
  ['two words', 'invalid'], ['1st', 'invalid'], ['true', 'invalid'], ['x'.repeat(256), 'invalid'],
  ['A1', 'place'], ['xfd1048576', 'place'], ['XFE1', undefined], ['R1C1', 'place'], ['rc', 'place'], ['c', 'place'],
])('a name must not look like a place or a value: %s', (name, problem) => {
  expect(nameProblem(book, name)).toBe(problem);
});

test('names are those of cells and of tables, whatever their case, and those of a sheet are its own', () => {
  expect(nameProblem(book, 'RATE')).toBe('taken');
  expect(nameProblem(book, 'sales')).toBe('taken');
  expect(nameProblem(book, 'Local')).toBeUndefined();
  expect(nameProblem(book, 'Local', { scope: 's1' })).toBe('taken');
  expect(nameProblem(book, 'rate', { except: 'Rate' })).toBeUndefined();
});
