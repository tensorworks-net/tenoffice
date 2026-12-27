// The linked Calc regressions supply the formulas and inputs. Excel 2021
// evaluated the same calculations in generated workbooks, including XLSX files
// converted from generated ODS documents. Some results differ from Calc.
import assert from 'node:assert/strict';
import { formatAt } from '../../src/sheets/format.ts';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { formatValue } from '../../src/sheets/number/format.ts';
import { parseCell } from '../../src/sheets/refs.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const qa = 'sc/qa/unit/';
const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/' + qa;
type Check = Example<Workbook>['check'];
const na = { error: '#N/A' } as const, num = { error: '#NUM!' } as const, value = { error: '#VALUE!' } as const;

function ods(id: number, suite: number, line: number, title: string, check: Check, name = 'tdf' + id): Example<Workbook> {
  return {
    file: 'libreoffice/' + qa + 'data/ods/' + name + '.ods', issue: 'tdf#' + id,
    source: revision + 'subsequent_filters_test' + (suite === 1 ? '' : suite) + '.cxx#L' + line, title, office: true, check,
  };
}

function flat(group: string, name: string, line: number, title: string, check: Check): Example<Workbook> {
  const file = 'data/functions/' + group + '/fods/' + name + '.fods';
  return {
    file: 'libreoffice/' + qa + file, issue: 'Excel 2021 ' + name.toUpperCase(), source: revision + file + '#L' + line,
    title, office: true, check,
  };
}

function answers(expected: Record<string, Scalar>, arrayOnExport: readonly string[] = [], sheet = 0): Check {
  return async (book, stage) => {
    const calc = await recalculate(book);
    for (const [address, result] of Object.entries(expected)) {
      const { row, column } = parseCell(address)!;
      assert.ok(calc.formulaAt(sheet, row, column), 'Missing formula in ' + address);
      assert.deepEqual(calc.value(sheet, row, column), result, address);
      if (stage === 'office' && arrayOnExport.includes(address)) {
        const cell = book.sheets[sheet]!.grid.cell(row, column);
        assert.equal(cell?.array, address, 'Missing single-cell array in ' + address);
        assert.ok(!cell?.dynamic);
      }
    }
  };
}

export const sheetOdsExcel: readonly Example<Workbook>[] = [
  ods(100458, 2, 1190, 'A numeric zero remains distinguishable from an empty cell', async (book, stage, pages) => {
    assert.equal(book.sheets[0]!.grid.cell(0, 0)?.value, 0);
    await answers({ C1: 'contains 0' })(book, stage, pages);
  }, 'tdf100458_lost_zero_value'),
  ods(103734, 2, 1129, 'A failed HLOOKUP in an array passes its error through MAX', answers({ C1: na })),
  // In Excel the inline TRANSPOSE also changes the traversal order of the first range.
  ods(109409, 2, 1285, 'TEXTJOIN and CONCAT follow row order after each transpose', answers({
    D2: 'A1;B1;A2;B2;A3;B3', D3: 'A1;A2;A3;B1;B2;B3', D5: 'A1;A2;A3;B1;B2;B3', D6: 'A1;B1;A2;B2;A3;B3',
    G2: 'A1B1A2B2A3B3', G3: 'A1A2A3B1B2B3', G5: 'A1A2A3B1B2B3', G6: 'A1B1A2B2A3B3',
  }, ['D3', 'D6', 'G3', 'G6'])),
  ods(119533, 2, 1249, 'A half-hour break leaves 9.5 working hours after subtracting times', answers({ E1: 0.5, F1: 9.5 })),
  ods(124454, 2, 278, 'Double negation converts TEXT output in both a cell and a single-cell range', answers({ B1: '1', C1: 1, D1: 1 })),
  ods(127982, 2, 1265, 'ROW feeds successive ranks to SMALL and INDEX in a fixed array', answers({ D6: 'R1', D7: 'R6', D8: 'R7', D9: '' })),
  ods(130583, 2, 1489, 'Excel SWITCH distinguishes numbers from numeric text and treats the asterisk literally',
    answers({ B1: na, B2: na, B3: 'a', B4: 'd', B5: na })),
  ods(134234, 2, 1518, 'The weighted averages use all matching rows across sheets', answers({ B1: 3, C1: 36.54, D1: 2500 / 3 }, [], 1)),
  ods(139612, 3, 1312, 'DCOUNT with an omitted field counts a Cyrillic prefix match', answers({ B16: 1 })),
  ods(143809, 1, 471, 'Rounding each duration or each ticket to five minutes gives different billing totals',
    answers({ A1: 53700, A2: 51900 }, ['A1', 'A2'])),
  ods(144209, 2, 1157, 'General after a literal prefix shows the recalculated quotient at Excel precision', async (book) => {
    const calc = await recalculate(book), result = calc.value(0, 0, 0);
    assert.equal(result, 432423454353 / 13);
    assert.equal(formatValue(result, formatAt(book, book.sheets[0]!, 0, 0).number).text, 'AA 33263342643');
  }),
  ods(153924, 4, 1333, 'SMALL and LARGE use each array rank and reject the final blank rank', answers({
    A9: 148, A10: 144, A11: 151, A12: 154, A13: 165, A14: num,
    B9: 195, B10: 200, B11: 192, B12: 189, B13: 183, B14: num,
  })),
  ods(35636, 3, 869, 'SUMIF with empty text criteria includes blank cells', answers({ B5: 50 })),
  ods(42481, 2, 1531, 'SUMPRODUCT propagates multiplication errors but skips text in separate ranges', answers({ D10: value, D11: value, D12: 14 })),
  ods(98657, 3, 1733, 'A full-column sum ignores its text heading', answers({ B2: 285 })),
  // Toggling PrecisionAsDisplayed in Excel rounds literals immediately. Opening
  // a file with the flag already set leaves the stored input values intact.
  ods(98844, 2, 1173, 'Excel keeps stored decimals when reopening with precision as displayed', async (book, stage, pages) => {
    assert.equal(book.calculation.precisionAsDisplayed, true);
    assert.equal(book.sheets[0]!.grid.cell(1, 0)?.value, 11.8913);
    await answers({ A8: 47.6227 })(book, stage, pages);
  }),
  flat('array', 'sumproduct', 7209, 'SUMPRODUCT substitutes zero for each error across the input range', answers({
    A22: 200, A23: 200, A24: 200, A25: 200, A26: 200, A27: 200, A28: 200, A29: 200,
  }, ['A22', 'A23', 'A24', 'A25', 'A26', 'A27', 'A28', 'A29'], 1)),
  flat('array', 'transpose', 6465, 'A transposed row aligns with the column supplied to SUMPRODUCT', answers({ A6: 6 }, ['A6'], 1)),
  flat('spreadsheet', 'arraytotext', 3480, 'ARRAYTOTEXT propagates a single error and prints an error inside a range',
    answers({ A9: { error: '#DIV/0!' }, A10: '1, #DIV/0!' }, [], 1)),
];
