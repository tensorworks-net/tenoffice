import { expect, test } from 'vitest';
import { apply, type Op } from '../../core/document/op.ts';
import type { Workbook } from '../model.ts';
import { parseCell } from '../refs.ts';
import { Calculation } from './calculation.ts';
import { parse } from './parse.ts';
import { print } from './print.ts';
import { Bench, sheetOf, spillOf, workbookOf } from './testing.ts';

test('formulas are calculated after what they use', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=B1+1', B1: '=C1*2', C1: 3, D1: '=SUM(A1:C1)' } });
  expect(bench.range('A1', 'D1')).toEqual([[7, 6, 3, 16]]);
});

test('the results in the file are used until something changes', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: { formula: 'A1+1', value: 99 }, C1: { formula: 'B1+1', value: 100 } } });
  expect(bench.range('B1', 'C1')).toEqual([[99, 100]]);
  await bench.set({ A1: 5 });
  expect(bench.range('B1', 'C1')).toEqual([[6, 7]]);
});

test('individual refresh requests wait for one another and leave an ordinary dependency graph after opening', async () => {
  const marked = (formula: string) => ({ formula, value: 99, extra: '<x:c ca="1"/>' });
  const bench = await Bench.of({ Sheet1: {
    A1: 5, B1: marked('A1*2'), B2: marked('A1*3'), C1: marked('SUM(B1:B2)'), C2: marked('C1+1'),
    D1: { formula: 'C1+1', value: 88 }, D2: marked('MINE()'),
  } });
  expect(bench.range('A1', 'D2')).toEqual([[5, 10, 25, 88], [undefined, 15, 26, 99]]);
  await bench.set({ A1: 2 });
  expect(bench.range('A1', 'D2')).toEqual([[2, 4, 10, 11], [undefined, 6, 11, 99]]);
});

test('an edit recalculates only what it reaches', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: '=A1+1', C1: '=B1+1', A2: 1, B2: '=A2+1', D1: '=SUM(A1:A9)' } });
  expect(await bench.set({ A2: 10 })).toEqual(['A2', 'B2', 'D1']);
  expect(bench.range('A1', 'D2')).toEqual([[1, 2, 3, 11], [10, 11, undefined, undefined]]);
});

test('formulas come and go', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: '=A1*2' } });
  await bench.set({ C1: '=B1+A1', B1: '=A1*3' });
  expect(bench.at('C1')).toBe(4);
  await bench.set({ B1: null });
  expect(bench.at('C1')).toBe(1);
  await bench.set({ A1: 'x' });
  expect(bench.at('C1')).toBe('#VALUE!');
});

test('a range has the cells that come into it later', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: '=SUM(A:A)', B2: '=SUM(A1:A1000)', B3: '=COUNTA(1:1)' } });
  await bench.set({ A500: 2, D1: 'x' });
  expect(bench.range('B1', 'B3')).toEqual([[3], [3], [3]]);
});

test('OFFSET and INDIRECT wait for what they turn out to read', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=OFFSET(C1,0,1)', B1: '=INDIRECT("D"&1)', C1: 1, D1: '=E1+1', E1: '=1+1' } });
  expect(bench.range('A1', 'B1')).toEqual([[3, 3]]);
  await bench.set({ E1: 10 });
  expect(bench.range('A1', 'B1')).toEqual([[11, 11]]);
});

test('a circle is 0 and known, unless the workbook iterates', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=B1+1', B1: '=A1+1', C1: '=A1+5', D1: '=D1' } });
  expect(bench.range('A1', 'D1')).toEqual([[0, 0, 5, 0]]);
  expect(bench.calculation.circular.size).toBe(3);
  await bench.set({ B1: 1 });
  expect(bench.range('A1', 'C1')).toEqual([[2, 1, 7]]);
  expect(bench.calculation.circular.size).toBe(1);
  const iterating = await Bench.of({ Sheet1: { A1: '=A1/2+1', B1: '=A1*10' } }, { calculation: { iterate: true, maxChange: 1e-9 } });
  expect(iterating.at('A1')).toBeCloseTo(2, 8);
  expect(iterating.at('B1')).toBeCloseTo(20, 7);
});

test('only a branch that is taken can make a circle', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=IF(TRUE,1,B1)', B1: '=A1+1' } });
  expect(bench.range('A1', 'B1')).toEqual([[1, 2]]);
  expect(bench.calculation.circular.size).toBe(0);
});

test('a long chain does not overflow the stack, in whatever order it is', async () => {
  const cells: Record<string, string | number> = { A3000: 1 };
  for (let row = 1; row < 3000; row++) cells[`A${row}`] = row % 2 ? `=A${row + 1}+1` : `=OFFSET(A${row},1,0)+1`;
  expect((await Bench.of({ Sheet1: cells })).at('A1')).toBe(3000);
});

test('arrays spill, and move out of the way', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '#=SEQUENCE(3)', B1: '=SUM(A1#)', C1: '=A3' } });
  expect(bench.range('A1', 'C3')).toEqual([[1, 6, 3], [2, undefined, undefined], [3, undefined, undefined]]);
  await bench.set({ A2: 'x' });
  expect(bench.range('A1', 'C3')).toEqual([['#SPILL!', '#SPILL!', 0], ['x', undefined, undefined], [undefined, undefined, undefined]]);
  await bench.set({ A2: null });
  expect(bench.range('A1', 'C1')).toEqual([[1, 6, 3]]);
  await bench.set({ A1: '#=SEQUENCE(2)' });
  expect(bench.range('A1', 'C3')).toEqual([[1, 3, 0], [2, undefined, undefined], [undefined, undefined, undefined]]);
});

test('only one cell can be asked for what it fills', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '#=SEQUENCE(3)', B1: '=SUM(A1#)', B2: '=SUM(A1:A3#)', B3: '=SUM((A1,B1)#)', B4: '=SUM(A2#)', B5: '=SUM(INDEX(A1:A3,1)#)' } });
  expect(bench.range('B1', 'B5')).toEqual([[6], ['#REF!'], ['#REF!'], ['#REF!'], [6]]);
});

