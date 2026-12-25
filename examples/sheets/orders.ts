// A list of orders: a table with banded rows, conditional formats, choices to pick from, and only what is still open
// shown. `node examples/sheets/orders.ts` writes orders.xlsx here.
import { writeFile } from 'node:fs/promises';
import { applyAll, filterColumn, select } from '@tensorworks-net/tenoffice/sheets/edit';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, solidFill, write } from '@tensorworks-net/tenoffice/sheets';

const orders = [
  ['2027-0131', '2027-02-02', 'Brook Interiors', 'Chairs', 4080, 'Delivered', 1],
  ['2027-0132', '2027-02-03', 'Café Norr', 'Tables', 6450, 'In production', 0.55],
  ['2027-0135', '2027-02-05', 'Studio Vale', 'Lamps', 1190, 'Delivered', 1],
  ['2027-0138', '2027-02-11', 'Hotel Astoria', 'Chairs', 14960, 'In production', 0.3],
  ['2027-0139', '2027-02-12', 'Brook Interiors', 'Shelves', 2340, 'Waiting', 0],
  ['2027-0141', '2027-02-17', 'Hotel Astoria', 'Lamps', 5355, 'Waiting', 0],
  ['2027-0144', '2027-02-19', 'M. Okafor', 'Tables', 2150, 'Delivered', 1],
  ['2027-0148', '2027-02-26', 'Café Norr', 'Chairs', 2720, 'In production', 0.1],
] as const;
const STATES = ['Waiting', 'In production', 'Delivered'];

const created = createWorkbook({
  sheets: [
    {
      name: 'Orders',
      columns: [12, 12, 20, 11, 12, 15, 12],
      rows: [
        [{ value: 'Orders', format: { style: 'Title' } }],
        [],
        {
          table: 'Orders',
          columns: [
            { name: 'Number', total: { label: 'Total' } },
            { name: 'Date', format: { number: 'mmm d', align: { horizontal: 'left' } } },
            'Customer', 'Goods',
            { name: 'Amount', format: { number: '$#,##0', align: { horizontal: 'right' } }, total: 'sum' },
            { name: 'State', format: { align: { horizontal: 'left', indent: 1 } } },
            { name: 'Done', format: { number: '0%' }, total: 'average' },
          ],
          rows: orders.map(([number, date, ...rest]) => [number, { date }, ...rest]),
          style: 'TableStyleMedium6',
        },
      ],
      conditions: [
        {
          ranges: 'Orders[Done]',
          rule: {
            type: 'bar',
            min: { type: 'number', value: '0' },
            max: { type: 'number', value: '1' },
            color: { rgb: '63BE7B' },
          },
        },
        { ranges: 'Orders[Amount]', rule: { type: 'top', rank: 3 }, format: { font: { bold: true, color: { rgb: '9C5700' } } } },
        // Whole rows, by what one of their cells says.
        {
          ranges: 'Orders',
          rule: (row) => ({ type: 'formula', formulas: [`$F${row}="Waiting"`] }),
          format: { fill: solidFill('FFEB9C') },
        },
      ],
      validations: [
        { ranges: 'Orders[State]', list: STATES, error: { title: 'State', message: `One of: ${STATES.join(', ')}` } },
      ],
      view: { frozenRows: 3 },
      page: { paper: 'Letter', fitWidth: 1, fitHeight: 0, footer: '&COrders, page &P of &N' },
      printTitles: '3:3',
    },
  ],
});

// The table begins in A3. State is the sixth column of the sheet.
const { ops } = filterColumn(created, select(0, 'A3'), 5, { type: 'values', values: ['Waiting', 'In production'] });
export const openOrders = await calculate(applyAll(created, ops));

if (import.meta.main) await writeFile('orders.xlsx', await write(openOrders));
