import { expect, test } from 'vitest';
import { Calculation } from './calculation.ts';
import { evaluate } from './index.ts';
import { argumentAt, functionInfo } from './metadata/index.ts';
import { isForSeveral } from './several.ts';
import { Bench, sheetOf, workbookOf } from './testing.ts';
import { callAt, completionsAt, placesIn } from './typing.ts';

// The cursor is at the |.
const call = (typed: string) => {
  const found = callAt(typed.replace('|', ''), typed.indexOf('|'));
  return found && `${found.name}@${found.at}:${found.argument}`;
};

test('knows the function and the argument the cursor is in', () => {
  expect(call('=SUM(|')).toBe('SUM@1:0');
  expect(call('=SUM(1,|')).toBe('SUM@1:1');
  expect(call('=IF(SUM(1,2)>2,|"a,b(",)')).toBe('IF@1:1');
  expect(call('=IF(SUM(1,2|)>2')).toBe('SUM@4:1');
  expect(call('=IF({1,2,3},"a(b|')).toBe('IF@1:1');
  expect(call('=SUM((A1,B1|),2)')).toBe('SUM@1:0');
  expect(call('=SUM(1)|')).toBeUndefined();
  expect(call('=SU|M(1)')).toBeUndefined();
});

test('knows which argument is meant where they repeat', () => {
  const name = (of: string, index: number) => {
    const info = functionInfo(of)!, at = argumentAt(info, index);
    return at === undefined ? undefined : info.args[at]!.name;
  };
  expect(name('VLOOKUP', 3)).toBe('range_lookup');
  expect(name('VLOOKUP', 4)).toBeUndefined();
  expect([2, 3, 4, 5, 6].map((index) => name('SUMIFS', index))).toEqual(['criteria1', 'criteria_range2', 'criteria2', 'criteria_range2', 'criteria2']);
});

const table = { id: 't', name: 'Prices', range: 'A1:B3', columns: [{ name: 'Item' }, { name: 'Price #1' }] };
const book = workbookOf([sheetOf('One', { A1: 'Item', B1: 'Price #1', A2: 1, B2: 2 }, { tables: [table] }), sheetOf('Two', { A1: 5 })], {
  names: [{ name: 'Premium', formula: 'One!$A$1:$B$2' }, { name: 'Private', formula: '1', sheet: 'Two' }, { name: 'Premier', formula: '1', hidden: true }],
});

test('completes functions, names, tables and their columns', () => {
  const items = (typed: string, sheet = 0) => completionsAt(typed, typed.length, { workbook: book }, sheet)?.items.map(({ text }) => text);
  expect(items('=1+pr')?.slice(0, 4)).toEqual(['Premium', 'Prices', 'PRICE', 'PRICEDISC']);
  expect(items('=pr', 1)?.slice(0, 2)).toEqual(['Premium', 'Private']);
  expect(items('=Prices[p')).toEqual(["Price '#1"]);
  expect(items('=Prices[[#h')).toEqual(['#Headers']);
  expect(items('=Prices[Item]')).toBeUndefined();
  expect(items('="su')).toBeUndefined();
  expect(items('=12')).toBeUndefined();
});

test('finds the places in a formula, with one color for each', async () => {
  const { calculation } = await Bench.of(book.sheets, book);
  const typed = '=A1+Two!B2:C3+$A$1+Premium+Prices[Item]+"A1"+LOG(';
  const places = placesIn(typed, { sheet: 0, row: 4, column: 0 }, calculation);
  expect(places.map(({ at, end, color }) => `${typed.slice(at, end)} ${color}`)).toEqual(['A1 0', 'Two!B2:C3 1', '$A$1 0', 'Premium 2', 'Prices[Item] 3']);
  expect(places[1]!.areas).toEqual([{ sheet: 1, top: 1, left: 1, bottom: 2, right: 2 }]);
});

test('knows which formulas have to spill', async () => {
  const { calculation } = await Bench.of([sheetOf('One', { A1: '=SUM(1)', A2: '=SORT(B1:B2)', A3: '=IF(1,2)', A4: '=SUMPRODUCT(1)', A5: '=INDEX(B1:B2,1)', A6: '=ABS(1)', A7: '=N(1)' })], {
    names: [{ name: 'List', formula: 'One!$A$1:$A$9' }, { name: 'Rate', formula: 'One!$A$1' }],
  });
  const several = (formula: string) => isForSeveral(formula, 0, calculation);
  for (const formula of ['A1+1', 'SUM(A1:A9)', 'SUM(List)', 'Rate*2', 'SUMPRODUCT(A1:A9,B1:B9)', 'IF(A1>1,SUM(A1:A9),2)', 'INDEX(A1:A9,2)', 'SUMPRODUCT(ROW(A1:A9))', 'SUM(IF({1,2},1))', 'XLOOKUP(1,A1:A9,B1:B9)',
    'OFFSET(A1,1,0)', '@A1:A9', 'SUM({1,2}+0', 'LET(x,A1:A9,SUM(x))']) {
    expect([formula, several(formula)]).toEqual([formula, false]);
  }
  for (const formula of ['A1:A9', 'A1:A9*2', 'SUM(A1:A9*2)', 'List', 'ABS(A1:A9)', 'SORT(A1:A9)', 'IF(A1:A9>1,1,2)', 'IF(A1>1,A1:A9)', 'A1#', 'INDEX(A1:A9,B1)', 'SUMPRODUCT(A1:A9*2)', 'SUM(ROW(A1:A9))', 'SUM(IFERROR(1,A1:A9))', 'SUM(N({1,2}))',
    'SUM(TRANSPOSE(A1:A9))', 'XLOOKUP(1,A1:A9,B1:C9)', 'SWITCH(A1,1,2)', '{1,2}', 'LET(x,A1:A9,x)']) {
    expect([formula, several(formula)]).toEqual([formula, true]);
  }
});

test('which formulas are for several cells is known before anything is calculated', () => {
  const calculation = new Calculation(workbookOf([sheetOf('One', { A1: 1, A2: 2 })]));
  expect(['SEQUENCE(3)', 'A1:A2*2', 'SUM(A1:A2)'].map((formula) => isForSeveral(formula, 0, calculation))).toEqual([true, true, false]);
});

test('evaluates a formula without a cell, loading what it needs', async () => {
  expect(await evaluate(book, 'SUM(A2:B2)*Two!A1', { sheet: 0, row: 9, column: 9 })).toBe(15);
  expect(await evaluate(book, 'BESSELJ(0,0)&INDIRECT("ROMAN(4)")', { sheet: 0, row: 0, column: 0 })).toEqual({ error: '#REF!' });
});