test('formulas of before arrays spilled take the value of their row or column', async () => {
  const cells = { A1: 1, A2: 2, A3: 3, B2: '=A1:A3*10', C2: '=@A1:A3', B9: '=A1:A3', D1: { formula: 'A1:A3*10', array: 'D1:D4' }, E1: { formula: 'SUM(A1:A3*2)', array: 'E1' }, F1: '=SUM(A1:A3*2)' };
  const bench = await Bench.of({ Sheet1: cells });
  expect([bench.at('B2'), bench.at('C2'), bench.at('B9'), bench.at('E1'), bench.at('F1')]).toEqual([20, 2, '#VALUE!', 12, 2]);
  expect(bench.range('D1', 'D4')).toEqual([[10], [20], [30], ['#N/A']]);
});

test('FORMULATEXT distinguishes a spill anchor, a spill result and each cell of a fixed array', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: '#=SEQUENCE(3)', B1: { formula: '{11;22;33}', array: 'B1:B3' }, C1: { formula: '1', array: 'C1' },
    D1: '#=FORMULATEXT(A1#)', E1: '#=FORMULATEXT(B1:B3)', F1: '=FORMULATEXT(C1)',
    G1: '#=ISFORMULA(A1#)', H1: '#=ISFORMULA(B1:B3)',
  } });
  expect(bench.range('D1', 'E3')).toEqual([
    ['=SEQUENCE(3)', '{={11;22;33}}'], ['#N/A', '{={11;22;33}}'], ['#N/A', '{={11;22;33}}'],
  ]);
  expect(bench.at('F1')).toBe('{=1}');
  expect(bench.range('G1', 'H3')).toEqual([[true, true], [false, true], [false, true]]);
});

test('FORMULATEXT displays legacy implicit intersections where Excel puts them and keeps the stored formulas', async () => {
  // Compared with Excel 16.0 build 20326 using Range.Formula, Formula2 and FORMULATEXT.
  const pairs: [string, string][] = [
    ['A1:A3', '@A1:A3'], ['(A1:A3)', '(@A1:A3)'], ['A1#', '@A1#'], ['@A1#', '@A1#'], ['-A1:A3', '-@A1:A3'],
    ['LEN(A1:A3)', 'LEN(@A1:A3)'], ['SUM(A1:A3)', 'SUM(A1:A3)'], ['SUM(A1:A3*2)', 'SUM(@A1:A3*2)'],
    ['SUMPRODUCT(A1:A3*2)', 'SUMPRODUCT(A1:A3*2)'], ['SUM({1,2,3}*2)', 'SUM({1,2,3}*2)'],
    ['SUMPRODUCT(IFERROR(A1:A3,0))', 'SUMPRODUCT(IFERROR(@A1:A3,0))'],
    ['SUMPRODUCT(IF(A1:A3>0,A1:A3,0))', 'SUMPRODUCT(IF(@A1:A3>0,A1:A3,0))'],
    ['@(-A1:A3)', '@(-A1:A3)'], ['IFERROR(SEQUENCE(2),0)', '@IFERROR(SEQUENCE(2),0)'],
    ['IF(A1:A3>0,A1:A3,0)', '@IF(@A1:A3>0,A1:A3,0)'], ['IFERROR(A1:A3,0)', 'IFERROR(@A1:A3,0)'],
    ['ROW(A1:A3)', '@ROW(A1:A3)'], ['SUM(ROW(A1:A3))', 'SUM(@ROW(A1:A3))'],
    ['ISFORMULA(A1:A3)', '@ISFORMULA(A1:A3)'], ['FORMULATEXT(A1:A3)', '@FORMULATEXT(A1:A3)'],
    ['INDEX(A1:A3,0)', '@INDEX(A1:A3,0)'], ['INDEX(A1:A3,2)', 'INDEX(A1:A3,2)'],
    ['SEQUENCE(3)', '@SEQUENCE(3)'], ['TRANSPOSE(A1:A3)', '@TRANSPOSE(@A1:A3)'],
    ['A1:C3 B2:C2', '@A1:C3 B2:C2'], ['(A1,A3)', '(A1,A3)'],
  ];
  const cells: Record<string, string> = { A1: '#=SEQUENCE(3)' };
  pairs.forEach(([formula], i) => {
    cells['F' + (i + 1)] = '=' + formula;
    cells['G' + (i + 1)] = `=FORMULATEXT(F${i + 1})`;
  });
  const bench = await Bench.of({ Sheet1: cells });
  pairs.forEach(([formula, displayed], i) => {
    expect(bench.at('G' + (i + 1)), formula).toBe('=' + displayed);
    expect(bench.calculation.formulaAt(0, i, 5)).toBe(formula);
  });
});

test('Excel legacy formulas intersect ranges inside TRANSPOSE and SUMPRODUCT branches at the formula row', async () => {
  const columns = [
    'SUM(TRANSPOSE(A1:A2))', 'SUMPRODUCT(IFERROR(A1:A2,0))', 'SUMPRODUCT(IF(A1:A2>0,A1:A2,0))',
    'SUMPRODUCT(TRANSPOSE(A1:A2))', 'SUMPRODUCT(IF(TRUE,A1:A2,0))', 'SUM(TRANSPOSE({2;5}))',
  ];
  const cells: Record<string, number | string | { formula: string; array: string }> = { A1: 2, A2: 5 };
  columns.forEach((formula, i) => {
    const col = 'BCDEFG'[i]!;
    for (const row of [1, 2, 3]) cells[col + row] = '=' + formula;
    cells[col + '4'] = '#=' + formula;
    cells[col + '5'] = { formula, array: col + '5' };
  });
  const excel = await Bench.of({ Sheet1: cells }), calc = await Bench.of({ Sheet1: cells }, { dialect: 'opendocument' });
  const all = [7, 7, 7, 7, 7, 7];
  expect(excel.range('B1', 'G5')).toEqual([
    [2, 2, 7, 2, 7, 7], [5, 5, 7, 5, 7, 7], ['#VALUE!', 0, '#VALUE!', '#VALUE!', 7, 7], all, all,
  ]);
  expect(calc.range('B1', 'G5')).toEqual([all, all, all, all, all]);
});

test('omitted items in a defined array are zero on import, without changing quoted text or ragged arrays', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: { formula: 'Holes', array: 'A1:C2' }, A3: '=BadSize', A4: '=Optional', A5: '=INDEX(Explicit,1,2)',
  } }, { names: [
    { name: 'Holes', formula: '{ ,"in,,quotes",3;4,, }' },
    { name: 'BadSize', formula: '{1,,3;4,5}' },
    { name: 'Optional', formula: 'IF(TRUE,,99)' },
    { name: 'Explicit', formula: '{1,#N/A,3}' },
  ] });
  expect(bench.range('A1', 'C2')).toEqual([[0, 'in,,quotes', 3], [4, 0, 0]]);
  expect(bench.range('A3', 'A5')).toEqual([['#NAME?'], [0], ['#N/A']]);
});

