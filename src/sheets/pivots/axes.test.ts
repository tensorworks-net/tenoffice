import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { calculate } from '../formula/index.ts';
import { pivotAxes } from './axes.ts';

const made = createWorkbook({
  sheets: [
    {
      name: 'Data',
      rows: [
        {
          table: 'Sales',
          columns: ['Region', 'Date', 'Price'],
          rows: [
            ['North', new Date(2026, 0, 5), 10],
            ['South', new Date(2027, 1, 5), 20],
          ],
        },
      ],
    },
    {
      name: 'Pivot',
      pivots: [
        {
          at: 'B3', source: 'Sales',
          rows: ['Region'],
          columns: [{ field: 'Date', group: 'years' }],
          values: ['Price', { field: 'Price', function: 'max' }],
        },
      ],
    },
  ],
});

test('lines say which items they are of, and which number', async () => {
  const workbook = await calculate(made), sheet = workbook.sheets[1]!, axes = pivotAxes(workbook, sheet.pivots![0]!)!;
  expect([axes.top, axes.left, axes.data]).toEqual([
    5, 2,
    [
      { name: 'Sum of Price', field: 'Price' },
      { name: 'Max of Price', field: 'Price' },
    ],
  ]);
  expect(axes.rows).toEqual([
    { items: [{ field: 'Region', value: 'North', text: 'North' }] },
    { items: [{ field: 'Region', value: 'South', text: 'South' }] },
    { items: [], kind: 'grand' },
  ]);
  expect(axes.columns.map(({ items, data, kind }) => [items[0]?.text, data, kind])).toEqual([
    ['2026', 0, undefined],
    ['2026', 1, undefined],
    ['2027', 0, undefined],
    ['2027', 1, undefined],
    [undefined, 0, 'grand'],
    [undefined, 1, 'grand'],
  ]);
  expect(sheet.grid.cell(axes.top + 1, axes.left + 2)?.value).toBe(20);
});

test('a table that was never worked out has none', () => {
  expect(pivotAxes(made, made.sheets[1]!.pivots![0]!)).toBeUndefined();
});
