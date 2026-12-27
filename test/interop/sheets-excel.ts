// The pinned Calc tests supply the inputs. Expected results come from the equivalent
// formulas and cell values in new Excel 2021 workbooks, including where Calc differs.
import assert from 'node:assert/strict';
import { recalculate } from './calc.ts';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { parseCell } from '../../src/sheets/refs.ts';
import type { Example } from './example.ts';

const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const num = { error: '#NUM!' } as const, div = { error: '#DIV/0!' } as const;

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

export const excelFunctions: readonly Example<Workbook>[] = [
  sample('mathematical', 'mod', 2486, 'MOD preserves small remainders and rejects oversized quotients, including (3^31−1)/2', {
    Sheet2: {
      A2: 1, A3: 1.25, A4: 1, A5: 1, A6: -1, A7: -1, A8: num,
      A9: 0, A10: 0, A11: 0, A12: 0, A13: 7.275957614183426e-12, A14: 1, A15: 0, A16: num,
      A17: 0, A18: 0, A19: 0, A20: 0, A21: 0, A22: 0, A23: 0, A24: 0, A25: 0, A26: 0, A27: 0,
      A28: num, A29: num, A30: num, A31: num, A32: 71, A33: 27, A34: 0.6999999999999997, A35: 2, A36: div,
    },
    tdf113211: { B2: num, B3: num, B4: num, B5: num, B6: num },
  }),
  sample('text', 'find', 1127, 'FIND is case-sensitive and returns positions in UTF-16 code units', {
    Sheet2: { A16: { error: '#VALUE!' }, A17: 3, A18: 4, A19: 10, A20: 4, A21: 5 },
  }),
  sample('text', 'len', 1055, 'LEN counts both halves of a surrogate pair and each combining mark', {
    Sheet2: { A10: 25, A11: 4, A12: 6, A13: 6 },
  }),
  sample('date_time', 'year', 559, 'YEAR accepts serial zero as 1900 and rejects negative serials', {
    Sheet2: { A2: 1900, A3: 1900, A4: 1991, A5: 1900, A6: 1900, A7: 1900, A8: num },
  }),
  sample('date_time', 'date', 730, 'DATE normalizes omitted fields and adds 1900 to years from 0 through 1899', {
    Sheet2: {
      A2: 30347, A3: 30347, A4: 30347, A5: 30316, A6: 31, A7: 30316, A8: 37410, A9: 366, A10: 397,
      A11: 30316, A12: 30316, A13: 30315, A14: num, A15: 640, A16: 3654, A17: 36526, A18: 365245, A19: 693598, A20: 1,
    },
  }),
  sample('date_time', 'datedif', 1981, 'DATEDIF in YD mode borrows days from the month before the end date across leap years', {
    Sheet2: { A88: 0, A90: 2, A97: 323 },
  }),
  sample('mathematical', 'power', 1763, 'POWER distinguishes zero raised to zero from zero raised to a negative exponent', {
    Sheet2: { A2: 64, A3: num, A4: 1 / 9, A5: 9, A6: 1 / 9, A7: 25, A10: div },
  }),
];