test('ROW and COLUMN without arguments enumerate the cells of a fixed array formula', async () => {
  const bench = await Bench.of({ Sheet1: {
    F9: { formula: 'COLUMN()', array: 'F9:H11' },
    A15: { formula: 'ROW()', array: 'A15:A17' },
    B15: { formula: 'ROW()+COLUMN()', array: 'B15:C17' },
    D15: { formula: 'SUM(ROW())', array: 'D15:D17' },
    E15: { formula: 'ROW(A1)', array: 'E15:E17' },
    F15: { formula: 'ROW(C4:C6)', array: 'F15:F17' },
    G15: '#=SEQUENCE(3)+ROW()',
  } });
  expect(bench.range('F9', 'H11')).toEqual([[6, 7, 8], [6, 7, 8], [6, 7, 8]]);
  expect(bench.range('A15', 'G17')).toEqual([
    [15, 17, 18, 48, 1, 4, 16],
    [16, 18, 19, 48, 1, 5, 17],
    [17, 19, 20, 48, 1, 6, 18],
  ]);
});

test('@ takes the value beside a range, and the first of an array', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 4, A2: 7, A3: 8, B2: '=@A1:A3', C2: '=@(A1:A3+0)', D2: '=@SEQUENCE(3)*2' } });
  expect(bench.range('B2', 'D2')).toEqual([[7, 4, 2]]);
});

test('there is a formula only in the cell from which it spills', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '#=SEQUENCE(2)', B1: { formula: 'A1:A2*2', array: 'B1:B2' }, C1: '=ISFORMULA(A1)', C2: '=ISFORMULA(A2)', D2: '=ISFORMULA(B2)' } });
  expect(bench.range('C1', 'D2')).toEqual([[true, undefined], [false, true]]);
});

test('the results in the file also stay when functions are loaded, and where they cannot be calculated', async () => {
  const cells = { A1: 1, B1: { formula: 'SUM(A1,1)', value: 99 }, C1: { formula: 'CUBEVALUE("x")', value: 5 }, D1: { formula: 'MyVba(A1)', value: 7 }, E1: '=C1+D1', F1: '=MyVba(1)' };
  const kept = await Bench.of({ Sheet1: cells });
  expect(kept.range('B1', 'F1')).toEqual([[99, 5, 7, 12, '#NAME?']]);
  await kept.set({ A1: 2 });
  expect(kept.range('B1', 'F1')).toEqual([[3, 5, '#NAME?', '#NAME?', '#NAME?']]);
  const all = await Bench.of({ Sheet1: cells }, { calculation: { fullOnLoad: true } });
  expect(all.range('B1', 'F1')).toEqual([[2, 5, 7, 12, '#NAME?']]);
});

test('a range gives the value that is in the row or the column of the formula, or in both', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: 2, A2: 3, B2: 4 }, Sheet2: { A1: '=Sheet1!A1:B2', B2: '=Sheet1!A1:B2*10', B3: '=Sheet1!A1:B2', A3: '=Sheet1!A2:B2', C2: '=Sheet1!B1:B2' } });
  expect(['A1', 'B2', 'B3', 'A3', 'C2'].map((cell) => bench.at(cell, 1))).toEqual([1, 40, '#VALUE!', 3, 4]);
});

test('built-in names, also as files write them', async () => {
  const bench = await Bench.of([sheetOf('Sheet1', { A1: 1, A2: 2, B1: '=SUM(_xlnm.Print_Area)', B2: '=SUM(Print_Area)' })], { names: [{ name: 'Print_Area', formula: 'Sheet1!$A$1:$A$2', sheet: 'Sheet1' }] });
  expect(bench.range('B1', 'B2')).toEqual([[3], [3]]);
});

test('what cannot be calculated here keeps its result when sheets and rows move', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B3: { formula: 'MyVba(A1)+ROW()', value: 7 }, C3: '=B3*2' }, Sheet2: {} });
  await bench.apply({ path: ['sheets'], move: 0, count: 1, to: 1 });
  expect([bench.at('B3', 1), bench.at('C3', 1)]).toEqual([7, 14]);
  await bench.apply({ path: ['sheets', 1, 'grid'], edit: { insert: 'rows', at: 1, count: 1 } }, { path: ['sheets', 1, 'grid'], edit: { cells: [[3, 2, { formula: 'B4*2' }]] } });
  expect([bench.at('B4', 1), bench.at('C4', 1)]).toEqual([7, 14]);
  const grid = ['sheets', 1, 'grid'];
  await bench.apply({ path: grid, edit: { insert: 'rows', stretches: [[1, 1], [2, 2]] } }, { path: grid, edit: { cells: [[6, 2, { formula: 'B7*2' }]] } });
  expect([bench.at('B7', 1), bench.at('C7', 1)]).toEqual([7, 14]);
  await bench.apply({ path: grid, edit: { delete: 'rows', stretches: [[1, 1], [3, 1]] } }, { path: grid, edit: { cells: [[4, 2, { formula: 'B5*2' }]] } });
  expect([bench.at('B5', 1), bench.at('C5', 1)]).toEqual([7, 14]);
});

test('what a formula no longer spills into does not come back from the file when rows come', async () => {
  const saved = { formula: 'FILTER(A1:A3,A1:A3>1)', array: 'C1:C2', dynamic: true, value: 2 };
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, A3: 3, C1: saved, C2: { value: 3 }, D2: { formula: 'C2', value: 3 } } }), grid = ['sheets', 0, 'grid'];
  await bench.apply({ path: grid, edit: { cells: [[2, 0, { value: 0 }]] } });
  expect([bench.at('C1'), bench.at('C2'), bench.at('D2')]).toEqual([2, undefined, 0]);
  await bench.apply({ path: grid, edit: { insert: 'rows', at: 5, count: 1 } });
  expect([bench.at('C1'), bench.at('C2'), bench.at('D2')]).toEqual([2, undefined, 0]);
  await bench.apply({ path: grid, edit: { cells: [[1, 2, { value: 'typed' }]] } }, { path: grid, edit: { insert: 'rows', at: 5, count: 1 } });
  expect([bench.at('C1'), bench.at('C2')]).toEqual([2, 'typed']);
});

