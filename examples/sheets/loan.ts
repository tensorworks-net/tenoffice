// A loan and how it is paid back: names in formulas, and input cells that take only what makes sense. `node
// examples/sheets/loan.ts` writes loan.xlsx here. Change one of the orange cells in Excel, and all the rest follows.
import { writeFile } from 'node:fs/promises';
import { calculate } from '@tensorworks-net/tenoffice/sheets/formula';
import { createWorkbook, write, type NewCell } from '@tensorworks-net/tenoffice/sheets';

const MONEY = '#,##0.00', DATE = 'mmm yyyy', LONGEST = 10; // years
const first = 13, last = first + LONGEST * 12 - 1;

const line = (label: string, cell: NewCell, number: string, style?: string) => [
  label, null,
  { ...cell, format: { number, ...(style && { style }) } },
];

// Each month goes on from the row above, as long as there are months left.
const month = (_: unknown, i: number) => {
  const wanted = (formula: string) => (row: number) =>
    `IF(A${row}="","",${formula.replaceAll('^', String(row - 1)).replaceAll('#', String(row))})`;
  return [
    { formula: (row: number) => (i ? `IF(N(A${row - 1})*(N(A${row - 1})<Months)>0,A${row - 1}+1,"")` : '1') },
    { formula: wanted('EDATE(Start,A#-1)') },
    { formula: wanted('Payment') },
    { formula: wanted(i ? 'F^*Rate/12' : 'Amount*Rate/12') },
    { formula: wanted('C#-D#') },
    { formula: wanted(i ? 'ROUND(F^-E#,2)' : 'ROUND(Amount-E#,2)') },
  ];
};

export const loan = await calculate(
  createWorkbook({
    sheets: [
      {
        name: 'Loan',
        columns: [8, { width: 12, format: { number: DATE } }, ...Array(4).fill({ width: 14, format: { number: MONEY } })],
        rows: [
          [{ value: 'A loan and its payments', format: { style: 'Title' } }],
          [],
          line('Amount', { value: 24000, name: 'Amount' }, MONEY, 'Input'),
          line('Interest per year', { value: 0.0425, name: 'Rate' }, '0.00%', 'Input'),
          line('Years', { value: 5, name: 'Years' }, '0', 'Input'),
          line('First payment', { date: '2027-03-01', name: 'Start' }, DATE, 'Input'),
          [],
          line('Payment per month', { formula: 'ROUND(-PMT(Rate/12,Months,Amount),2)', name: 'Payment' }, MONEY, 'Calculation'),
          line('Interest in all', { formula: `SUM(D${first}:D${last})` }, MONEY, 'Calculation'),
          line('Paid back in', { formula: `MAX(B${first}:B${last})` }, DATE, 'Calculation'),
          [],
          {
            cells: ['Month', 'Date', 'Payment', 'Interest', 'Principal', 'Left'],
            format: { style: 'Heading 3', align: { horizontal: 'right' } },
          },
          ...Array.from({ length: LONGEST * 12 }, month),
        ],
        validations: [
          {
            ranges: 'C3', type: 'decimal', operator: 'greaterThan',
            formulas: ['0'],
            error: { message: 'The amount has to be more than nothing.' },
          },
          {
            ranges: 'C4', type: 'decimal', operator: 'between',
            formulas: ['0.0001', '0.3'],
            error: { message: 'Interest is between 0.01% and 30%.' },
          },
          {
            ranges: 'C5', type: 'whole', operator: 'between',
            formulas: ['1', String(LONGEST)],
            prompt: { title: 'Years', message: `From 1 to ${LONGEST}.` },
          },
          { ranges: 'C6', type: 'date', operator: 'greaterThanOrEqual', formulas: ['DATE(2020,1,1)'] },
        ],
        view: { frozenRows: 12 },
        page: { fitWidth: 1, fitHeight: 0, footer: '&RPage &P of &N' },
        printArea: `A1:F${last}`,
        printTitles: '12:12',
      },
    ],
    names: { Months: 'Years*12' },
  }),
);

if (import.meta.main) await writeFile('loan.xlsx', await write(loan));
