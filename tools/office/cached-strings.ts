// Check text at every boundary of a BIFF8 String record in both character widths.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkbook } from '../../src/sheets/create.ts';
import { read, write } from '../../src/sheets/index.ts';

const texts = [
  'x'.repeat(8221), 'ÿ'.repeat(8222), 'y'.repeat(32_767), '中'.repeat(4110), '中'.repeat(4111),
  'z' + '😀'.repeat(16_383), '😀'.repeat(16_383),
];
if (process.argv.includes('--check')) {
  const workbook = await read(Buffer.from(readFileSync(0, 'utf8').trim(), 'base64'));
  const { grid } = workbook.sheets[0]!;
  texts.forEach((text, row) => {
    assert.equal(grid.cell(row, 0)?.value, text, 'Input text lost at row ' + (row + 1));
    assert.equal(grid.cell(row, 1)?.formula, 'A' + (row + 1));
    assert.equal(grid.cell(row, 1)?.value, text, 'Formula result lost at row ' + (row + 1));
  });
  assert.equal(grid.cell(0, 2)?.value, 2);
  console.log('All ' + texts.length + ' cached strings survived an Excel XLS save');
} else {
  const cells = Object.fromEntries(texts.flatMap((value, i) => [
    ['A' + (i + 1), { value }], ['B' + (i + 1), { value, formula: 'A' + (i + 1) }],
  ]));
  // The stale answer lets us distinguish reading the stored result from recalculation.
  const book = createWorkbook({ sheets: [{ name: 'Cache', cells: { ...cells, C1: { formula: '1+1', value: 37 } } }] });
  console.log(Buffer.from(await write(book, 'xls')).toString('base64'));
}