test('what a formula takes from a range changes with its row', async () => {
  const bench = await Bench.of([sheetOf('Sheet1', { A2: '=Sheet2!A:A', B2: '=IF(TRUE,Column,0)+1', C2: '=@Column', D2: '=SUM(Sheet2!A:A)' }), sheetOf('Sheet2', { A1: 1, A2: 2, A3: 3 })], { names: [{ name: 'Column', formula: 'Sheet2!$A$1:$A$3' }] });
  expect(bench.range('A2', 'D2')).toEqual([[2, 3, 2, 6]]);
  await bench.apply({ path: ['sheets', 0, 'grid'], edit: { insert: 'rows', at: 0, count: 1 } });
  expect(bench.range('A3', 'D3')).toEqual([[3, 4, 3, 6]]);
});

test('long formulas, and some that are nested too deep', async () => {
  const long = Array.from({ length: 4000 }, () => 'A1').join('+'), deep = (depth: number) => `=${'IF(A1,'.repeat(depth)}7${')'.repeat(depth)}`;
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: `=${long}`, C1: deep(64), D1: deep(100_000) } });
  expect(bench.range('B1', 'D1')).toEqual([[4000, 7, '#NAME?']]);
  expect(print(parse(long))).toBe(long);
});

test('names, also of one sheet, and with places relative to the cell', async () => {
  const sheets = { Sheet1: { A1: 5, B1: '=Rate*2', B2: '=Left', A2: 7, C1: '=Twice(4)', D1: '=Nothing' }, Sheet2: { A1: '=Rate' } };
  const names = [
    { name: 'Rate', formula: 'Sheet1!$A$1' }, { name: 'rate', formula: '3', sheet: 'Sheet2' }, { name: 'Left', formula: 'Sheet1!XFD1' }, { name: 'Twice', formula: 'LAMBDA(x,x*2)' },
  ];
  const bench = await Bench.of(sheets, { names });
  expect(bench.range('B1', 'D1')).toEqual([[10, 8, '#NAME?']]);
  expect(bench.at('B2')).toBe(7);
  expect(bench.at('A1', 1)).toBe(3);
});

test('the name of the workbook where the sheet has one of its own, and the one that files have for the range of a filter', async () => {
  const names = [{ name: 'Rate', formula: '2' }, { name: 'Rate', formula: '3', sheet: 'Sheet1' }];
  const bench = await Bench.of([
    sheetOf('Sheet1', { A1: '=Rate', B1: '=[0]!Rate', C1: '=[0]Sheet1!Rate', D1: '=SUM(Sheet2!_xlnm._FilterDatabase)' }),
    sheetOf('Sheet2', { A1: 'x', A2: 3, A3: 4, A4: 5 }, { filter: { range: 'A1:A3' } }),
  ], { names });
  expect(bench.range('A1', 'D1')).toEqual([[3, 2, 3, 7]]);
});

test('a name that means the sheet it is used in', async () => {
  const names = [{ name: 'Here', formula: 'SUM(!$A$1:$A$2)' }, { name: 'There', formula: 'SUM(!B1:B2)', sheet: 'Sheet2' }];
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, B1: '=Here' }, Sheet2: { A1: 3, A2: 4, B1: '=Here', C2: '=There', D3: 5 } }, { names });
  expect([bench.at('B1'), bench.at('B1', 1), bench.at('C2', 1)]).toEqual([3, 7, 5]);
  await bench.set({ A1: 10 }, 1);
  expect([bench.at('B1'), bench.at('B1', 1)]).toEqual([3, 14]);
});

test('tables', async () => {
  const table = { id: '1', name: 'Sales', range: 'A1:C4', totals: true, columns: [{ name: 'Item' }, { name: 'Price' }, { name: 'Two words' }] };
  const cells = {
    A1: 'Item', B1: 'Price', C1: 'Two words', A2: 'a', B2: 2, C2: '=[@Price]*10', A3: 'b', B3: 3, C3: '=Sales[@Price]*10', B4: '=SUBTOTAL(109,Sales[Price])',
    E1: '=SUM(Sales[Two words])', E2: '=SUM(Sales)', E3: '=COUNTA(Sales[#All])', E4: '=Sales[[#Totals],[Price]]', E5: '=SUM(Sales[[Price]:[Two words]])', E6: '=Sales[[#Headers],[Price]]',
  };
  const bench = await Bench.of([sheetOf('Sheet1', cells, { tables: [table] })]);
  expect(bench.range('C2', 'C3')).toEqual([[20], [30]]);
  expect(bench.range('E1', 'E6')).toEqual([[50], [55], [10], [5], [55], ['Price']]);
  expect(await bench.apply(
    { path: ['sheets', 0, 'tables', 0, 'filter'], set: { range: 'A1:C3', columns: { 0: { type: 'values', values: ['a'] } } } },
    { path: ['sheets', 0, 'grid'], edit: { rows: { hidden: true }, at: 2, count: 1 } },
  )).toEqual(['B4', 'E4']);
  expect(bench.at('E4')).toBe(2);
});

test('3D references follow the order of the sheets', async () => {
  const bench = await Bench.of({ One: { A1: 1, B1: '=SUM(One:Three!A1)' }, Two: { A1: 2 }, Three: { A1: 3 }, Four: { A1: 4 } });
  expect(bench.at('B1')).toBe(6);
  await bench.set({ A1: 20 }, 1);
  expect(bench.at('B1')).toBe(24);
  await bench.apply({ path: ['sheets'], move: 3, count: 1, to: 1 });
  expect(bench.at('B1')).toBe(28);
});

test('what-if tables', async () => {
  const cells = {
    A1: 2, B1: 3, C1: '=A1*B1+1', A4: '=C1', B4: 10, C4: 20, A5: 1, A6: 2,
    B5: { table: { range: 'B5:C6', rowInput: 'A1', columnInput: 'B1' } },
    F4: '=C1', E5: 5, E6: 6, F5: { table: { range: 'F5:F6', columnInput: 'A1' } },
  };
  const bench = await Bench.of({ Sheet1: cells });
  expect(bench.range('B5', 'C6')).toEqual([[11, 21], [21, 41]]);
  expect(bench.range('F5', 'F6')).toEqual([[16], [19]]);
  expect(bench.at('C1')).toBe(7);
  await bench.set({ B4: 100 });
  expect(bench.at('B6')).toBe(201);
  await bench.set({ F5: { table: { range: 'F5:F6', columnInput: '#REF!' } } });
  expect(bench.at('F6')).toBe('#REF!');
});

