import { expect, test } from 'vitest';
import { sourcesOf } from './chart-sources.ts';

const SIZE = { rows: 4, columns: 3 }, area = (labels: string) => ({ 'table:cell-range-address': '$Sales.$B$2:$D$5', 'chart:data-source-has-labels': labels });

test('the series of an old chart are the columns of its cells, or its rows', () => {
  const columns = sourcesOf(area('both'), false, SIZE, true), rows = sourcesOf(area('both'), true, SIZE, true);
  expect([columns.categories, columns.series(1)]).toEqual(['Sales.$B$3:.$B$5', { name: 'Sales.$D$2', values: 'Sales.$D$3:.$D$5' }]);
  expect([rows.categories, rows.series(0)]).toEqual(['Sales.$C$2:.$D$2', { name: 'Sales.$B$3', values: 'Sales.$C$3:.$D$3' }]);
});

test('without labels the first cells are values', () => {
  const { categories, series } = sourcesOf(area('none'), false, SIZE, true);
  expect([categories, series(0)]).toEqual([undefined, { values: 'Sales.$B$2:.$B$5' }]);
});

test('a chart that is linked to no cells has its values in its own table', () => {
  expect(sourcesOf(area('none'), false, SIZE, false).series(0)).toEqual({ name: 'local-table.$B$1', values: 'local-table.$B$2:.$B$4' });
});
