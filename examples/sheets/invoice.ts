// An invoice: a table made from data, whose amounts and totals are formulas. `node examples/sheets/invoice.ts` writes
// invoice.xlsx here.
import { writeFile } from 'node:fs/promises';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, write } from '@tensorworks-net/tenoffice/sheets';

const items = [
  { name: 'Oak chair, woven seat', quantity: 12, price: 340 },
  { name: 'Dining table, 220 × 95 cm', quantity: 1, price: 2150 },
  { name: 'Set of felt pads', quantity: 13, price: 4.5 },
  { name: 'Delivery in two crates', quantity: 1, price: 285 },
];

const MONEY = '$#,##0.00', DATE = 'mmmm d, yyyy';
const right = { align: { horizontal: 'right' } } as const, label = { ...right, font: { color: { theme: 'dk2' } } } as const;
const total = { style: 'Total', number: MONEY } as const;

export const invoice = await calculate(
  createWorkbook({
    properties: { title: 'Invoice 2027-0148' },
    sheets: [
      {
        name: 'Invoice',
        columns: [36, 11, 14, 18],
        rows: [
          [{ value: 'Invoice', format: { style: 'Title' } }],
          ['Lindqvist & Daughters, Harbor Street 12, Gothenburg'],
          [],
          ['Brook Interiors', null, { value: 'Number', format: label }, { value: '2027-0148', format: right }],
          [
            '48 Mill Lane', null,
            { value: 'Date', format: label },
            { date: '2027-02-26', name: 'InvoiceDate', format: { number: DATE } },
          ],
          ['Bristol BS1 5TR', null, { value: 'Due', format: label }, { formula: 'InvoiceDate+30', format: { number: DATE } }],
          [],
          {
            table: 'Items',
            columns: [
              'Item',
              { name: 'Quantity', format: right },
              { name: 'Price', format: { ...right, number: MONEY } },
              { name: 'Amount', formula: '[@Quantity]*[@Price]', format: { ...right, number: MONEY } },
            ],
            rows: items.map(({ name, quantity, price }) => [name, quantity, price]),
            filter: false,
          },
          [],
          [null, null, 'Subtotal', { formula: 'SUM(Items[Amount])', name: 'Subtotal', format: { number: MONEY } }],
          [null, null, 'Sales tax', { value: 0.2, name: 'TaxRate', format: { number: '0%' } }],
          [
            null, null,
            { value: 'Total due', format: { style: 'Total' } },
            { formula: 'ROUND(Subtotal*(1+TaxRate),2)', format: total },
          ],
          [],
          ['Please pay within 30 days to account SE45 5000 0000 0583 9825 7466 and name the number of the invoice.'],
        ],
        view: { gridLines: false },
        page: { paper: 'A4', fitWidth: 1, fitHeight: 0, footer: '&CPage &P of &N' },
      },
    ],
  }),
);

if (import.meta.main) await writeFile('invoice.xlsx', await write(invoice));
