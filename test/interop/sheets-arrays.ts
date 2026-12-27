import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { cellName, columnName } from '../../src/sheets/refs.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

// These Calc tests use comparisons joined by infix AND on Sheet2. Check each of the
// Boolean results without its cache, even where another test in the workbook fails.
const checks: [name: string, column: string, count: number][] = [
  ['bycol', 'G', 17], ['makearray', 'E', 10],
  ['choosecols', 'G', 118], ['chooserows', 'G', 39], ['drop', 'G', 75], ['expand', 'I', 77],
  ['filter', 'I', 29], ['hstack', 'I', 38], ['let', 'I', 7], ['randarray', 'I', 19],
  ['sequence', 'I', 27], ['sort', 'I', 58], ['sortby', 'I', 61], ['take', 'G', 56],
  ['textsplit', 'I', 49], ['torow', 'S', 6], ['unique', 'I', 17], ['vstack', 'G', 62],
  ['wrapcols', 'G', 28], ['wraprows', 'I', 21],
];

export const arrays: readonly Example<Workbook>[] = checks.map(([name, column, count]) => {
  const group = name === 'bycol' || name === 'makearray' ? 'lambda' : 'spreadsheet';
  const file = 'sc/qa/unit/data/functions/' + group + '/fods/' + name + '.fods';
  return {
    file: 'libreoffice/' + file, issue: 'Calc ' + name.toUpperCase(), office: true,
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/' + file,
    title: count + ' compound checks in column ' + column + ' still evaluate to TRUE after clearing saved answers',
    async check(book) {
      const { grid } = book.sheets[1]!, calculation = await recalculate(book);
      let found = 0;
      grid.eachFormula((row, col, cell) => {
        if (columnName(col) !== column || !/\bAND\(/i.test(cell.formula ?? '')) return;
        assert.equal(calculation.value(1, row, col), true, 'Sheet2!' + cellName(row, col));
        found++;
      });
      assert.equal(found, count, 'Lost checks in column ' + column);
      if (name === 'take' || name === 'drop') {
        assert.equal(grid.cell(52, 0)?.formula, name.toUpperCase() + '(J3:L8)');
        assert.equal(grid.cell(52, 0)?.array, 'A53:C58');
        for (let row = 52; row < 58; row++) for (let col = 0; col < 3; col++)
          assert.deepEqual(calculation.value(1, row, col), { error: '#VALUE!' }, cellName(row, col));
      }
    },
  };
});
