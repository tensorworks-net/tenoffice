// Calc treats these criteria as regular expressions. Excel 2021 gives the
// empty-selection result in every case, then matches Eva when J57 is E*.
import assert from 'node:assert/strict';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { originalDatabase } from '../../src/sheets/ods/database-criteria.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const div = { error: '#DIV/0!' } as const;
const qa = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';

function database(fn: string, line: number, pattern: string, matched: number, empty: Scalar, single: Scalar): Example<Workbook> {
  const path = 'sc/qa/unit/data/functions/database/fods/' + fn.toLowerCase() + '.fods';
  const row = fn === 'DSTDEVP' ? 6 : 5;
  return {
    file: 'libreoffice/' + path, source: qa + path + '#L' + line, issue: 'Excel 2021 ' + fn, office: true,
    title: fn + ' preserves the Calc result for ' + pattern + ' and selects only Eva after an edit to E*',
    async check(book) {
      const sheet = book.sheets[1]!;
      assert.equal(sheet.name, 'Sheet2');
      assert.equal(sheet.grid.cell(56, 9)?.value, pattern);
      assert.equal(sheet.grid.cell(5, 9)?.value, 'Eva');
      assert.equal(sheet.grid.cell(5, 13)?.value, 33);
      const formula = fn + '(J1:N' + (fn === 'DCOUNT' ? 11 : 10) + ',"Weight",J56:N57)';
      assert.equal(originalDatabase(sheet.grid.cell(row, 0)?.formula ?? ''), formula);
      const initial = await recalculate(book), actual = initial.value(1, row, 0);
      assert.ok(typeof actual === 'number' && Math.abs(actual - matched) < 1e-12, fn + ' with ' + pattern);
      // As a plain Excel formula the same criterion matches no records.
      const plain = sheet.grid.edited({ cells: [[row, 0, { formula }]] });
      const excel = await recalculate({ ...book, sheets: book.sheets.with(1, { ...sheet, grid: plain }) });
      assert.deepEqual(excel.value(1, row, 0), empty, fn + ' without the Calc translation');
      const grid = sheet.grid.edited({ cells: [[56, 9, { value: 'E*' }]] });
      const edited = await recalculate({ ...book, sheets: book.sheets.with(1, { ...sheet, grid }) });
      assert.deepEqual(edited.value(1, row, 0), single, fn + ' with E*');
      if (fn === 'DSUM') {
        // A database criterion is a prefix even with tildes. Excel treats them
        // literally until a * or ? appears in the criterion.
        for (const [criterion, sum] of [['~~', 75], ['=~~', 33], ['~~~*', 36]] as const) {
          const changed = sheet.grid.edited({ cells: [
            [5, 9, { value: '~~' }], [6, 9, { value: '~~~' }], [7, 9, { value: '~*' }], [56, 9, { value: criterion }],
          ] });
          const result = await recalculate({ ...book, sheets: book.sheets.with(1, { ...sheet, grid: changed }) });
          assert.equal(result.value(1, row, 0), sum, 'DSUM with ' + criterion);
        }
      }
    },
  };
}

export const sheetDatabase: readonly Example<Workbook>[] = [
  database('DAVERAGE', 722, '[E-F].*', 37.5, div, 33),
  database('DCOUNT', 1529, '[E,I].*', 3, 0, 1),
  database('DCOUNTA', 678, '[E-F].*', 2, 0, 1),
  database('DGET', 780, '[E].*', 33, { error: '#VALUE!' }, 33),
  database('DMAX', 786, '[E-F].*', 42, 0, 33),
  database('DMIN', 786, '[E-F].*', 33, 0, 33),
  database('DPRODUCT', 766, '[E-F].*', 1386, 0, 33),
  database('DSTDEV', 707, '[E-F].*', Math.sqrt(40.5), div, div),
  database('DSTDEVP', 632, '[E-F].*', 4.5, div, 0),
  database('DSUM', 1555, '[E,I].*', 75, 0, 33),
  database('DVAR', 830, '[E,I].*', 40.5, div, div),
  database('DVARP', 812, '[E,I].*', 20.25, div, 0),
];