test('a cell as it would be with other values', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 2, B1: 3, C1: '=A1*D1', D1: '=B1+1', A4: 10, B4: '=MULTIPLE.OPERATIONS(C1,A1,A4)', C4: '=MULTIPLE.OPERATIONS(C1,A1,A4,B1,99)' } });
  expect(bench.range('A1', 'D1')).toEqual([[2, 3, 8, 4]]);
  expect(bench.range('B4', 'C4')).toEqual([[40, 1000]]);
  expect(await bench.set({ B1: 0 })).toEqual(['B1', 'B4', 'C1', 'D1']);
});

test('volatile functions are calculated with every edit', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=RAND()', B1: '=A1*2', C1: 1 } });
  const before = bench.at('A1');
  await bench.set({ C1: 2 });
  expect(bench.at('A1')).not.toBe(before);
  expect(bench.at('B1')).toBe(bench.at('A1') as number * 2);
});

test('precision as displayed', async () => {
  const cells = { A1: { formula: '1/3', format: { number: '0.00' } }, B1: '=A1*3' };
  expect((await Bench.of({ Sheet1: cells }, { calculation: { precisionAsDisplayed: true } })).at('B1')).toBe(0.99);
  expect((await Bench.of({ Sheet1: cells })).at('B1')).toBe(1);
  const styles = { Price: { format: { number: '0.0' } } }; // a format can come from a named style
  expect((await Bench.of({ Sheet1: { A1: { formula: '1/3', format: { style: 'Price' } } } }, { styles, calculation: { precisionAsDisplayed: true } })).at('A1')).toBe(0.3);
});

// A row in or out, with the formulas as the editor rewrites them.
const rows = (what: 'insert' | 'delete', at: number, cells: Readonly<Record<string, string>> = {}): Op[] => [
  { path: ['sheets', 0, 'grid'], edit: { [what]: 'rows', at, count: 1 } },
  { path: ['sheets', 0, 'grid'], edit: { cells: Object.entries(cells).map(([name, formula]) => [parseCell(name)!.row, parseCell(name)!.column, { formula }]) } },
];

test('rows that come and go take the results along', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, A3: '=SUM(A1:A2)', B3: '=A3*2', C3: '=ROW()' } });
  expect(await bench.apply(...rows('insert', 0, { A4: 'SUM(A2:A3)', B4: 'A4*2' }))).toEqual(['C4']); // the others have the same values in another place
  expect(bench.range('A4', 'C4')).toEqual([[3, 6, 4]]);
  await bench.apply(...rows('delete', 1, { A3: 'SUM(A2:A2)', B3: 'A3*2' }));
  expect(bench.range('A3', 'C3')).toEqual([[2, 4, 3]]);
});

test('only what a new row changes is calculated again', async () => {
  const file = { A1: 1, A2: 2, A5: { formula: 'A2+1', value: 99 }, B5: { formula: 'SUM(A1:A2)', value: 98 }, C5: { formula: 'SUM(A1:A4)', value: 97 } };
  const bench = await Bench.of({ Sheet1: file });
  expect(await bench.apply(...rows('insert', 3, { A6: 'A2+1', B6: 'SUM(A1:A2)', C6: 'SUM(A1:A5)' }))).toEqual(['C6']);
  expect(bench.range('A6', 'C6')).toEqual([[99, 98, 3]]);
});

test('values are there while a workbook is set up again', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: '=A1+1', B1: '#=SEQUENCE(2)' } });
  const ops = rows('insert', 0, { A3: 'A2+1' });
  bench.calculation.update(ops.reduce(apply, bench.workbook), ops);
  expect(bench.calculation.done).toBe(false);
  expect(bench.range('A2', 'B3')).toEqual([[1, 1], [2, 2]]);
  expect(bench.calculation.filled(0, 2, 1)).toMatchObject({ top: 1, bottom: 2 });
});

test('what is typed into a spilled range before that is done stops it', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '#=SEQUENCE(3)', C1: '=A3' } });
  const [ops, typed] = [rows('insert', 0, { C2: 'A4' }), [{ path: ['sheets', 0, 'grid'], edit: { cells: [[2, 0, { value: 'x' }]] } }]] as const;
  const moved = ops.reduce(apply, bench.workbook);
  bench.calculation.update(moved, ops);
  bench.calculation.update(typed.reduce<Workbook>(apply, moved), typed);
  await bench.calculation.finish();
  expect(bench.range('A2', 'C4')).toEqual([['#SPILL!', undefined, 0], ['x', undefined, undefined], [undefined, undefined, undefined]]);
});

test('sheets that change places keep their results', async () => {
  const bench = await Bench.of({ One: { A1: 1, B1: '=Two!A1+A1' }, Two: { A1: 5 } });
  await bench.apply({ path: ['sheets'], move: 0, count: 1, to: 1 });
  expect(bench.at('B1', 1)).toBe(6);
  await bench.set({ A1: 7 });
  expect(bench.at('B1', 1)).toBe(8);
});

test('OFFSET and INDIRECT see what is spilled later', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '#=SEQUENCE(4,3)', E1: '=OFFSET(A1,1,0)', E2: '=INDIRECT("B2")', E3: '=E1+E2' } });
  expect(bench.range('E1', 'E3')).toEqual([[4], [5], [9]]);
});

test('a formula that comes together with a row that is hidden', async () => {
  const bench = await Bench.of([sheetOf('One', { A1: 1, A2: 2, B1: '=SUBTOTAL(109,A1:A2)' })]), path = ['sheets', 0, 'grid'];
  await bench.apply({ path, edit: { cells: [[0, 2, { formula: 'SUBTOTAL(109,A1:A2)*2' }]] } }, { path, edit: { rows: { hidden: true }, at: 1, count: 1 } });
  expect([bench.at('B1'), bench.at('C1')]).toEqual([1, 2]);
});

