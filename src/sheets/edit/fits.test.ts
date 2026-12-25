import { expect, test } from 'vitest';
import { richText } from '../../core/text/text.ts';
import { fits, fitsCell } from './fits.ts';

const S = ['sheets', '*'];

test.each<[string[], unknown]>([
  [S, {
    id: 's', name: 'S', merges: ['A1:B1'],
    grid: { cells: [[0, 0, { value: 1, format: { font: { bold: true } } }]], rows: [[3, 2, { height: 20 }]] },
  }],
  [[...S, 'tables', '*'], { id: '1', name: 'T', range: 'A1:B2', columns: [{ name: 'a' }, { name: 'b', totalsFunction: 'sum' }] }],
  [[...S, 'tables'], undefined],
  [[...S, 'conditions', '*', 'rule'], { type: 'scale', stops: [{ at: { type: 'min' }, color: { rgb: 'FF0000' } }] }],
  [[...S, 'filter', 'columns', '2'], { type: 'values', values: ['1'], blanks: true }],
  [[...S, 'drawings', '*', 'anchor', 'to', 'cell'], 'B9'],
  [[...S, 'comments', '*', 'text'], richText('note')],
  [[...S, 'grid', 'rows', 'props', 'height'], undefined],
  [['names', '*'], { name: 'N', formula: '1' }],
  [['pivotCaches', 'c', 'fields', '*', 'group'], { of: 0, by: 'months', start: 1 }],
  [['something', 'later'], 5],
])('fits at %j', (place, value) => expect(fits(place, value)).toBe(true));

test.each<[string[], unknown]>([
  [['sheets'], []],
  [S, { id: 's', name: 'S' }],
  [S, { id: 's', name: 'S', grid: { cells: [[-1, 0, {}]] } }],
  [S, { id: 's', name: 'S', grid: { columns: [[16_000, 1000, {}]] } }],
  [S, { id: 's', name: 'S', grid: { cells: [[0, 0, { format: { font: 5 } }]] } }],
  [[...S, 'grid'], {}],
  [[...S, 'name'], undefined],
  [[...S, 'merges'], 'A1:B2'],
  [[...S, 'tables', '*'], { id: '1', name: 'T', range: 'A1:B2' }],
  [[...S, 'conditions', '*', 'rule'], { type: 'rainbow' }],
  [[...S, 'conditions', '*', 'rule', 'type'], 'cell'],
  [[...S, 'filter', 'columns', '2'], { type: 'values' }],
  [[...S, 'comments', '*', 'text'], 'note'],
  [[...S, 'grid', 'rows', 'props', 'height'], 'high'],
  [['pivotCaches', 'c', 'fields', '*', 'group'], { by: 'months' }],
  [['theme'], undefined],
])('does not fit at %j', (place, value) => expect(fits(place, value)).toBe(false));

test('what cells are given', () => {
  expect([
    ['content', { value: 1e300 }], ['content', { value: richText('x') }], ['content', { value: { error: '#N/A' } }],
    ['font', { size: 9 }], ['number', '0'], ['later', 5],
  ].map(([part, value]) => fitsCell(part as string, value))).toEqual(Array(6).fill(true));
  expect([
    ['content', { formula: 5 }], ['content', { value: {} }], ['content', { table: {} }],
    ['font', 9], ['borders', { left: { color: {} } }], ['fill', { type: 'none' }],
  ].map(([part, value]) => fitsCell(part as string, value))).toEqual(Array(6).fill(false));
});
