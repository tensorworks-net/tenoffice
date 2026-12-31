// Apache's TestFormulaDocs checks rows marked TestID and TestOK. The other workbooks in that
// directory use StarBasic. Check ordinary worksheet formulas independently without running macros.
import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const folder = 'openoffice/test/testuno/data/uno/sc/fvt/';
const source = 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/'
  + 'test/testuno/source/fvt/uno/sc/formula/TestFormulaDocs.java#L103-L142';

// Excel 2021 build 20326, with generated inputs from tools/office/complex.ps1.
export const excelComplex = [
  '-5+12i', 13,
  12, 1.965587446494658,
  '-5-12i', '23083.6899151345-78034.7601517634i',
  '62.6223588399767+39.8154332247248i', '4.10750577681088E-11-0.999999999936648i',
  '0.0000117836687482814-3.48576140783804E-06i', '-0.0113716081825818+0.00723140654863398i',
  '1.32+2.24i', '0.00568584324890799-0.00361539988263156i',
  '2.56494935746154+1.96558744649466i', '1.11394335230684+0.853643781710933i',
  '3.70043971814109+2.83574326149144i', '2035-828.000000000001i',
  '-63+16i', -5,
  '3.48576140854289E-06+0.0000117836687488848i', '0.0113717647601419-0.00723019299882505i',
  '78034.7601576553+23083.6899133917i', '-62.6166729967278-39.8190486246075i',
  '2+3i', '-8+8i',
  '-2+16i', '4.10750577733132E-11+1.00000000006335i',
];

export const sheetUno: readonly Example<Workbook>[] = [
  {
    file: folder + 'StarBasicYearMonthDateHourMinuteSecondTests.ods', issue: 'Apache TestFormulaDocs dates', source, office: true,
    title: 'Calc date and time fields before March 1900 survive conversion to Excel',
    async check(book) {
      const calc = await recalculate(book);
      const fields = [1, 2, 3, 4, 5, 6];
      assert.deepEqual([2, 3, 4, 5].map((row) => fields.map((column) => calc.value(0, row, column))), [
        [999, 8, 20, 0, 1, 2], [1899, 12, 26, 20, 36, 7], [1900, 1, 2, 3, 23, 53], [2001, 3, 22, 15, 2, 51],
      ]);
      const sheet = book.sheets[0]!, grid = sheet.grid.edited({ cells: [[2, 0, { value: 36585.5 }]] });
      const edited = await recalculate({ ...book, sheets: [{ ...sheet, grid }, ...book.sheets.slice(1)] });
      assert.deepEqual(fields.map((column) => edited.value(0, 2, column)), [2000, 2, 29, 12, 0, 0]);
    },
  },
  {
    file: folder + 'DGET on formulas.ods', issue: 'Apache TestFormulaDocs DGET', source, office: true,
    title: 'All six database queries retrieve the calculated text and number fields',
    async check(book) {
      const calc = await recalculate(book);
      for (const [i, result] of ['Monday', 'Tuesday', 'Wednesday', 123, 1234, 12345].entries()) {
        assert.equal(calc.value(0, i + 1, 1), result);
        assert.equal(calc.value(0, i + 1, 2), true);
      }
    },
  },
  {
    file: folder + 'FormulaTest1.ods', issue: 'Apache TestFormulaDocs complex functions', source, office: true,
    title: 'Recalculate 26 complex formulas and distinguish the three exact-zero tests where Excel differs',
    async check(book) {
      const calc = await recalculate(book);
      for (const [i, result] of excelComplex.entries()) {
        const row = i + 7;
        assert.equal(calc.value(0, row, 0), 'IM_' + i);
        if (i === 9) {
          // IMCSCH can differ by one unit in the last displayed place. Check both components.
          assert.equal(calc.value(0, row, 7), -0.0113716081825818);
          const imaginary = calc.value(0, row, 9);
          assert.ok(typeof imaginary === 'number' && Math.abs(imaginary - 0.00723140654863398) < 2e-17);
        } else assert.equal(calc.value(0, row, 3), result, 'D' + (row + 1));
        assert.equal(calc.value(0, row, 4), ![3, 6, 15].includes(i), 'E' + (row + 1));
      }
    },
  },
];