test('hidden rows count or not', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, A3: 4, B1: '=SUBTOTAL(9,A1:A3)', B2: '=SUBTOTAL(109,A1:A3)', B3: '=AGGREGATE(9,5,A1:A3)', B4: '=AGGREGATE(9,4,A1:A3)' } });
  await bench.apply({ path: ['sheets', 0, 'grid'], edit: { rows: { hidden: true }, at: 1, count: 1 } });
  expect(bench.range('B1', 'B4')).toEqual([[7], [5], [5], [7]]);
  // While a filter leaves out something, all hidden rows are taken for filtered ones, also those beside it.
  await bench.apply({ path: ['sheets', 0, 'filter'], set: { range: 'D5:D9' } });
  expect(bench.range('B1', 'B3')).toEqual([[7], [5], [5]]);
  await bench.apply({ path: ['sheets', 0, 'filter'], set: { range: 'D5:D9', columns: { 0: { type: 'values', values: ['x'] } } } });
  expect(bench.range('B1', 'B4')).toEqual([[5], [5], [5], [7]]); // AGGREGATE has to be asked to leave them out
});

test('work is done in slices', async () => {
  const cells: Record<string, string | number> = { A1: 1 };
  for (let row = 2; row < 5000; row++) cells[`A${row}`] = `=A${row - 1}+1`;
  const { calculation } = await Bench.of({ Sheet1: cells });
  calculation.recalculate();
  let slices = 1;
  while (!calculation.calculate(0)) slices++;
  expect(slices).toBeGreaterThan(20);
  expect(calculation.value(0, 4998, 0)).toBe(4999);
});

test('lambdas', async () => {
  expect(await spillOf('MAP(SEQUENCE(2),LAMBDA(x,x*x))')).toEqual([[1], [4]]);
  expect(await spillOf('LET(f,LAMBDA(me,n,IF(n<2,1,n*me(me,n-1))),f(f,5))')).toEqual([[120]]);
  expect(await spillOf('BYROW({1,2;3,4},SUM)')).toEqual([[3], [7]]);
});

test('functions that read on from a range that is too small', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: 1, A2: 2, A3: 3, B1: 10, B2: '=C2*10', B3: 30, C1: 11, C2: 2,
    E1: '=SUMIF(A1:A3,">1",B1)', E2: '=AVERAGEIF(A1:A3,">1",B1)', E3: '=LOOKUP(2,A1:A3,B1)', E4: '=LOOKUP(3,A1:A3,B1:B2)',
  } });
  expect(bench.range('E1', 'E4')).toEqual([[50], [25], [11], [30]]);
  expect(await bench.set({ C2: 5 })).toEqual(['B2', 'C2', 'E1', 'E2']);
  expect(bench.range('E1', 'E4')).toEqual([[80], [40], [11], [30]]);
  expect(await bench.set({ C1: 22 })).toEqual(['C1', 'E3']);
  expect(await bench.set({ B3: 40 })).toEqual(['B3', 'E1', 'E2', 'E4']);
  expect(bench.range('E1', 'E4')).toEqual([[90], [45], [22], [40]]);
});

test('a formula that cannot be read keeps the result in the file', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, B1: { formula: '(A1=1)AND(A2=0)', value: true }, C1: { formula: 'IF(B1,A1,0)', value: 5 } } }, { calculation: { fullOnLoad: true } });
  expect(bench.range('B1', 'C1')).toEqual([[true, 1]]);
  await bench.set({ B1: '=(A1=1)AND(A2=1)' });
  expect(bench.range('B1', 'C1')).toEqual([['#NAME?', '#NAME?']]);
});

test('in a formula that is not for arrays, all values of an array count, but IF goes one way where a single value is wanted', async () => {
  const cells = { A1: 2, A2: 2, A3: 4 }, counted = 'SUM(IF(FREQUENCY(A1:A3,A1:A3)>0,1))';
  const bench = await Bench.of({ Sheet1: {
    ...cells, B1: `=${counted}`, B2: { formula: counted, array: 'B2' }, B3: '=SUM(FREQUENCY(A1:A3,A1:A3))', B4: '=SUM({1,2,3}*2)', B5: '=SUM(COUNTIF(A1:A3,{2,4})*1)', B6: '=SUMPRODUCT(FREQUENCY(A1:A3,A1:A3)*2)',
    B7: '=SUM(VLOOKUP(2,{2,3,4},{2,3}))', B8: '=SUMPRODUCT(VLOOKUP(2,{2,3,4},{2,3}))', B9: '=COUNT(ABS(FREQUENCY(A1:A3,A1:A3)))', B10: '=SUM(ABS(IF(FREQUENCY(A1:A3,A1:A3)>0,1))+FREQUENCY(A1:A3,A1:A3))',
  } });
  expect(bench.range('B1', 'B10')).toEqual([[2], [2], [3], [12], [3], [6], [3], [7], [4], [7]]);
});

test('what gives several values in a formula that is for arrays, and what only the first in one that is not', async () => {
  // [formula, in one that is for arrays, in one that is not], as Excel 2021 has them
  const cases: [string, unknown, unknown][] = [
    ['SUM(XLOOKUP(A1:A3,A1:A3,B1:B3))', 60, '#VALUE!'], ['SUM(XLOOKUP({1,3},A1:A3,B1:B3))', 40, 10], ['SUM(INDEX(B1:B3,{1,3}))', 40, 10],
    ['SUM(INDEX(B1:B3,N(IF(1,{1,3}))))', 40, 40], ['SUMPRODUCT(VLOOKUP(2,A1:B3,{1,2}))', 22, 22], ['SUM(VLOOKUP(2,A1:B3,{1,2}))', 22, 2],
    ['SUMPRODUCT(N(A1:A3>1))', 2, 2], ['SUM(N({1,2}))', 3, 3], ['SUM(ROW(A1:A3))', 6, 1], ['SUMPRODUCT(ROW(A1:A3))', 6, 6], ['SUM(LARGE(B1:B3,ROW(A1:A2)))', 50, 30],
    ['SUM(IFERROR({1,2},9))', 3, 1], ['SUM(CHOOSE({1,2},1,3)*1)', 4, 1], ['SUMPRODUCT(--ISBLANK(C1:C3))', 3, 3], ['SUM(OFFSET(B1,{0,1},0))', 30, 10],
    ['SUBTOTAL(9,OFFSET(B1,{0,1},0))', 10, 10], ['TYPE(A1:A3)', 64, 16], ['SWITCH(2,A1:A3,"y","n")', 'n', '#VALUE!'], ['SUMPRODUCT("a")', 0, 0],
  ];
  const cells = Object.fromEntries(cases.flatMap(([formula], i) => [[`E${i * 3 + 10}`, { formula, dynamic: true }], [`G${i * 3 + 10}`, { formula }]]));
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, A3: 3, B1: 10, B2: 20, B3: 30, ...cells } });
  expect(cases.map(([formula], i) => [formula, ...bench.range(`E${i * 3 + 10}`, `G${i * 3 + 10}`)[0]!.filter((_, column) => column !== 1)])).toEqual(cases);
});

