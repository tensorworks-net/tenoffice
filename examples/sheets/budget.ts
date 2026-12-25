// A budget for the twelve months of a year, with a chart. `node examples/sheets/budget.ts` writes budget.xlsx here.
import { writeFile } from 'node:fs/promises';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, write } from '@tensorworks-net/tenoffice/sheets';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const income = {
  Memberships: [8200, 8200, 8350, 8400, 8400, 8600, 8600, 8600, 8750, 8750, 8800, 8800],
  Courses: [1500, 1500, 2400, 2400, 1800, 600, 0, 600, 2600, 2600, 1900, 700],
};
const costs = {
  Rent: Array<number>(12).fill(3400),
  Salaries: [4100, 4100, 4100, 4300, 4300, 4300, 4300, 4300, 4300, 4300, 4300, 6100],
  Energy: [920, 880, 760, 540, 380, 290, 280, 290, 360, 560, 740, 890],
  Equipment: [0, 0, 1450, 0, 0, 0, 2200, 0, 0, 0, 380, 0],
};

const last = 'M', strong = { font: { bold: true } }, sum = { style: 'Total' };
const lines = (entries: Readonly<Record<string, readonly number[]>>) =>
  Object.entries(entries).map(([name, amounts]) => [
    name,
    ...amounts,
    { formula: (row: number) => `SUM(B${row}:${last}${row})`, format: strong },
  ]);

// Rows are counted from 1, as in formulas: the header is the third.
const firstIncome = 5, lastIncome = firstIncome + Object.keys(income).length - 1;
const firstCost = lastIncome + 3, lastCost = firstCost + Object.keys(costs).length - 1;
const totals = (name: string, formula: (column: string) => string) =>
  [name, ...'BCDEFGHIJKLMN'].map((column, i) => ({ ...(i ? { formula: formula(column) } : { value: name }), format: sum }));

export const budget = await calculate(
  createWorkbook({
    sheets: [
      {
        name: 'Budget',
        columns: [
          16,
          { count: 12, width: 9, format: { number: '#,##0;[Red]-#,##0;–' } },
          { width: 11, format: { number: '#,##0;[Red]-#,##0;–' } },
        ],
        rows: [
          [{ value: 'Climbing Hall, Budget 2027', format: { style: 'Title' } }],
          [],
          { cells: [null, ...months, 'Year'], format: { style: 'Heading 3', align: { horizontal: 'right' } } },
          [{ value: 'Income', format: strong }],
          ...lines(income),
          totals('Total income', (column) => `SUM(${column}${firstIncome}:${column}${lastIncome})`),
          [{ value: 'Costs', format: strong }],
          ...lines(costs),
          totals('Total costs', (column) => `SUM(${column}${firstCost}:${column}${lastCost})`),
          [],
          totals('Result', (column) => `${column}${lastIncome + 1}-${column}${lastCost + 1}`),
        ],
        charts: [{ kind: 'columnStacked', title: 'Costs by month', at: 'A19:N36', data: `A3:M3,A${firstCost}:M${lastCost}` }],
        view: { frozenRows: 3, frozenColumns: 1 },
        page: { paper: 'A4', landscape: true, fitWidth: 1, fitHeight: 1 },
      },
    ],
  }),
);

if (import.meta.main) await writeFile('budget.xlsx', await write(budget));
