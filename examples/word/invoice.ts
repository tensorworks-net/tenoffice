// An invoice: a table made from data, with totals below it. `node examples/word/invoice.ts` writes invoice.docx here.
import { writeFile } from 'node:fs/promises';
import { cell, createDocument, paragraph, run, table, write } from '@tensorworks-net/tenoffice/word';

const items = [
  { name: 'Oak chair, woven seat', quantity: 12, price: 340 },
  { name: 'Dining table, 220 × 95 cm', quantity: 1, price: 2150 },
  { name: 'Set of felt pads', quantity: 13, price: 4.5 },
  { name: 'Delivery in two crates', quantity: 1, price: 285 },
];
const TAX = 0.2;

const { format: money } = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const net = items.reduce((sum, { quantity, price }) => sum + quantity * price, 0);
const total = (label: string, amount: number) => [cell(paragraph(label, { align: 'end' }), { span: 3 }), money(amount)];

export const invoice = createDocument([
  paragraph('Invoice', { style: 'Title' }),
  table([
    [paragraph('Brook Interiors\n48 Mill Lane\nBristol BS1 5TR'), paragraph('Invoice\nDate\nDue'), paragraph('2027-0148\nFebruary 26, 2027\nMarch 28, 2027')],
  ], { style: 'TableNormal', columns: [270, 60, { width: 138, align: 'end' }] }),
  '',
  table([
    ['Item', 'Quantity', 'Price', 'Amount'],
    ...items.map(({ name, quantity, price }) => [name, String(quantity), money(price), money(quantity * price)]),
    total('Subtotal', net),
    total(`Sales tax ${TAX * 100}%`, net * TAX),
    total('Total due', net * (1 + TAX)),
  ], {
    style: 'GridTable4-Accent1', headerRows: 1, look: { firstRow: true, lastRow: true },
    columns: [234, { width: 66, align: 'end' }, { width: 78, align: 'end' }, { width: 90, align: 'end' }],
  }),
  paragraph(['Please pay within 30 days to account ', run('SE45 5000 0000 0583 9825 7466', { bold: true }), ' and name the number of the invoice.'], { spaceBefore: 18 }),
], {
  header: paragraph([run('Lindqvist & Daughters', { bold: true }), '\tHarbor Street 12, Gothenburg'], { tabs: [{ at: 468, align: 'end' }] }),
  properties: { title: 'Invoice 2027-0148' },
});

if (import.meta.main) await writeFile('invoice.docx', await write(invoice));
