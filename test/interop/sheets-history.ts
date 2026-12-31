// Linked Calc cases provide the inputs. Expected values are from the corresponding
// formulas in generated Excel 2021 workbooks, including rows where Calc differs.
import assert from 'node:assert/strict';
import type { Scalar, Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import type { Example } from './example.ts';

const revision = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const value = { error: '#VALUE!' } as const;
const num = { error: '#NUM!' } as const;
// Saving FODS uses the standard OpenFormula names for these Microsoft extensions.
const openFormula = new Map([
  ['BETA.INV', 'BETAINV'], ['BINOM.INV', 'CRITBINOM'], ['EXPON.DIST', 'EXPONDIST'], ['POISSON.DIST', 'POISSON'],
]);

function rows(
  group: string, name: string, line: number, title: string, first: number, ...expected: Scalar[]
): Example<Workbook> {
  const path = 'sc/qa/unit/data/functions/' + group + '/fods/' + name + '.fods';
  const fn = name.toUpperCase();
  return {
    file: 'libreoffice/' + path, issue: 'Excel 2021 ' + fn, source: revision + path + '#L' + line, title, office: true,
    async check(book, stage) {
      const calc = await recalculate(book), { grid } = book.sheets[1]!;
      const call = stage === 'saved' ? openFormula.get(fn) ?? fn : fn;
      for (const [i, result] of expected.entries()) {
        const row = first + i, cell = grid.cell(row - 1, 0);
        assert.ok(cell?.formula?.startsWith(call + '('), 'Missing ' + call + ' in A' + row);
        assert.deepEqual(calc.value(1, row - 1, 0), result, 'A' + row);
      }
    },
  };
}

// A Calc formula may need a different expression to preserve the answer in Excel. Also run
// the unmodified arguments in the XLSX workbook against their independently measured Excel 2021 values.
function nativeRows(
  group: string, name: string, line: number, title: string, first: number, rows: readonly [argument: string, calc: Scalar, excel: Scalar][],
): Example<Workbook> {
  const path = 'sc/qa/unit/data/functions/' + group + '/fods/' + name + '.fods', fn = name.toUpperCase();
  return {
    file: 'libreoffice/' + path, issue: 'Excel 2021 ' + fn, source: revision + path + '#L' + line, title, office: true,
    async check(book, stage) {
      const sheet = book.sheets[1]!, calc = await recalculate(book);
      for (const [i, [, expected]] of rows.entries()) {
        const row = first + i;
        assert.ok(sheet.grid.cell(row - 1, 0)?.formula, 'Missing formula in A' + row);
        assert.deepEqual(calc.value(1, row - 1, 0), expected, 'A' + row);
      }
      if (stage !== 'office') return;
      const grid = sheet.grid.edited({ cells: rows.map(([arg], i) => [first + i - 1, 0, { formula: fn + '(' + arg + ')' }]) });
      const native = await recalculate({ ...book, sheets: book.sheets.map((s) => s === sheet ? { ...sheet, grid } : s) });
      for (const [i, [, , expected]] of rows.entries())
        assert.deepEqual(native.value(1, first + i - 1, 0), expected, 'Native Excel A' + (first + i));
    },
  };
}

export const sheetHistory: readonly Example<Workbook>[] = [
  ...([
    ['SEARCH', 1002, 'SEARCH finds the first of several words and preserves Unicode positions', [[3, 6], [4, 2], [23, 3], [24, 8], [26, 3]]],
    // Calc and the DBCS form of SEARCHB count Hangul Jamo as two bytes in A32.
    // Excel with a single-byte default language returns character position 10.
    ['SEARCHB', 1491, 'SEARCHB finds a later alternative and counts bytes before a Hangul match', [[31, 5], [32, 19]]],
  ] as const).map(([name, line, title, values]): Example<Workbook> => {
    const path = 'sc/qa/unit/data/functions/text/fods/' + name.toLowerCase() + '.fods';
    return {
      file: 'libreoffice/' + path, source: revision + path + '#L' + line, issue: 'Calc ' + name, title, office: true,
      async check(book, stage) {
        const calc = await recalculate(book), sheet = book.sheets[1]!;
        for (const [row, expected] of values) {
          const cell = sheet.grid.cell(row - 1, 0);
          assert.ok(cell?.formula?.includes(name + '('));
          if (stage === 'read') assert.equal(cell?.value, expected, 'Calc cache A' + row);
          assert.equal(calc.value(1, row - 1, 0), expected, 'A' + row);
        }
      },
    };
  }),
  rows('date_time', 'datevalue', 617, 'DATEVALUE reads Jan1, 2015 as New Year’s Day', 4, 42005),
  rows('date_time', 'isoweeknum', 681, 'ISOWEEKNUM places Jan11, 2015 in the second ISO week', 3, 2),
  rows('date_time', 'eomonth', 558, 'EOMONTH counts one month from Jan11, 2015 to the last day of February', 3, 42063),
  nativeRows('date_time', 'date', 730, 'Calc DATE starts its two-digit years in 1930 and counts continuously through 1900', 2, [
    ['1983,1,31', 30347, 30347], ['year,month,day', 30347, 30347], ['J4,J5,J6', 30347, 30347],
    ['J4,,J6', 30316, 30316], [',J5,J6', value, 31], ['J4,J5,', 30316, 30316], ['L6,L5,L4', 37410, 37410],
    ['0,12,31', 36891, 366], ['0,13,31', 36922, 397], ['J4,0,J6', 30316, 30316], ['J4,J5,0', 30316, 30316],
    ['J4,J5,-1', 30315, 30315], ['0,0,0', 36494, num], ['1,10,1', 37165, 640], ['10,1,1', 40179, 3654],
    ['100,1,1', value, 36526], ['1000,1,1', value, 365245], ['1899,1,1', -363, 693598], ['1900,1,1', 2, 1],
  ]),
  nativeRows('date_time', 'minute', 771, 'At 10:11:59.6 Calc keeps minute 11 and Excel rounds up to 12', 9, [['J9', 11, 12]]),
  nativeRows('date_time', 'year', 559, 'Calc counts dates back through 1899 and Excel starts at serial zero', 2, [
    ['1', 1899, 1900], ['2', 1900, 1900], ['J4', 1991, 1991], ['one', 1899, 1900], ['K5', 1899, 1900],
    ['0', 1899, 1900], ['-1', 1899, num],
  ]),
  nativeRows('date_time', 'timevalue', 553, 'Calc reads compact AM and PM suffixes and Excel requires a space', 2, [
    ['"12:00am"', 0, value], ['"4PM"', 2 / 3, value], ['"12PM"', 0.5, value],
  ]),
  rows('logical', 'iferror', 1995, 'IFERROR returns zero for an omitted first argument', 19, 0),
  rows('logical', 'ifna', 1969, 'IFNA returns zero for an omitted first argument', 19, 0),
  rows('mathematical', 'asinh', 2012, 'ASINH returns an error when squaring 1.4E154 overflows', 13, num),
  rows('mathematical', 'atan2', 1928, 'ATAN2 returns a division error at the origin', 11, { error: '#DIV/0!' }),
  rows('mathematical', 'int', 2009, 'INT corrects the small shortfall from dividing 6 × 15.54 minus 77.7 by 15.54', 5, 1),
  nativeRows('mathematical', 'lcm', 2742, 'Calc uses zero for the omitted last factor and Excel ignores it', 38, [['6,', 0, 6]]),
  rows('mathematical', 'roundup', 1944, 'ROUNDUP retains the excess above 0.06 in 8.06 minus 8', 14, 0.07, 2, 2, 8.23456789014),
  nativeRows('text', 'asc', 1896, 'Calc maps the horizontal bar to ｰ and Excel keeps ―', 47, [['M8', 'ｰ', '―']]),
  rows('text', 'textjoin', 1287, 'TEXTJOIN includes zero from a formula referring to an empty cell', 13, 'A-0-C'),
  rows('financial', 'ddb', 1439, 'DDB gives zero depreciation for an asset with zero initial cost', 22, 0),
  rows('financial', 'mirr', 1352, 'MIRR returns minus one for an all-negative cash flow', 14, -1),
  rows('financial', 'pmt', 1912, 'PMT rejects a rate of minus one for a 36-period loan', 15, num, num),
  rows('financial', 'tbillprice', 2206, 'TBILLPRICE counts 184 days from July 14 to January 14', 4, 97.95555555555555),
  rows('financial', 'xnpv', 2653, 'XNPV rejects zero and negative discount rates', 4, num, num, num),
  rows('statistical', 'beta.inv', 3320, 'BETA.INV rejects probabilities of zero, 1.5 and one', 12, num, num, num),
  rows('statistical', 'binom.inv', 3111, 'BINOM.INV rejects probability and alpha endpoints', 12, num, num, num, num),
  rows('statistical', 'expon.dist', 3068, 'EXPON.DIST rejects a negative sample', 8, num),
  rows('statistical', 'f.inv', 3159, 'OpenFormula FINV maps to F.INV and returns zero for zero probability', 13, 0),
  rows('statistical', 'geomean', 3388, 'GEOMEAN rejects zero among positive values', 2, num),
  rows('statistical', 'hypgeom.dist', 4065, 'HYPGEOM.DIST returns zero when successes exceed sample size', 24, 0, 0),
  rows('statistical', 'negbinomdist', 3548, 'NEGBINOMDIST allows zero failures before the first success', 17, 0.5),
  rows('statistical', 'poisson.dist', 10763, 'POISSON.DIST gives zero probability for 148 events at zero mean', 326, 0),
  rows('statistical', 'vara', 4534, 'VARA rejects a direct nonnumeric text argument', 20, value),
];
