import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const folder = 'sc/qa/unit/data/functions/spreadsheet/fods/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';

export const sheetCse: readonly Example<Workbook>[] = [
  {
    file: 'libreoffice/sc/qa/unit/data/xlsx/forum-mso-en4-134670.xlsx', issue: 'MS Office forum #134670',
    source: source + 'sc/qa/unit/subsequent_filters_test5.cxx#L701',
    title: 'FREQUENCY intersects the IF condition in ordinary formulas and counts all matches in a fixed array',
    async check(book) {
      const calc = await recalculate(book);
      assert.equal(book.sheets[0]!.grid.cell(1, 4)?.array, undefined);
      assert.equal(book.sheets[3]!.grid.cell(3, 1)?.array, 'B4');
      assert.deepEqual([calc.value(0, 1, 4), calc.value(0, 1, 10), calc.value(0, 2, 2)], [1, 1, 1]);
      assert.deepEqual([3, 4, 5].map((row) => calc.value(3, row, 1)), [45, 66, 81]);
    },
  },
  {
    file: 'libreoffice/sc/qa/unit/data/functions/dynamic_array/xlsx/UnionSpillIntersectionOperatorTest.xlsx',
    source: source + 'sc/qa/unit/data/functions/dynamic_array/xlsx/UnionSpillIntersectionOperatorTest.xlsx',
    issue: 'Excel implicit intersection',
    title: 'FORMULATEXT adds @ in legacy formulas and leaves the dynamic spill operand intact',
    async check(book) {
      const calc = await recalculate(book);
      // Excel displays @ before the range even where Calc omitted it in the saved text.
      assert.deepEqual([2, 3, 4, 6, 7, 10, 12, 109, 124].map((row) => calc.value(1, row - 1, 3)),
        ['=@F1#', '=@F2#', '=@F3#', '=@F2#%', '=(F2)#', '=@F2:F4+1', '=-@F2:F4', '=@$I$109#', '=@($I$109#*2)']);
      assert.deepEqual([7, 10, 11, 13].map((column) => calc.value(1, 2, column)), [2, 1, 3, -2]);
    },
  },
  // In Excel 2021, entering these formulas over the linked ranges with
  // Ctrl+Shift+Enter returns the same coordinates as the Calc tests.
  {
    file: 'libreoffice/' + folder + 'row.fods', source: source + folder + 'row.fods#L3087',
    issue: 'Excel 2021 ROW', title: 'ROW() in a three-cell array returns each cell’s row', office: true,
    async check(book) {
      const calc = await recalculate(book), { grid } = book.sheets[1]!;
      assert.equal(grid.cell(14, 0)?.formula, 'ROW()');
      assert.equal(grid.cell(14, 0)?.array, 'A15:A17');
      for (let r = 14; r <= 16; r++) assert.equal(calc.value(1, r, 0), r + 1);
    },
  },
  {
    file: 'libreoffice/' + folder + 'column.fods', source: source + folder + 'column.fods#L6864',
    issue: 'Excel 2021 COLUMN', title: 'COLUMN() repeats the same three column numbers in each array row', office: true,
    async check(book) {
      const calc = await recalculate(book), { grid } = book.sheets[1]!;
      assert.equal(grid.cell(8, 5)?.formula, 'COLUMN()');
      assert.equal(grid.cell(8, 5)?.array, 'F9:H11');
      for (let r = 8; r <= 10; r++) for (let c = 5; c <= 7; c++) assert.equal(calc.value(1, r, c), c + 1);
    },
  },
];
