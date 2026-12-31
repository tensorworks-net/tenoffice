import { expect, test } from 'vitest';
import { createWorkbook } from '../create.ts';
import { Bench, results, sheetOf } from '../formula/testing.ts';
import { calcBeta, originalBeta } from '../formula/odf-beta.ts';
import { fods } from '../ods/index.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsx } from './index.ts';
import { writeReadable } from './formula.ts';

test('Calc beta probabilities and densities remain editable in Excel and return to native OpenFormula', async () => {
  // Excel 16.0 build 20326 recalculated 69 Calc controls and these changes in both files.
  const pdf = 'BETADIST(A1,B1,C1,E1,F1,D1)', cdf = 'BETADIST(A1,B1,C1,E1,F1)', modern = 'BETA.DIST(A1,B1,C1,D1,E1,F1)';
  const sheet = sheetOf('Data', { A1: 1.1, B1: 1, C1: 0.5, D1: 0, E1: 0, F1: 1, G1: '=' + pdf, H1: '=' + cdf, I1: '=' + modern });
  const book = { ...createWorkbook(), sheets: [sheet], dialect: 'opendocument' as const };
  for (const codec of [xlsx, xlsb]) {
    const copy = await codec.read!(await codec.write!(book));
    const bench = await Bench.of(copy.sheets);
    expect(bench.range('G1', 'I1')).toEqual([[0, 1, '#VALUE!']]);
    await bench.set({ A1: 0 });
    expect(bench.at('G1')).toBe(0.5);
    expect(bench.at('I1')).toBe(0.5);
    await bench.set({ B1: 0.5 });
    expect(bench.at('G1')).toBe('#VALUE!');
    await bench.set({ A1: 1.1, D1: 1 });
    expect(bench.at('G1')).toBe(1);
    expect(bench.at('I1')).toBe('#VALUE!');
    await bench.set({ A1: 1, E1: 1 });
    expect(bench.at('G1')).toBe('#VALUE!');
    expect(bench.at('I1')).toBe('#NUM!');
    const saved = await fods.read!(await fods.write!(copy));
    expect([6, 7, 8].map((i) => saved.sheets[0]!.grid.cell(0, i)?.formula)).toEqual([pdf, cdf, modern]);
  }
});

test('blank beta arguments, moved inputs and custom expressions keep their meanings', async () => {
  const answers = {
    'BETADIST(0.5,1,1,)': 0.5, 'BETADIST(0.5,1,1,,)': '#VALUE!', 'BETA.DIST(0.5,1,1,FALSE,,2)': 0.5,
    'BETA.DIST(0.5,1,1,,0,1)': 1, 'BETA.DIST(,1,1,FALSE,0,1)': 1, 'BETA.DIST(0.5,,1,FALSE,0,1)': '#VALUE!',
    'BETA.DIST(0,1,1,FALSE,-2,2)': 0.25, 'BETADIST(2,1,1)': 1,
    'BETADIST(0.5,1,1,,2,FALSE)': 0.5, 'BETADIST(0.5,1,1,0,1,)': 1,
    'BETA.DIST(0.5,1,1,FALSE,0,)': '#VALUE!', 'BETADIST(0.5,1,1,0,,FALSE)': '#VALUE!',
  };
  const translated = Object.fromEntries(Object.entries(answers).map(([formula, expected]) => {
    const file = calcBeta(formula);
    expect(originalBeta(file)).toBe(formula);
    return [file, expected];
  }));
  expect(await results(translated)).toEqual(translated);
  const source = 'BETADIST(A1,1,1)', converted = calcBeta(source);
  expect(originalBeta(converted.replace('A1', 'A3'))).toBe('BETADIST(A3,1,1)');
  const edited = converted.replace('_twX<_twL', '_twX<=_twL');
  expect(originalBeta(edited)).toBe(edited);
  expect(writeReadable(source, { fromOdf: false })).toBe(source);
  for (const plain of ['BETADIST(0.25,3,4)', 'LET(BETADIST,LAMBDA(x,x),BETADIST(A1,1,1))', '"BETADIST(A1,1,1)"'])
    expect(calcBeta(plain)).toBe(plain);
});
