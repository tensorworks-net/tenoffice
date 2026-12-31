// The pinned Calc tests supply the inputs. Expected results come from the equivalent
// formulas and cell values in new Excel 2021 workbooks, including where Calc differs.
import assert from 'node:assert/strict';
import { recalculate } from './calc.ts';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { parseCell } from '../../src/sheets/refs.ts';
import type { Example } from './example.ts';

const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const num = { error: '#NUM!' } as const, div = { error: '#DIV/0!' } as const;
const na = { error: '#N/A' } as const;

function sample(group: string, name: string, line: number, title: string, sheets: Record<string, Record<string, Scalar>>): Example<Workbook> {
  const path = 'sc/qa/unit/data/functions/' + group + '/fods/' + name + '.fods';
  return {
    file: 'libreoffice/' + path, source: revision + path + '#L' + line, issue: 'Excel 2021 ' + name.toUpperCase(), office: true, title,
    async check(book) {
      const calculation = await recalculate(book);
      for (const [sheet, cells] of Object.entries(sheets)) {
        const index = book.sheets.findIndex((one) => one.name === sheet);
        assert.ok(index >= 0, 'Missing sheet ' + sheet);
        for (const [address, expected] of Object.entries(cells)) {
          const { row, column } = parseCell(address)!;
          assert.ok(book.sheets[index]!.grid.cell(row, column)?.formula, 'Missing formula in ' + sheet + '!' + address);
          assert.deepEqual(calculation.value(index, row, column), expected, sheet + '!' + address);
        }
      }
    },
  };
}

// Generated Excel 16.0 build 20326 controls in both compatibility versions.
// Calc and version 2 count code points in these examples. Older workbooks
// preserve either half of a surrogate pair when a formula splits it.
function unicode(
  name: string, line: number, title: string, rows: readonly [row: number, points: Scalar, units: Scalar][],
): Example<Workbook> {
  const path = 'sc/qa/unit/data/functions/text/fods/' + name + '.fods';
  return {
    file: 'libreoffice/' + path, source: revision + path + '#L' + line, issue: 'Excel Compatibility Versions ' + name.toUpperCase(),
    title, office: true,
    async check(book, stage) {
      const calc = await recalculate(book), sheet = book.sheets[1]!;
      assert.equal(sheet.name, 'Sheet2');
      for (const [row, expected] of rows) {
        const cell = sheet.grid.cell(row - 1, 0);
        assert.ok(cell?.formula?.startsWith(name.toUpperCase() + '('), 'Missing formula in A' + row);
        if (stage === 'read') assert.deepEqual(cell?.value, expected, 'Calc cache A' + row);
        assert.deepEqual(calc.value(1, row - 1, 0), expected, 'A' + row);
      }
      if (stage !== 'office') return;
      assert.equal(book.calculation.compatibilityVersion, 2);
      const old = await recalculate({ ...book, calculation: { ...book.calculation, compatibilityVersion: 1 } });
      for (const [row, , expected] of rows)
        assert.deepEqual(old.value(1, row - 1, 0), expected, 'Excel Version 1 A' + row);
    },
  };
}

export const excelFunctions: readonly Example<Workbook>[] = [
  sample('financial', 'pv', 2145, 'The 24-month annuity differs from the stored value after rounding to 12 places', {
    Sheet2: { C10: false },
  }),
  sample('information', 'isformula', 1396, 'ISFORMULA checks the first cell of a named range', {
    Sheet2: { A2: true, A3: false, A5: true },
  }),
  sample('information', 'type', 1304, 'TYPE reports a Boolean result as 4', {
    Sheet2: { A2: 4 },
  }),
  sample('mathematical', 'exp', 1848, 'EXP(1) differs from the 15-digit decimal 2.71828182845904', {
    Sheet2: { C2: false },
  }),
  sample('spreadsheet', 'hyperlink', 7455, 'An unselected HYPERLINK branch leaves the selected Boolean distinct from 1', {
    Sheet2: { A30: true, C30: false },
  }),
  sample('spreadsheet', 'index', 3225, 'INDEX of a two-dimensional range needs a column number', {
    Sheet2: { A2: { error: '#REF!' } },
  }),
  sample('spreadsheet', 'vlookup2', 959, 'An exact VLOOKUP for ABC, BCD or BC misses ABCD', {
    Sheet2: { A2: na, A3: na, A4: na, A5: 2 },
  }),
  sample('text', 'numbervalue', 924, 'NUMBERVALUE reads 3.5% with the default or explicit decimal point', {
    Sheet2: { A6: 0.035, A7: 0.035 },
  }),
  sample('mathematical', 'mod', 2486, 'MOD preserves small remainders and rejects oversized quotients, including (3^31−1)/2', {
    Sheet2: {
      A2: 1, A3: 1.25, A4: 1, A5: 1, A6: -1, A7: -1, A8: num,
      A9: 0, A10: 0, A11: 0, A12: 0, A13: 7.275957614183426e-12, A14: 1, A15: 0, A16: num,
      A17: 0, A18: 0, A19: 0, A20: 0, A21: 0, A22: 0, A23: 0, A24: 0, A25: 0, A26: 0, A27: 0,
      A28: num, A29: num, A30: num, A31: num, A32: 71, A33: 27, A34: 0.6999999999999997, A35: 2, A36: div,
    },
    tdf113211: { B2: num, B3: num, B4: num, B5: num, B6: num },
  }),
  unicode('find', 1127, 'FIND is case-sensitive and locates characters after surrogate pairs', [
    [16, { error: '#VALUE!' }, { error: '#VALUE!' }], [17, 3, 3], [18, 3, 4], [19, 8, 10], [20, 4, 4], [21, 3, 5],
  ]),
  unicode('len', 1055, 'LEN counts combining marks separately in both Excel compatibility versions', [
    [10, 16, 25], [11, 3, 4], [12, 4, 6], [13, 6, 6],
  ]),
  unicode('mid', 950, 'MID extracts whole supplementary characters in Calc and Excel Version 2', [
    [8, 'b😂', 'b\ud83d'], [10, '𧌒𧀬', '𧌒'], [12, '𝖍𝖙𝖚', '𝖈\ud835'],
  ]),
  unicode('replace', 1044, 'REPLACE counts both the offset and the deletion in characters', [
    [12, 'B😂xXx😂d', 'B\ud83dxXxc😂d'], [13, 'BxXxc😂d', 'BxXx\ude02c😂d'],
    [17, 'B😂xXxc😂d', 'B\ud83dxXx\ude02c😂d'], [21, 'xYx😂d', 'xYxc😂d'],
  ]),
  sample('date_time', 'datedif', 1981, 'DATEDIF in YD mode borrows days from the month before the end date across leap years', {
    Sheet2: { A88: 0, A90: 2, A97: 323 },
  }),
  sample('mathematical', 'power', 1763, 'POWER distinguishes zero raised to zero from zero raised to a negative exponent', {
    Sheet2: { A2: 64, A3: num, A4: 1 / 9, A5: 9, A6: 1 / 9, A7: 25, A10: div },
  }),
];
