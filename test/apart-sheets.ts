// A list of orders in which people work for days (apart.ts): they enter new ones, change amounts and notes, sort, move and
// delete rows. What belongs to an order says so, so a row shows whether it is still one.
import * as sheets from '../src/sheets/edit/index.ts';
import { sheet, workbook, type Cells } from '../src/sheets/edit/testing.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { cellName } from '../src/sheets/refs.ts';
import { twice, type Person, type Trade } from './apart.ts';

const ORDERS = 400, HEADINGS = ['Order', 'Of', 'Amount', 'Twice', 'Note'], AT = { order: 0, of: 1, amount: 2, twice: 3, note: 4 };

// The first two cells of an order never change. The fourth is worked out from the third, and a note says which order it is about.
const order = (name: string, row: number, amount: number): (string | number)[] => [name, `of ${name}`, amount, `=${cellName(row, AT.amount)}*2`, `n/${name}`];
function original(): Workbook {
  const cells: Record<string, Cells[string]> = {};
  const put = (row: number, values: readonly (string | number)[]): void => values.forEach((value, column) => { cells[cellName(row, column)] = value; });
  put(0, HEADINGS);
  for (let i = 1; i <= ORDERS; i++) put(i, order(`o${i}`, i, (i * 37) % 1000));
  return workbook([sheet('Orders', cells), sheet('Sums', { A1: `=SUM(Orders!C2:C${ORDERS + 1})`, A2: `=COUNTA(Orders!A2:A${ORDERS + 1})` })]);
}

type Clerk = Person<Workbook>;
interface Row { readonly row: number; readonly texts: readonly string[] }
function rowsOf({ sheets: [orders] }: Workbook): Row[] {
  const { grid } = orders!, rows: Row[] = [];
  for (let row = 0; row <= ORDERS * 20; row++) {
    const cells = HEADINGS.map((_, column) => grid.cell(row, column)), texts = cells.map((cell) => (cell?.formula !== undefined ? `=${cell.formula}` : String(cell?.value ?? '')));
    if (texts.some(Boolean)) rows.push({ row, texts });
    else if (row > ORDERS * 3) break;
  }
  return rows;
}
const last = ({ document: { sheets: [orders] } }: Clerk): number => {
  let row = 0;
  while (orders!.grid.cell(row + 1, AT.order) ?? orders!.grid.cell(row + 2, AT.order)) row++;
  return row;
};
const some = (who: Clerk): number => 1 + who.roll(last(who));
const enter = (who: Clerk, row: number, column: number, value: string | number): void =>
  who.do(sheets.enterText(who.document, sheets.select(0, cellName(row, column)), String(value)));
const rows = (from: number, count = 1): string => `${from + 1}:${from + count}`;
const nameAt = (who: Clerk, row: number): string => String(who.document.sheets[0]!.grid.cell(row, AT.order)?.value ?? '');

export const ordering: Trade<Workbook> = {
  original, edit: (document, options) => sheets.editWorkbook(document, options),
  habits: {
    'an amount': [30, (who) => enter(who, some(who), AT.amount, who.roll(1000))],
    'a note': [20, (who) => { const row = some(who); enter(who, row, AT.note, `${who.thing()}/${nameAt(who, row)}`); }],
    'a new order among them': [12, (who) => {
      const row = some(who);
      who.do(sheets.insertLines(who.document, sheets.select(0, rows(row)), 'rows'));
      order(who.thing(), row, who.roll(1000)).forEach((value, column) => enter(who, row, column, value));
    }],
    'one at the end': [6, (who) => { const row = last(who) + 1; order(who.thing(), row, who.roll(1000)).forEach((value, column) => enter(who, row, column, value)); }],
    'an order gone': [4, (who) => who.do(sheets.deleteLines(who.document, sheets.select(0, rows(some(who))), 'rows'))],
    'some rows elsewhere': [3, (who) => {
      const from = some(who), to = some(who), count = 1 + who.roll(3);
      if (from + count <= last(who)) who.do(sheets.moveLines(who.document, sheets.select(0, rows(from, count)), 'rows', to));
    }],
    'all sorted': [1, (who) => {
      const range = `A1:E${last(who) + 1}`;
      who.do(sheets.sortCells(who.document, sheets.select(0, range), [{ at: who.pick([AT.order, AT.amount])!, descending: who.roll(2) === 0 }], { header: true }));
    }],
    'bold': [8, (who) => { const row = some(who); who.do(sheets.toggleFont(who.document, sheets.select(0, `A${row + 1}:E${row + 1}`), 'bold')); }],
    'undone': [5, (who) => who.undo()],
  },
  things: (document) => rowsOf(document).slice(1).flatMap(({ texts }) => texts[AT.order] || []),
  odd(document) {
    const all = rowsOf(document), orders = all.slice(1), own = (row: number): string => `=${cellName(row, AT.amount)}*2`;
    const told = ({ row, texts }: Row): string => texts.map((text) => (text === own(row) ? 'twice that' : text)).join(' | ');
    const isWhole = ({ texts: [name, of, amount, , note] }: Row): boolean => of === `of ${name}` && amount !== '' && (note === '' || note!.endsWith(`/${name}`));
    return {
      'rows of several orders, or not all of one': orders.filter((one) => !isWhole(one)).map(told),
      'worked out from another row': orders.filter(({ row, texts }) => texts[AT.twice] !== own(row)).map(told),
      'empty rows between': all.flatMap(({ row }, i) => (i && row !== all[i - 1]!.row + 1 ? `behind ${all[i - 1]!.texts[AT.order]}` : [])),
      'the first row': all[0]!.texts.join() === HEADINGS.join() ? [] : [told(all[0]!)],
      'notes twice': twice(orders.flatMap(({ texts }) => texts[AT.note] || [])),
    };
  },
};
