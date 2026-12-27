// Pipe only these generated workbooks to deleted-sheets.ps1.
import assert from 'node:assert/strict';
import { readZip, writeZip } from '../../src/core/package/zip.ts';
import { createWorkbook } from '../../src/sheets/create.ts';
import { write } from '../../src/sheets/index.ts';

const formulas = ['#REF!A6', '#REF!$E$59', 'SUM(#REF!A1:B2,5)'];
const cells = Object.fromEntries(formulas.map((formula, row) => ['A' + (row + 1), { formula, value: { error: '#REF!' } as const }]));
const book = createWorkbook({ sheets: [{ name: 'Here', cells }] });
for (const format of ['xls', 'xlsb', 'xlsx'] as const) console.log(Buffer.from(await write(book, format)).toString('base64'));

// fdo#31741. Insert the old Calc addresses directly so our formula writer
// cannot normalize the broken inputs before Excel sees them.
const addresses = ['[.A#REF!]', '[.#REF!1]', '[#REF!.A1]', '[.A#REF!]+1', 'SUM([.#REF!1:.B2])',
  '[.$A$#REF!]', '[One.A#REF!]', '[.#REF!]', '[.#REF!]+1', 'SUM([.#REF!])', '&quot;[.A#REF!]&quot;'];
const rows = Object.fromEntries(addresses.map((_, i) => ['A' + (i + 1), { formula: '1+' + (1000 + i), value: i ? 55 : 0 }]));
const ods = await write(createWorkbook({ sheets: [{ name: 'One', cells: rows }] }), 'ods');
const parts = [...readZip(ods)].map(([name, part]) => {
  const data = part.read();
  if (name !== 'content.xml') return { name, data, store: name === 'mimetype' };
  let n = 0;
  const xml = new TextDecoder().decode(data)
    .replaceAll(/table:formula="of:=1\+\d+"/g, () => 'table:formula="of:=' + addresses[n++] + '"')
    .replace('<text:p>0</text:p>', '<text:p>#REF!</text:p>');
  assert.equal(n, addresses.length);
  assert.ok(xml.includes('<text:p>#REF!</text:p>'));
  return { name, data: new TextEncoder().encode(xml) };
});
console.log(Buffer.from(writeZip(parts)).toString('base64'));
