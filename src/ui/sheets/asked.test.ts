import { expect, test } from 'vitest';
import { createWorkbook } from '../../sheets/create.ts';
import { operandOf } from './conditions.ts';
import { headerCode, headerText } from './dialogs/page.ts';
import { wantedOf } from './dialogs/pivot.ts';
import { listFormula } from './dialogs/validation.ts';
import { conditionOf } from './filter.ts';
import { linkFrom } from './links.ts';
import { numberText } from './numbers.ts';

test('what somebody types is a number, a cell, a formula or a text', () => {
  expect(['12', '-0.5', 'B2', '$B$2', '=B2*2', 'late', 'say "x"'].map(operandOf)).toEqual(['12', '-0.5', 'B2', '$B$2', 'B2*2', '"late"', '"say ""x"""']);
});

test('values of a list are written out, or they are in cells', () => {
  expect(listFormula('Yes, No')).toBe('"Yes,No"');
  expect(listFormula('A1:A5')).toBe('A1:A5');
  expect(listFormula('=Names')).toBe('Names');
});

test('conditions of a filter have stars for the rest of a text', () => {
  expect(conditionOf('contains', 'a*b')).toEqual({ operator: 'equal', value: '*a~*b*' });
  expect(conditionOf('greaterThan', '5')).toEqual({ operator: 'greaterThan', value: '5' });
});

test('headers without a place are in the middle', () => {
  expect([headerCode('Plan'), headerCode('&LPlan'), headerCode(' ')]).toEqual(['&CPlan', '&LPlan', null]);
  expect([headerText('&CPage &P'), headerText('&CA&RB'), headerText()]).toEqual(['Page &P', '&CA&RB', '']);
});

test('links go to the web, to mail and to cells', () => {
  const book = createWorkbook({ sheets: [{ name: 'Plan' }] });
  expect(['example.com', 'a@b.org', 'Plan!B2', '#B2', ' '].map((text) => linkFrom(book, 0, text))).toEqual([{ url: 'https://example.com' }, { url: 'mailto:a@b.org' }, { anchor: 'Plan!B2' }, { anchor: 'B2' }, null]);
});

test('formats have a name, also those that are not in the list', () => {
  expect([undefined, 'General', '0%', '0.000%', 'dd.mm.yy', 'hh:mm', '#,##0.0', '"£"0', '[Red]0.0'].map(numberText)).toEqual(['General', 'General', 'Percent', 'Percent', 'Date', 'Time', 'Number', 'Currency', 'Number']);
});

test('columns become rows, columns, filters and values of a pivot table', () => {
  expect(wantedOf([{ field: 'Shop', place: 'rows', value: '' }, { field: 'Item', place: 'columns', value: 'count' }, { field: 'Price', place: '', value: 'sum' }])).toEqual({
    rows: ['Shop'], columns: ['Item'], pages: [], values: [{ field: 'Item', function: 'count' }, { field: 'Price', function: 'sum' }],
  });
});
