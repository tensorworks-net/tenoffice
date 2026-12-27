import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const source = 'https://github.com/SheetJS/libreoffice_test-files/commit/';
const path = 'sheetjs-libreoffice/calc/';

export const sheetArchive: readonly Example<Workbook>[] = [
  {
    file: path + 'external-ref/internal-ref-error-loaded-as-external.ods', issue: 'fdo#31741', office: true,
    source: source + 'fc577bf99d46fb676a93972e52ed1c46bf9cf6e8',
    title: 'A partial local reference creates no external workbook and Excel keeps the cached zero',
    check(book) {
      // The paragraph displays #REF! for [.A#REF!]. Excel discards this
      // malformed formula and takes office:value, confirmed with 0 and 55.
      assert.equal(book.externals?.length ?? 0, 0);
      const cell = book.sheets[0]!.grid.cell(0, 0);
      assert.equal(cell?.formula, undefined);
      assert.equal(cell?.value, 0);
    },
  },
  {
    file: path + 'error-codes.ods', issue: 'Calc error codes', office: true,
    source: source + '5cac1b07defa4ce239e28d9c6f0d7e57e7815672',
    title: 'The 65,534-character input stays intact while SQRT and NA recalculate as Excel errors',
    async check(book) {
      const input = book.sheets[1]!.grid.cell(0, 0);
      assert.equal(input?.formula, undefined);
      assert.equal(input?.value, Array(255).fill('+1'.repeat(128)).join('\n'));
      const calc = await recalculate(book);
      assert.deepEqual(calc.value(0, 1, 1), { error: '#NUM!' });
      assert.deepEqual(calc.value(0, 2, 1), { error: '#N/A' });
    },
  },
];
