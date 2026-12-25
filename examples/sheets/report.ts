// Sales by region, product and quarter: pivot tables of a list on another sheet, which Excel can rearrange and refresh.
// `node examples/sheets/report.ts` writes report.xlsx here.
import { writeFile } from 'node:fs/promises';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, write } from '@tensorworks-net/tenoffice/sheets';
import { sheetOfSales } from './export.ts';

const MONEY = '#,##0';
const { sheets: [sales], styles } = sheetOfSales(5000);

export const report = await calculate(
  createWorkbook({
    styles,
    sheets: [
      {
        name: 'Report',
        columns: [16, 12, 12, 12, 14, 13],
        rows: [[{ value: 'Sales in 2026', format: { style: 'Title' } }]],
        pivots: [
          {
            at: 'A5', source: 'Sales', name: 'By quarter',
            rows: ['Region', { field: 'Product', sort: 'descending', sortBy: 0 }],
            columns: [{ field: 'Time', group: 'quarters' }],
            pages: [{ field: 'Paid', selected: true }],
            values: [{ field: 'Amount', number: MONEY }],
          },
          {
            at: 'A36', source: 'Sales', name: 'By quantity',
            rows: [{ field: 'Quantity', group: { start: 1, end: 12, step: 4 } }],
            values: [
              { field: 'Number', function: 'count', name: 'Orders' },
              { field: 'Amount', name: 'Revenue', number: MONEY },
              { field: 'Amount', name: 'Share', number: '0.0%', showAs: 'percentOfTotal' },
              { field: 'Discount', function: 'average', name: 'Mean discount', number: '0.0%' },
            ],
            style: { name: 'PivotStyleMedium9', rowHeaders: true, columnHeaders: true },
          },
        ],
        page: { paper: 'Letter', fitWidth: 1, fitHeight: 0 },
      },
      sales!,
    ],
  }),
);

if (import.meta.main) await writeFile('report.xlsx', await write(report));
