import { expect, test } from 'vitest';
import { applyAll } from '../../../core/document/op.ts';
import { createWorkbook } from '../../create.ts';
import { select } from '../../edit/selection.ts';
import type { Workbook } from '../../model.ts';
import type { NewPivot } from '../../pivots/create.ts';
import { createPivot } from '../../pivots/edit.ts';
import { Calculation } from '../calculation.ts';

const ROWS = [
  ['North', 'Tea', '2026-01-10', 10], ['South', 'Tea', '2026-01-20', 20], ['North', 'Coffee', '2026-02-05', 30], ['South', 'Coffee', '2027-02-11', 40], ['North', 'Tea', '2027-03-01', 50],
] as const;
const data = createWorkbook({ sheets: [
  { name: 'Pivot' },
  { name: 'Data', rows: [{ table: 'Sales', columns: ['Region', 'Item', 'Date', 'Price'], rows: ROWS.map(([region, item, date, price]) => [region, item, new Date(`${date}T00:00:00`), price]) }] },
] });
const made = (wanted: Omit<NewPivot, 'source'>): Workbook => applyAll(data, createPivot(data, select(0, 'A5'), { source: 'Sales', ...wanted }).ops);

// What GETPIVOTDATA gives for each list of arguments after the measure and the table.
async function check(wanted: Omit<NewPivot, 'source'>, expected: Readonly<Record<string, unknown>>, ask = (rest: string) => `GETPIVOTDATA("Price",Pivot!$A$5${rest && `,${rest}`})`): Promise<void> {
  const calculation = new Calculation(made(wanted));
  await calculation.finish();
  const of = (rest: string): unknown => { const value = calculation.evaluate(ask(rest), { sheet: 1, row: 20, column: 20 }); return typeof value === 'object' && value && 'error' in value ? value.error : value; };
  const given = Object.keys(expected);
  given.forEach(of);
  while (await calculation.load());
  expect(Object.fromEntries(given.map((rest) => [rest, of(rest)]))).toEqual(expected);
}

test('dates by years and months: by what is shown or by number', () => check({ rows: [{ field: 'Date', group: ['years', 'months'] }], columns: ['Region'], values: ['Price'] }, {
  '': 150, '"Region","south"': 60, '"Date",2,"Years (Date)",2027': 40, '"Date","Feb","Years (Date)","2027","Region","South"': 40, '"Years (Date)",2026': 60, '"Date",2': '#REF!', '"Date",2,"Years (Date)",2028': '#REF!',
}));
test('numbers by steps: by the first of each', () => check({ rows: [{ field: 'Price', group: { start: 0, end: 60, step: 20 } }], values: [{ field: 'Price', name: 'Price ' }] }, {
  '"Price",20': 50, '"Price","20-39"': 50, '"Price",25': '#REF!', '"Price",40': 90,
}));
test('only what the table shows: no total where there is none', () => check({ rows: [{ field: 'Region', subtotals: [], layout: 'tabular' }, 'Item'], values: ['Price'] }, {
  '"Region","North"': '#REF!', '"Item","Tea"': '#REF!', '"Region","North","Item","Tea"': 60, '"Item","Tea","Region","North"': 60, '"Color","Red"': '#REF!',
}));
test('totals made in another way, and what is empty', () => check({ rows: [{ field: 'Region', subtotals: ['max', 'count'], layout: 'tabular' }, 'Item'], columns: [{ field: 'Date', group: 'years' }], values: ['Price'] }, {
  'Region[North;Max] 2026': 30, "Region['North';Count] 2027": 1, 'Region[North;Min] 2026': '#REF!', 'North 2026': '#REF!', 'South Coffee 2026': 0, 'South Coffee 2028': '#REF!',
}, (rest) => `GETPIVOTDATA(Pivot!A5,"${rest}")`));
test('one of several measures, and the filter above', () => check({ rows: ['Item'], pages: [{ field: 'Region', selected: 'North' }], values: ['Price', { field: 'Price', function: 'count', name: 'How many' }] }, {
  '"Sum of Price"': 90, '"How many"': 3, '"How many","Item","Tea"': 2, '"How many","Item","Tea","Region","North"': 2, '"How many","Region","South"': '#REF!', '"Other"': '#REF!',
}, (rest) => `GETPIVOTDATA(${rest.replace(/^("[^"]*")/, '$1,Pivot!A6')})`));
test('an inner item alone, if it is in one line only', () => check({ rows: ['Item', { field: 'Price', group: { start: 0, end: 60, step: 20 } }], values: [{ field: 'Price', name: 'Total' }] }, {
  '"Price",0': 10, '"Price",20': '#REF!', '"Item","Tea"': 80,
}));
test('the older way with several measures: by their names or the names of their fields', () => check({ rows: ['Region'], values: [{ field: 'Price', name: 'Sum' }, { field: 'Price', function: 'max', name: 'Sum 2' }, { field: 'Item', name: 'How many' }] }, {
  'Sum North': 90, 'Sum 2 North': 50, 'Item South': 2, "How many 'North'": 3, 'North': '#REF!', 'Item': 5,
}, (rest) => `GETPIVOTDATA(Pivot!A5,"${rest}")`));
test('the older way, in one text', () => check({ rows: ['Item'], columns: ['Region'], values: ['Price'] }, {
  'Sum of Price': 150, 'Sum of Price Tea': 80, "'South' Coffee": 40, "Item[Tea] Region['North']": 60, 'Region[Tea]': '#REF!', 'Tea West': '#REF!',
}, (rest) => `GETPIVOTDATA(Pivot!A5,"${rest}")`));