test('arrays of references give errors as values but can still be summed', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: 10, A2: 11, A3: 12, B1: 0, B2: 1, B3: 2,
    C1: { formula: 'OFFSET(A1,B1:B3,0)', dynamic: true }, D1: { formula: 'INDIRECT({"A1";"bad"})', array: 'D1:D2' },
    E1: { formula: 'SUM(OFFSET(A1,B1:B3,0))', dynamic: true }, E2: { formula: 'SUM(OFFSET(A1,B1:B3,0)+0)', dynamic: true },
    E3: { formula: 'COUNT(OFFSET(A1,B1:B3,0))', dynamic: true },
    F1: '=OFFSET(A1,{0;1;2},0)', F2: '=SUMPRODUCT(OFFSET(A1,B1:B3,0))',
    F3: { formula: 'SUMPRODUCT(OFFSET(A1,{0;-1},0))', dynamic: true },
  } });
  expect(bench.range('C1', 'C3')).toEqual([['#VALUE!'], ['#VALUE!'], ['#VALUE!']]);
  expect(bench.range('D1', 'D2')).toEqual([['#VALUE!'], ['#REF!']]);
  expect(bench.range('E1', 'E3')).toEqual([[33], ['#VALUE!'], [0]]);
  expect(bench.range('F1', 'F3')).toEqual([[10], [0], ['#REF!']]);
});

test('ToolPak functions distinguish a range from the values it holds', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: 10, A2: 11, A3: 12, B2: '=HEX2DEC(A1:A3)', B3: '=HEX2DEC(A2:A2)',
    C1: { formula: 'HEX2DEC(A1:A3)', dynamic: true }, D1: { formula: 'HEX2DEC(+A1:A3)', dynamic: true },
    E1: { formula: 'ISEVEN(A1:A3)', array: 'E1:E3' }, F1: { formula: 'HEX2DEC({10;11;12})', array: 'F1:F3' },
  } });
  expect(bench.range('B2', 'B3')).toEqual([['#VALUE!'], [17]]);
  expect(bench.at('C1')).toBe('#VALUE!');
  expect(bench.range('D1', 'F3')).toEqual([[16, '#VALUE!', 16], [17, '#VALUE!', 17], [18, '#VALUE!', 18]]);
});

test('an error given by itself counts before those in ranges and arrays, but for the functions of the ToolPak', async () => {
  // as Excel 2021 has them; A1 is #N/A
  const cases: [string, string][] = [
    ['SUM(A1:A3,1/0)', '#DIV/0!'], ['SUM({1,#N/A},"x")', '#VALUE!'], ['MAX(A1,1/0)', '#DIV/0!'], ['AND(A1:A3,1/0)', '#DIV/0!'], ['CONCAT(A1:A3,1/0)', '#DIV/0!'], ['TEXTJOIN(A1,TRUE,1/0)', '#DIV/0!'],
    ['SUM(A1:A3,2)', '#N/A'], ['GCD(A1,1/0)', '#N/A'], ['MATCH(1/0,A1:A3,NA())', '#DIV/0!'], ['CORREL(B1:B3,C1)', '#VALUE!'], ['VLOOKUP(2,2,1)', '#N/A'], ['DEC2BIN("x",0)', '#NUM!'],
  ];
  const bench = await Bench.of({ Sheet1: { A1: { formula: 'NA()' }, A2: 1, A3: 2, B1: 1, B2: 2, B3: 3, ...Object.fromEntries(cases.map(([formula], i) => [`E${i + 1}`, { formula }])) } });
  expect(cases.map(([formula], i) => [formula, bench.range(`E${i + 1}`, `E${i + 1}`)[0]![0]])).toEqual(cases);
});

test('what is not known of another workbook is empty, or #REF! if that was not found', async () => {
  const bench = await Bench.of({ Sheet1: { A1: '=[1]There!A1', A2: '=[1]There!A2', B1: '=[1]Gone!A1', B2: '=[1]Gone!A2', B3: '=SUM([1]Gone!A1:A2)', B4: '=SUM([1]Gone!A1:A1)' } }, {
    externals: [{ target: 'other.xlsx', sheets: [{ name: 'There', cells: { A1: 5 } }, { name: 'Gone', cells: { A1: 6 }, lost: true }] }],
  });
  expect(['A1', 'A2', 'B1', 'B2', 'B3', 'B4'].map((at) => bench.at(at))).toEqual([5, 0, 6, '#REF!', '#REF!', 6]);
});

