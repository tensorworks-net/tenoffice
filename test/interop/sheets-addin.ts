import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const folder = 'sc/qa/unit/data/functions/addin/fods/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';

// Calc's functions_addin.cxx runs these files. The linked rows give Calc's answers in column B.
// Excel 2021 (16.0, build 20326) gave the errors below in a new workbook with the same inputs and
// formulas. The ranges were entered with Range.FormulaArray. With +G1:G2 instead, BIN2DEC gave 7, 5.
function probe(
  formula: string, portable: string, line: number, first: number, last: number, expectedInCalc: number | string, error: '#VALUE!' | '#N/A' = '#VALUE!',
): Example<Workbook> {
  const name = formula.slice(0, formula.indexOf('(')), file = folder + name.toLowerCase() + '.fods';
  const target = first === last ? undefined : `A${first}:A${last}`;
  return {
    file: 'libreoffice/' + file, issue: 'Calc add-in functions', office: true,
    source: source + file + '#L' + line,
    title: `Excel returns ${error} for ${formula}${target ? ' entered as an array in ' + target : ''}`,
    async check(book) {
      const { grid } = book.sheets[1]!, anchor = grid.cell(first - 1, 0);
      assert.equal(anchor?.formula, portable);
      assert.equal(anchor.array, target);
      const calculation = await recalculate(book);
      // A normal scalar call to the same function must still pass the workbook's own check.
      assert.ok(grid.cell(1, 0)?.formula?.startsWith(name + '('));
      assert.equal(calculation.value(1, 1, 2), true, 'Sheet2!C2');
      assert.equal(calculation.value(1, first - 1, 1), expectedInCalc, 'Sheet2!B' + first);
      // Replay the unchanged Excel formula on the same inputs as a separate control.
      const raw = await recalculate({
        ...book, sheets: book.sheets.map((sheet, i) => i !== 1 ? sheet : {
          ...sheet, grid: grid.edited({ cells: [[first - 1, 0, { ...anchor, formula }]] }),
        }),
      });
      for (let row = first; row <= last; row++) {
        assert.deepEqual(raw.value(1, row - 1, 0), { error }, 'uncoerced Sheet2!A' + row);
        assert.equal(calculation.value(1, row - 1, 2), true, 'Sheet2!C' + row);
      }
    },
  };
}

export const addin: readonly Example<Workbook>[] = [
  probe('BIN2DEC(G1:G2)', 'BIN2DEC(+G1:G2)', 3409, 3, 4, 7),
  probe('BIN2HEX(G1:G2)', 'BIN2HEX(+G1:G2)', 3518, 11, 12, '7'),
  probe('COMPLEX(G1:G2,H1:H2,"i")', 'COMPLEX(+G1:G2,+H1:H2,"i")', 3536, 11, 12, '2+4i'),
  probe('IMABS(H1:H4)', 'IMABS(+H1:H4)', 3395, 6, 9, 13),
  probe('BESSELI(I8:I12,J8:J12)', 'BESSELI(+I8:I12,+J8:J12)', 1602, 9, 13, 434186.106334628),
  probe('DEC2HEX(TRUE())', 'DEC2HEX(--TRUE())', 3955, 26, 26, '1'),
  probe('HEX2DEC(TRUE())', 'HEX2DEC(--TRUE())', 3827, 21, 21, 1),
  probe('ERF(0,)', 'ERF(0)', 3306, 3, 3, 0, '#N/A'),
];
