import { expect, test } from 'vitest';
import { Bench, type Entries, sheetOf } from '../formula/testing.ts';
import { calcDatabase, originalDatabase } from './database-criteria.ts';

const data: Entries = {
  A1: 'Name', B1: 'Weight', A2: 'Eva', B2: 33, A3: 'Frank', B3: 42, A4: 'Irene', B4: 42,
  A5: ',comma', B5: 4, A6: 'E', B6: 7, B7: 13, A8: '=""', B8: 17, A9: 'e7', B9: 5,
  A10: '2.5', B10: 3, A11: 2.5, B11: 11, A12: '2.50', B12: 19, D1: 'Name', E1: 'Weight',
};
const original = 'DSUM(A1:B12,"Weight",D1:E2)';

function translate(pattern: string, formula = original): string {
  const result = calcDatabase(formula, sheetOf('Main', { ...data, D2: pattern }).grid);
  expect(result).not.toBe(formula);
  expect(originalDatabase(result)).toBe(formula);
  return result;
}

test('the Calc database query follows edits to the data, then falls back to Excel criteria', async () => {
  const pattern = '[E,I].*', formula = translate(pattern);
  const bench = await Bench.of({ Main: { ...data, D2: pattern, G1: '=' + formula } });
  expect(bench.at('G1')).toBe(91);
  await bench.set({ A3: 'Eli', B2: 22 });
  expect(bench.at('G1')).toBe(122);
  await bench.set({ D2: 'F*' });
  expect(bench.at('G1')).toBe(0);
  await bench.set({ D2: 'I*' });
  expect(bench.at('G1')).toBe(42);
  await bench.set({ D2: pattern, E2: '>40' });
  expect(bench.at('G1')).toBe(0);
  const edited = formula.replace('SUM(_twRows)', 'MAX(_twRows)');
  expect(originalDatabase(edited)).toBe(edited);
});

test('whole-cell criteria distinguish empty keys, numbers and their spelling as text', async () => {
  for (const [pattern, total, records] of [
    ['E', 7, 1], ['[E-F].*', 87, 4], ['^[e-f].+$', 80, 3], ['[Ee]va', 33, 1],
    ['[A-Z]+', 124, 4], ['[A-Z]*', 154, 5], ['^$', 30, 1], ['.+', 166, 9],
    ['<>', 166, 9], ['^.{1}$', 7, 1], ['[0-9].*', 33, 3], ['2.5', 14, 2], ['2.50', 30, 2],
    ['>1', 11, 1], ['\\d.*', 133, 6], ['[\\w].*', 4, 1], ['(?-i)E.*', 0, 0],
  ] as const) {
    const counts = translate(pattern, 'DCOUNT(A1:B12,,D1:E2)');
    const bench = await Bench.of({ Main: { ...data, D2: pattern, G1: '=' + translate(pattern), G2: '=' + counts } });
    expect(bench.range('G1', 'G2').flat(), pattern).toEqual([total, records]);
  }
});

test('empty sets and single samples have distinct results in Calc database statistics', async () => {
  for (const [pattern, sample, population] of [['[X].*', 0, '#NUM!'], ['[I].*', '#NUM!', 0]] as const) {
    const formulas = Object.fromEntries(['DSTDEV', 'DVAR', 'DSTDEVP', 'DVARP'].map((fn, i) =>
      ['G' + (i + 1), '=' + translate(pattern, original.replace('DSUM', fn))]));
    const bench = await Bench.of({ Main: { ...data, ...formulas, D2: pattern } });
    expect(bench.range('G1', 'G4').flat()).toEqual([sample, sample, population, population]);
  }
});

test('skip unknown patterns, multiple criteria and formulas supplying a condition', () => {
  const cases: readonly Entries[] = [{ D2: '(a+)+$' }, { D2: '[E-F].*', E2: 42 }, { D2: '=A2' }, { D2: '' }];
  for (const conditions of cases) {
    const grid = sheetOf('Main', { ...data, ...conditions }).grid;
    expect(calcDatabase(original, grid)).toBe(original);
  }
});