test('Excel can use linked values and coordinates after the source workbook closes, but some functions need a live range', async () => {
  // Excel 16.0 build 20326, with the same data on a local sheet and in another workbook.
  const keys = { A1: 1, A2: 2, A3: 1, B1: 5, B2: 7, B3: 10, A6: 'Type', B6: 'Cost', A7: 'red', A8: 'blue', A9: 'red', B7: 4, B8: 9, B9: 14, E6: 'Type', E7: 'red' };
  const cases: [string, number | boolean | string, string?][] = [
    ['SUM(@A1:A3)', 4], ['SUM(@A1:@A2)', 3], ['SUM(@A1:@B1)', 6],
    ['SUM(@A1:@A3)', 4, '#REF!'], ['SUM(@A1:@B2)', 15, '#REF!'], ['SUM(@A1:A2:@A3)', 4, '#REF!'],
    ['SUMPRODUCT(@A1:A4,@B1:B4)', 29], ['INDEX(@A1:B4,2,2)', 7], ['VLOOKUP(2,@A1:B4,2,0)', 7],
    ['ROW(@A3)', 3], ['ISREF(@A1)', true], ['COUNTIF(A1:A4,@A1)', 2], ['SUMIFS(B1:B4,A1:A4,@A1)', 15],
    ['COUNTIF(@A1:A4,1)', 2, '#VALUE!'], ['COUNTIFS(A1:A4,1,@A1:A4,1)', 2, '#VALUE!'],
    ['COUNTBLANK(@A1:A4)', 1, '#VALUE!'], ['COUNTIF(INDEX(@A1:A4,0),1)', 2, '#VALUE!'],
    ['SUMIF(A1:A4,1,@B1:B4)', 15, '#VALUE!'], ['SUMIFS(B1:B4,@A1:A4,1)', 15, '#VALUE!'],
    ['MINIFS(@B1:B4,A1:A4,1)', 5, '#VALUE!'], ['AVERAGEIF(@A1:A4,1,@B1:B4)', 7.5, '#VALUE!'],
    ['DSUM(@A6:B9,2,E6:E7)', 18, '#VALUE!'], ['DSUM(A6:B9,2,@E6:E7)', 18, '#VALUE!'],
    ['OFFSET(@A1,1,1)', 7, '#VALUE!'], ['ISFORMULA(@A1)', false, '#N/A'],
    ['CELL("row",@A1)', 1, '#N/A'], ['SHEET(@A1)', 2, '#N/A'], ['SHEETS(@A1:A4)', 1, '#N/A'],
  ];
  for (const linked of [false, true]) {
    const checks = Object.fromEntries(cases.map(([formula], i) => ['H' + (i + 1), '=' + formula.replaceAll('@', linked ? '[1]Keys!' : 'Keys!')]));
    const bench = await Bench.of({ Results: { ...keys, ...checks }, Keys: keys }, {
      externals: [{ target: 'other.xlsx', sheets: [{ name: 'Keys', cells: keys }] }],
    });
    cases.forEach(([formula, local, closed], i) => expect(bench.at('H' + (i + 1)), formula).toBe(linked ? closed ?? local : local));
  }
});

test('a saved COUNTIF over a linked range changes only on recalculation and follows the workbook dialect', async () => {
  const sheets = { Sheet1: { A1: { formula: 'COUNTIF([1]Keys!A1:A4,1)', value: 2 } } };
  const externals = [{ target: 'other.xlsx', sheets: [{ name: 'Keys', cells: { A1: 1 } }] }];
  expect((await Bench.of(sheets, { externals })).at('A1')).toBe(2);
  const options = { externals, calculation: { fullOnLoad: true } };
  expect((await Bench.of(sheets, options)).at('A1')).toBe('#VALUE!');
  expect((await Bench.of(sheets, { ...options, dialect: 'opendocument' })).at('A1')).toBe(1);
});

test('a range constructed from linked endpoints is rebuilt on open without discarding other external caches', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: { formula: 'SUM([1]Keys!A1:A3)', value: 44 },
    A2: { formula: 'SUM([1]Keys!A1:[1]Keys!A3)', value: 44 },
    A3: { formula: 'SUM([1]Keys!A1:INDEX([1]Keys!A1:A3,2))', value: 44 },
    A4: { formula: 'SUMIF([1]Keys!A1:A3,1,B1)', value: 44, extra: '<x:c ca="1"/>' },
  } }, { externals: [{ target: 'other.xlsx', sheets: [{ name: 'Keys', cells: { A1: 1, A2: 2, A3: 1 } }] }] });
  expect(bench.range('A1', 'A4').flat()).toEqual([44, '#REF!', 3, '#VALUE!']);
});

test('ROW and COLUMN can locate an external reference without a sheet cache', async () => {
  const bench = await Bench.of({ Sheet1: {
    A1: { formula: 'ROW([1]Source!B3:D5)', array: 'A1:A3' },
    B1: { formula: 'COLUMN([1]Source!B3:D5)', array: 'B1:D1' },
    B2: '=[1]Source!B3', C2: '=ROW([2]Source!B3)', D2: '=COLUMN(Missing!B3)',
    B3: '=ROW([1]Source!B3)', C3: '=COLUMN([1]Source!B3)', D3: '=SUM([1]Source!B3:D5)',
  } }, { externals: [{ target: 'other.xlsx', sheets: [] }] });
  expect(bench.range('A1', 'D3')).toEqual([
    [3, 2, 3, 4],
    [4, '#REF!', '#REF!', '#REF!'],
    [5, 3, 2, '#REF!'],
  ]);
});

test('what crosses the row of a formula is another value when rows above it go', async () => {
  const bench = await Bench.of({ Data: { A1: 'a', A2: 'b', A3: 'c', A4: 'd' }, Sheet1: { A3: '=[1]!Names', B3: '=Data!Names', C3: '=INDEX(Data!$A$1:$A$4,0)', D3: '=IF(TRUE,Data!$A$1:$A$4)' } }, {
    names: [{ name: 'Names', formula: 'Data!$A$1:$A$4', sheet: 'Data' }],
    externals: [{ target: 'other.xlsx', sheets: [{ name: 'There', cells: { A1: 1, A2: 2, A3: 3 } }], names: [{ name: 'Names', formula: 'There!$A$1:$A$3' }] }],
  });
  expect(bench.range('A3', 'D3', 1)).toEqual([[3, 'c', 'c', 'c']]);
  await bench.apply({ path: ['sheets', 1, 'grid'], edit: { delete: 'rows', at: 0, count: 1 } });
  expect(bench.range('A2', 'D2', 1)).toEqual([[2, 'b', 'b', 'b']]);
});

test('one text in many cells means the same places in each', async () => {
  const bench = await Bench.of({ Sheet1: { A1: 1, A2: 2, A3: 3, B1: '=A1*10', B2: '=A1*10', B3: '=A1*10', C1: '=SUM(A1:A2)+ROW()', C2: '=SUM(A1:A2)+ROW()', C3: '=SUM(A1:A2)+ROW()', D2: '=A1:A3', D3: '=A1:A3', D4: '=A1:A3' } });
  expect(bench.range('B1', 'D4')).toEqual([[10, 4, undefined], [10, 5, 2], [10, 6, 3], [undefined, undefined, '#VALUE!']]);
  expect(await bench.set({ A1: 5 })).toEqual(['A1', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3']);
  await bench.apply({ path: ['sheets', 0, 'grid'], edit: { insert: 'rows', at: 0, count: 1 } });
  await bench.set({ A1: 6 }); // an edit of the grid leaves formulas as they are
  expect(bench.range('B2', 'B4')).toEqual([[60], [60], [60]]);
});
