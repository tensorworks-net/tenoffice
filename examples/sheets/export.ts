// An export of 100,000 rows, as an application would make it from its database: rows come from a generator, one after the
// other, into a table that can be sorted and filtered. `node examples/sheets/export.ts` writes export.xlsx here.
import { writeFile } from 'node:fs/promises';
import { createWorkbook, write } from '@tensorworks-net/tenoffice/sheets';

const REGIONS = ['North', 'East', 'South', 'West'],
  PRODUCTS = ['Chair', 'Table', 'Shelf', 'Lamp', 'Bench'],
  PRICES = [340, 2150, 780, 145, 620];

// All of a year, however many there are.
function* sales(count: number) {
  const minutes = 365 * 24 * 60 / count;
  let seed = 7;
  const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
  for (let i = 0; i < count; i++) {
    const product = random(5), quantity = 1 + random(12), price = PRICES[product]!, discount = random(4) / 20;
    yield [
      100_000 + i, new Date(2026, 0, 1, 0, Math.floor(i * minutes)), REGIONS[random(4)], `Customer ${1 + random(900)}`, PRODUCTS[product], quantity, price, discount,
      quantity * price * (1 - discount), random(20) > 0,
    ];
  }
}

export const sheetOfSales = (count = 100_000) =>
  createWorkbook({
    sheets: [
      {
        name: 'Sales',
        columns: [10, 17, 10, 16, 10, 10, 10, 10, 13, 8],
        rows: [
          {
            table: 'Sales',
            columns: [
              'Number',
              { name: 'Time', format: { number: 'yyyy-mm-dd hh:mm' } },
              'Region', 'Customer', 'Product', 'Quantity',
              { name: 'Price', format: { number: '#,##0.00' } },
              { name: 'Discount', format: { number: '0%' } },
              { name: 'Amount', format: { number: '#,##0.00' } },
              'Paid',
            ],
            rows: sales(count),
          },
        ],
        view: { frozenRows: 1 },
      },
    ],
  });

if (import.meta.main) await writeFile('export.xlsx', await write(sheetOfSales()));
