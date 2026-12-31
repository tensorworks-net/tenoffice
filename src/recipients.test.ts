import { expect, test } from 'vitest';
import { recipientsIn } from './recipients.ts';
import { createWorkbook, dateNumber } from './sheets/index.ts';
import { readCsv } from './sheets/csv/index.ts';
import { createDocument, mailMerge, mergeField, paragraph, plainText } from './word/index.ts';

const DAY = dateNumber(new Date(2026, 11, 5));
const book = createWorkbook({ sheets: [
  { name: 'Empty' },
  { name: 'Names only', rows: [['Name', 'City']] },
  {
    name: 'Guests', rows: [
      [], ['Name', 'Due', 'Amount', 'Share', 'Zip', 'Email', 'email', 'Paid', 'Count', 'Rate'],
      ['Ann', { value: DAY, format: { number: 'mmmm d, yyyy' } }, { value: 1234.5, format: { number: '"$"#,##0.00' } }, { value: 0.25, format: { number: '0%' } }, { value: 1234, format: { number: '00000' } }, 'a@b', 'c@d', true, 3, 3.14159],
      [],
      ['Bob', { value: DAY + 1, format: { number: 'mmmm d, yyyy' } }, { value: 5, format: { number: '"$"#,##0.00' } }, undefined, undefined, undefined, undefined, false, 4, 'more', 'beyond'],
    ],
  },
] });

test('rows by the names above them, of the sheets that have any', async () => {
  const all = await recipientsIn(book);
  expect(all.map(({ sheet, rows }) => [sheet, rows.length])).toEqual([['Guests', 2]]);
  const [{ columns, rows }] = all as [typeof all[number]];
  expect(columns).toEqual([
    { name: 'Name' }, { name: 'Due', format: 'MMMM d, yyyy' }, { name: 'Amount', format: '$,0.00' }, { name: 'Share' }, { name: 'Zip' }, { name: 'Email' }, { name: 'email1' }, { name: 'Paid' }, { name: 'Count' }, { name: 'Rate' }, { name: 'Column K' },
  ]);
  expect(rows[0]).toEqual({ Name: 'Ann', Due: new Date(2026, 11, 5), Amount: 1234.5, Share: '25%', Zip: '01234', Email: 'a@b', email1: 'c@d', Paid: 'TRUE', Count: 3, Rate: '3.14159' });
  expect(rows[1]).toEqual({ Name: 'Bob', Due: new Date(2026, 11, 6), Amount: 5, Paid: 'FALSE', Count: 4, Rate: 'more', 'Column K': 'beyond' });
});

test('letters say what the cells show', async () => {
  const [{ columns, rows }] = await recipientsIn(book) as [Awaited<ReturnType<typeof recipientsIn>>[number]];
  const template = createDocument([paragraph(columns.slice(0, 5).flatMap(({ name, format }, i) => [i ? '; ' : '', mergeField(name, format === undefined ? {} : { format })]))]);
  expect(mailMerge(template, rows).map(({ body }) => plainText(body))).toEqual(['Ann; December 5, 2026; $1,234.50; 25%; 01234', 'Bob; December 6, 2026; $5.00; ; ']);
});

test('of what is written to be read by programs, too', async () => {
  const [{ columns, rows }] = await recipientsIn(readCsv(new TextEncoder().encode('Name,Zip,Joined\r\nAnn,01234,2026-12-05\r\n'))) as [Awaited<ReturnType<typeof recipientsIn>>[number]];
  expect([columns.map(({ name }) => name), rows]).toEqual([['Name', 'Zip', 'Joined'], [{ Name: 'Ann', Zip: '01234', Joined: new Date(2026, 11, 5) }]]);
});

test('formulas that nobody has worked out yet are', async () => {
  const [found] = await recipientsIn(createWorkbook({ sheets: [{ name: 'S', rows: [['Name', 'Sum'], ['Ann', { formula: '1+2' }]] }] }));
  expect(found?.rows).toEqual([{ Name: 'Ann', Sum: 3 }]);
});
