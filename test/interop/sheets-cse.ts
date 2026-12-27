import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const folder = 'sc/qa/unit/data/functions/spreadsheet/fods/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';

// In Excel 2021, entering these formulas over the linked ranges with
// Ctrl+Shift+Enter returns the same coordinates as the Calc tests.
export const sheetCse: readonly Example<Workbook>[] = [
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
