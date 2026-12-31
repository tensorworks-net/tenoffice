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

export const sheetHistory: readonly Example<Workbook>[] = [
  rows('date_time', 'datevalue', 617, 'DATEVALUE reads Jan1, 2015 as New Year’s Day', 4, 42005),
  rows('date_time', 'isoweeknum', 681, 'ISOWEEKNUM places Jan11, 2015 in the second ISO week', 3, 2),
  rows('date_time', 'eomonth', 558, 'EOMONTH counts one month from Jan11, 2015 to the last day of February', 3, 42063),
  rows('date_time', 'minute', 771, 'MINUTE rounds 10:11:59.6 to the next minute', 9, 12),
  {
    file: 'libreoffice/sc/qa/unit/data/functions/date_time/fods/timevalue.fods', issue: 'Excel 2021 TIMEVALUE',
    source: revision + 'sc/qa/unit/data/functions/date_time/fods/timevalue.fods#L553', office: true,
    title: 'Calc reads compact AM and PM suffixes and Excel requires a space',
    async check(book, stage) {
      const sheet = book.sheets[1]!, calc = await recalculate(book);
      const times = ['12:00 am', '4 PM', '12 PM'];
      assert.deepEqual(times.map((_, i) => sheet.grid.cell(i + 1, 0)?.formula), times.map((time) => 'TIMEVALUE("' + time + '")'));
      assert.deepEqual(times.map((_, i) => calc.value(1, i + 1, 0)), [0, 2 / 3, 0.5]);
      if (stage === 'office') {
        // Independently checked in Excel 2021 with the original strings.
        const grid = sheet.grid.edited({ cells: times.map((time, i) => [i + 1, 0, { formula: 'TIMEVALUE("' + time.replace(' ', '') + '")' }]) });
        const native = await recalculate({ ...book, sheets: [book.sheets[0]!, { ...sheet, grid }] });
        assert.deepEqual(times.map((_, i) => native.value(1, i + 1, 0)), [value, value, value]);
      }
    },
  },
  rows('logical', 'iferror', 1995, 'IFERROR returns zero for an omitted first argument', 19, 0),
  rows('logical', 'ifna', 1969, 'IFNA returns zero for an omitted first argument', 19, 0),
  rows('mathematical', 'asinh', 2012, 'ASINH returns an error when squaring 1.4E154 overflows', 13, num),
  rows('mathematical', 'atan2', 1928, 'ATAN2 returns a division error at the origin', 11, { error: '#DIV/0!' }),
  rows('mathematical', 'int', 2009, 'INT corrects the small shortfall from dividing 6 × 15.54 minus 77.7 by 15.54', 5, 1),
  rows('mathematical', 'lcm', 2742, 'LCM ignores a trailing omitted argument', 38, 6),
  rows('mathematical', 'roundup', 1944, 'ROUNDUP retains the excess above 0.06 in 8.06 minus 8', 14, 0.07, 2, 2, 8.23456789014),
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
