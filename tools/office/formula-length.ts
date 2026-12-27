// A generated counterpart of tdf#139974 for use with formula-length.ps1.
// No external workbooks, links, user formulas or macros are needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkbook } from '../../src/sheets/create.ts';
import { read, write } from '../../src/sheets/index.ts';

const number = Array(1564).fill('1234567890').join('+'), value = 1930864179960;
const text = 'LEN("' + 'x&y'.repeat(3000) + '")';
const calcLength = 'LEN(FORMULA(A1))';
const labels = 'COUNTIF(1,"<5")';
if (process.argv.includes('--check')) {
  const book = await read(Buffer.from(readFileSync(0, 'utf8').trim(), 'base64'));
  const sheet = book.sheets[0]!.grid;
  assert.equal(sheet.cell(0, 0)?.formula, number, 'The complete sum must be editable');
  assert.equal(sheet.cell(0, 0)?.value, value);
  assert.equal(sheet.cell(1, 0)?.formula, text, 'The long string must survive escaping');
  assert.equal(sheet.cell(1, 0)?.value, 9000);
  assert.equal(sheet.cell(2, 0)?.formula, calcLength);
  assert.equal(sheet.cell(2, 0)?.value, number.length + 1);
  assert.equal(sheet.cell(3, 0)?.formula, labels);
  assert.equal(sheet.cell(3, 0)?.value, 'a&"b"');
  assert.equal(sheet.cell(0, 1)?.formula, '2+3', 'An Excel edit must replace the original formula');
  assert.equal(sheet.cell(0, 1)?.value, 5);
  console.log('Excel saved both overlong sources, two unsupported formulas and the edit to B1');
} else {
  const book = createWorkbook({ sheets: [{ name: 'Length', cells: {
    A1: { formula: number, value }, A2: { formula: text, value: 9000 }, B1: { formula: number, value },
    A3: { formula: calcLength, value: number.length + 1 }, A4: { formula: labels, value: 'a&"b"' },
  } }] });
  console.log(Buffer.from(await write(book, 'xlsx')).toString('base64'));
}
