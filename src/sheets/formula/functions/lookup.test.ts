import { expect, test } from 'vitest';
import type { Cell } from '../../model.ts';
import { Bench, type Cases, type Entries, results, sheetOf } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

const FRUIT = { A1: 'Fruit', B1: 'Count', C1: 'Price', A2: 'Apple', B2: 25, C2: 0.69, A3: 'Banana', B3: 38, C3: 0.34, A4: 'Cherry', B4: 40, C4: 0.55, A5: 'Orange', B5: 41, C5: 0.25, A6: 'Pear', B6: 41, C6: 0.59 };

test('looking up', () => check({
  'VLOOKUP("Banana",A2:C6,3,FALSE)': 0.34, 'VLOOKUP("b*",A2:C6,2,FALSE)': 38, 'VLOOKUP("Cat",A2:C6,1)': 'Banana', 'VLOOKUP("Aa",A2:C6,1)': '#N/A', 'VLOOKUP("Pear",A2:C6,4,FALSE)': '#REF!', 'VLOOKUP("Pear",A2:C6,0)': '#VALUE!',
  'HLOOKUP("price",A1:C6,3,FALSE)': 0.34, 'HLOOKUP(3,{1,2,3;"a","b","c";"d","e","f"},2,TRUE)': 'c', 'LOOKUP(39,B2:B6,A2:A6)': 'Banana', 'LOOKUP(99,B2:B6,A2:A6)': 'Pear', 'LOOKUP(1,B2:B6)': '#N/A', 'LOOKUP("C",{"a","b","c","d";1,2,3,4})': 3,
  'LOOKUP(2,1/(B2:B6>39),A2:A6)': 'Pear', 'MATCH(39,B2:B6,1)': 2, 'MATCH(41,B2:B6,0)': 4, 'MATCH(40,B2:B6,-1)': '#N/A', 'MATCH("?ear",A2:A6,0)': 5, 'MATCH(2.5,{3,2,1},-1)': 1,
}, FRUIT));

test('looking up what is in an empty cell looks for 0', () => check({
  'VLOOKUP(Z1,A1:B4,2,FALSE)': '#N/A', 'MATCH(Z1,A1:A9,0)': '#N/A', 'MATCH(Z1,{1,0,2},0)': 2, 'XMATCH(Z1,A1:A9)': 3,
}, { A1: 7, B1: 'seven', A2: 8, B2: 'eight', B3: 'none', B4: 'four' }));

test('looking up in what is not sorted', () => check({
  'LOOKUP(33,{33,33,33,33,33,33,5,33,100,33},{0,1,2,3,4,5,6,7,8,9})': 5, 'LOOKUP(33,{33,33,33,33,10,33,33,33,5,33,100},{0,1,2,3,4,5,6,7,8,9,10})': 7, 'MATCH(5,{0,1,2,5,9,-9,-5,-2,-1})': 4,
  'MATCH(1,SEQUENCE(3000)^0)': 3000,
}));

// Asked Excel 2021: what is halved is all of the range, whatever is used of the sheet. So nothing changes when something is written elsewhere.
test.each<Entries>([{}, { Z30: 1 }])('looking up in what is not sorted, with empty cells behind it', (elsewhere) => check({
  'LOOKUP(6,A1:A14)': 1, 'LOOKUP(4,A1:A20)': 3, 'MATCH(2,B1:B6)': 3, 'LOOKUP(2,B1:B6)': 0, 'LOOKUP(4,C1:C35)': 0, 'LOOKUP(8,C:C)': 0,
  'MATCH(1,D1:D12)': 2, 'XMATCH(7,B1:B9,1,2)': 4, 'XMATCH(3,A1:A16,0,2)': 2,
}, {
  A1: 0, A2: 3, A3: 6, A4: 3, A5: 8, A6: 2, A7: 4, A8: 'x', A11: 5, A12: 6, A13: 1, B1: 6, B2: 5, B3: 0, C3: 5, C4: 0, C5: 8, C6: 1, C8: 1, C9: 0, D1: 6, D2: 1, D5: 5, D6: 7, D7: 8, D8: 8, D10: 7, D11: 1, ...elsewhere,
}));

test('relative R1C1 addresses can refer to this row or column or earlier ones', () => check({
  'ADDRESS(0,0,4,FALSE)': 'RC', 'ADDRESS(-1,-2,4,FALSE)': 'R[-1]C[-2]', 'ADDRESS(2,0.999,2,FALSE)': 'R2C',
  'ADDRESS(0,2,3,FALSE)': 'RC2', 'ADDRESS(0,1,1,FALSE)': '#VALUE!', 'ADDRESS(-1,2,4,TRUE)': '#VALUE!',
  'ADDRESS(1,-16384,4,FALSE)': '#VALUE!', 'ADDRESS(1048576,1,4,FALSE)': '#VALUE!',
  'ADDRESS(1,2,1,FALSE,"😀x𝒳")': '😀x𝒳!R1C2',
}));

test('the column and the kind of a lookup', () => check({
  'VLOOKUP("Apple",A2:C6,#N/A,FALSE)': '#N/A', 'VLOOKUP("Apple",A2:C6,"x",FALSE)': '#VALUE!', 'VLOOKUP("Apple",A2:C6,"2",FALSE)': 25, 'VLOOKUP("Apple",A2:C6,2.9,FALSE)': 25, 'VLOOKUP("Apple",A2:C6,3.9,FALSE)': 0.69,
  'VLOOKUP("Apple",A2:C6,2,"1")': '#VALUE!', 'VLOOKUP("Apple",A2:C6,2,"false")': 25, 'VLOOKUP(#NULL!,A2:C6,#N/A,"x")': '#NULL!', 'VLOOKUP("Fig",A2:C6,1/0,FALSE)': '#DIV/0!', 'VLOOKUP("Fig",3,1)': '#N/A', 'VLOOKUP("Fig","x",1)': '#VALUE!', 'VLOOKUP("Fig",A2:C6,0,FALSE)': '#N/A', 'INDEX(A2:C6,2)': '#REF!', 'INDEX(A2:C6,2,)': [['Banana', 38, 0.34]], 'INDEX({1,2;3,4},2)': [[3, 4]],
}, FRUIT));

test('looking up in the ways of 365', () => check({
  'XLOOKUP("Cherry",A2:A6,B2:B6)': 40, 'XLOOKUP("Cherry",A2:A6,B2:C6)': [[40, 0.55]], 'XLOOKUP("Fig",A2:A6,B2:B6,"none")': 'none', 'XLOOKUP("Fig",A2:A6,B2:B6)': '#N/A', 'XLOOKUP(39,B2:B6,A2:A6,,-1)': 'Banana', 'XLOOKUP(39,B2:B6,A2:A6,,1)': 'Cherry',
  'XLOOKUP("*an*",A2:A6,B2:B6,,2,-1)': 41, 'XLOOKUP(41,B2:B6,A2:A6,,0,2)': 'Orange', 'XLOOKUP(41,B2:B6,A2:A6,,0,-1)': 'Pear', 'XMATCH(39,B2:B6,1)': 3, 'XMATCH("ch*",A2:A6,2)': 3, 'XMATCH("a",A2:B6)': '#VALUE!',
  'SUM(XLOOKUP("Banana",A2:A6,B2:B6):XLOOKUP("Orange",A2:A6,B2:B6))': 119, 'XLOOKUP("^C.*y$",A2:A6,B2:B6,,3)': 40,
}, FRUIT));

test('places', () => check({
  'INDEX(A2:C6,2,3)': 0.34, 'INDEX(A2:C6,0,2)': [[25], [38], [40], [41], [41]], 'INDEX(A2:C6,9,1)': '#REF!', 'INDEX((A1:A2,C1:C3),2,1,2)': 0.69, 'INDEX({1,2;3,4},2,2)': 4, 'SUM(A1:INDEX(B1:B6,3))': 63, 'INDEX(B2:B6,3)': 40,
  'OFFSET(A1,2,1)': 38, 'ROWS(OFFSET(A1,0,0,0.9))': 1, 'ROWS(OFFSET(A1,0,0,2.9))': 2, 'ROWS(OFFSET(A1,0,0,0))': '#REF!', 'SUM(OFFSET(B2,0,0,3,1))': 103, 'SUM(OFFSET(B4,0,0,-2,1))': 78, 'OFFSET(A1,-1,0)': '#REF!', 'INDIRECT("B"&3)': 38, 'INDIRECT("R3C2",FALSE)': 38, 'INDIRECT("nothing")': '#REF!', 'INDIRECT("!B3")': '#REF!', 'SUM(INDIRECT("B2:B4"))': 103,
  'ROW(C7)': 7, 'COLUMN(C7)': 3, 'ROWS(A1:C6)': 6, 'COLUMNS({1,2,3})': 3, 'ROW(A2:A4)': [[2], [3], [4]], 'ROW()': 99, 'AREAS((A1:B2,C1))': 2,
  'ADDRESS(2,3,3,TRUE,"[Book1]Sheet1")': '[Book1]Sheet1!$C2', 'ADDRESS(2,3)': '$C$2', 'ADDRESS(2,3,2)': 'C$2', 'ADDRESS(2,3,2,FALSE)': 'R2C[3]', 'ADDRESS(2,3,1,FALSE,"[Book1]Sheet1")': "'[Book1]Sheet1'!R2C3", 'ADDRESS(0,1)': '#VALUE!', 'ADDRESS(2,1,5)': '#VALUE!', 'ADDRESS(2,1,6)': '#VALUE!', 'ADDRESS(2,1,7)': '#VALUE!', 'ADDRESS(2,1,8,0)': '#VALUE!', 'ADDRESS(2,1,9)': '#VALUE!', 'FORMULATEXT(E1)': '=SUM(B2:B3)', 'FORMULATEXT(A1)': '#N/A',
  'TRANSPOSE({1,2;3,4})': [[1, 3], [2, 4]], 'A2:C4 B1:B3': [[25], [38]], 'A1 B2': '#NULL!',
}, { ...FRUIT, E1: '=SUM(B2:B3)' }));

test('conditions', () => check({
  'COUNTIF(B2:B6,">39")': 3, 'COUNTIF(A1:A6,"*an*")': 2, 'COUNTIF(A1:A9,"")': 3, 'COUNTIF(A1:A9,"<>")': 6, 'COUNTIF(A1:A6,"apple")': 1, 'COUNTIF(A1:A6,"~apple")': 0, 'COUNTIF(A1:A6,"~*")': 0, 'COUNTIF(A2:A6,">b")': 4, 'SUMIF(B2:B6,">=40",C2:C6)': 1.39, 'SUMIF(B2:B6,41)': 82, 'SUMIF(A2:A6,"b*",B2)': 38,
  'AVERAGEIF(B2:B6,"<40")': 31.5, 'AVERAGEIF(B2:B6,">99")': '#DIV/0!', 'COUNTIFS(B2:B6,">30",C2:C6,"<0.5")': 2, 'COUNTIFS(B2:B6,">30",C2:C5,"<0.5")': '#VALUE!', 'SUMIFS(B2:B6,A2:A6,"*r*",C2:C6,">0.3")': 81, 'MAXIFS(C2:C6,B2:B6,41)': 0.59,
  'MINIFS(C2:C6,B2:B6,41)': 0.25, 'MINIFS(C2:C6,B2:B6,99)': 0, 'COUNTBLANK(A5:A9)': 3, 'COUNTIF(A1:A6,{"Apple","Fig"})': [[1, 0]],
}, FRUIT));

const TREES = {
  A1: 'Tree', B1: 'Height', C1: 'Age', D1: 'Yield', E1: 'Profit', F1: 'Height', A2: '=="=Apple"', B2: '>10', F2: '<16', A3: '=="=Pear"', A5: 'Tree', B5: 'Height', C5: 'Age', D5: 'Yield', E5: 'Profit',
  A6: 'Apple', B6: 18, C6: 20, D6: 14, E6: 105, A7: 'Pear', B7: 12, C7: 12, D7: 10, E7: 96, A8: 'Cherry', B8: 13, C8: 14, D8: 9, E8: 105, A9: 'Apple', B9: 14, C9: 15, D9: 10, E9: 75, A10: 'Pear', B10: 9, C10: 8, D10: 8, E10: 77, A11: 'Apple', B11: 8, C11: 9, D11: 6, E11: 45,
};
test('Excel reads a tilde literally in criteria without * or ?, but escapes the next character in MATCH', () => check({
  'COUNTIF(A2,"~~")': 0, 'COUNTIF(A3,"~~")': 1, 'SUMIF(A2:A5,"~~",B2:B5)': 2, 'SUMIFS(B2:B5,A2:A5,"~~")': 2,
  'DSUM(A1:B5,2,D1:D2)': 6, 'DSUM(A1:B5,2,E1:E2)': 2, 'DSUM(A1:B5,2,F1:F2)': 15, 'DSUM(A1:B5,2,G1:G2)': 8,
  'MATCH("~~",A2:A5,0)': 1, 'MATCH("~",A2:A5,0)': '#N/A', 'MATCH("~a",{"a","~a"},0)': 1,
  'VLOOKUP("a~b",{"ab",1;"a~b",2},2,0)': 1, 'XMATCH("~a",{"a","~a"},2)': 1, 'XMATCH("~a",{"a","~a"},0)': 2,
}, {
  A1: 'Name', B1: 'Weight', A2: '~', B2: 1, A3: '~~', B3: 2, A4: '~~~', B4: 4, A5: '~*', B5: 8,
  D1: 'Name', D2: '~~', E1: 'Name', E2: { value: '=~~' }, F1: 'Name', F2: '?~', G1: 'Name', G2: '~~~*',
}));

test('an omitted argument differs from a reference to an empty cell', () => check({
  'ADDRESS(3,,2,FALSE)': '#VALUE!', 'ADDRESS(3,0,2,FALSE)': 'R3C', 'ADDRESS(3,G1,2,FALSE)': 'R3C',
  'ADDRESS(,2,3,FALSE)': 'RC2', 'ADDRESS(,,4,FALSE)': '#VALUE!',
  'XLOOKUP(3,2,,"missing")': '#VALUE!', 'XLOOKUP(2,2,,"missing")': '#VALUE!',
  'XLOOKUP(3,2,G1,"missing")': 'missing', 'XLOOKUP(2,2,0,"missing")': 0,
  'DCOUNT(A1:B3,,D1:D2)': 2, 'DCOUNT(A1:B3,G1,D1:D2)': '#VALUE!',
  'DCOUNTA(A1:B3,,D1:D2)': 2, 'DCOUNTA(A1:B3,G1,D1:D2)': '#VALUE!',
}, { A1: 'Fruit', A2: 'Pear', A3: 'Apple', B1: 'Count', B2: 2, B3: 3, D1: 'Count', D2: '>0' }));

test('databases', () => check({
  'DCOUNT(A5:E11,"Age",A1:F2)': 1, 'DCOUNTA(A5:E11,"Profit",A1:F2)': 1, 'DMAX(A5:E11,"Profit",A1:F3)': 96, 'DMIN(A5:E11,"Profit",A1:B2)': 75, 'DSUM(A5:E11,"Profit",A1:A2)': 225, 'DSUM(A5:E11,"Profit",A1:F2)': 75, 'DPRODUCT(A5:E11,"Yield",A1:F3)': 800,
  'DAVERAGE(A5:E11,"Yield",A1:B2)': 12, 'DAVERAGE(A5:E11,3,A5:E11)': 13, 'DSTDEV(A5:E11,"Yield",A1:A3)': 2.96647939483827, 'DSTDEVP(A5:E11,"Yield",A1:A3)': 2.65329983228432, 'DVAR(A5:E11,"Yield",A1:A3)': 8.8, 'DVARP(A5:E11,"Yield",A1:A3)': 7.04, 'DGET(A5:E11,"Yield",A1:A3)': '#NUM!',
}, TREES));

test('formulas as conditions of databases', () => check({
  'DCOUNT(A5:E11,"Age",H1:H2)': 2, 'DCOUNT(A5:E11,"Age",I1:I2)': 2, 'DGET(A5:E11,"Tree",J1:J2)': 'Cherry', 'DSUM(A5:E11,"Age",H4:H5)': 0,
}, { ...TREES, H2: '=C6>14', I1: 'Old', I2: '=Age>14', J2: '=AND(age=14,Tree<>"Pear")', H5: '=Nothing>14' }));

test('empty cells and empty text in databases', () => check({
  'DGET(A1:B5,"Two",D1:D2)': 'found', 'DGET(A1:B5,"Two",E1:E2)': '#VALUE!', 'DCOUNTA(A1:B5,"One",F1:F2)': 1,
}, { A1: 'One', B1: 'Two', A2: 'a', A3: 'a', B3: 'found', A4: 'a', A5: 'b', D1: 'One', D2: 'a', E1: 'One', E2: 'b', F1: 'Two', F2: '=""' }));

test('TRUE as a condition of databases, and as text', () => check({
  'DGET(A1:B3,"Name",D1:D2)': 'b', 'DGET(A1:B3,"Name",E1:E2)': '#VALUE!', 'COUNTIF(B1:B3,"=TRUE")': 1,
}, { A1: 'Name', B1: 'Ready', A2: 'a', B2: false, A3: 'b', B3: true, D1: 'Ready', D2: true, E1: 'Ready', E2: '="=TRUE"' }));

const PIVOT = {
  A1: 'Sum of Sales', B1: 'Quarter', A2: 'Region', B2: 'Q1', C2: 'Q2', D2: 'Grand Total', A3: 'North', B3: 1, C3: 2, D3: 3, A4: 'New York', B4: 4, C4: 5, D4: 9, A5: 'Grand Total', B5: 5, C5: 7, D5: 12, E5: '=GETPIVOTDATA("Sales",A1)',
};
test('pivot tables', () => check({
  'GETPIVOTDATA("Sales",A3)': 12, 'GETPIVOTDATA("Sales",A3,"Region","north")': 3, 'GETPIVOTDATA("Sales",$A$3,"Region","New York","Quarter","Q2")': 5, 'GETPIVOTDATA("Sales",A3,"Region","South")': '#REF!', 'E5': 12,
  'GETPIVOTDATA(A3,"North Q2")': 2, "GETPIVOTDATA(A3,\"'New York' Q1\")": 4, 'GETPIVOTDATA(A3,"Region[North]")': 3, 'GETPIVOTDATA("Sales",1)': '#REF!',
}, PIVOT));
test('a whole column or row for the place of a pivot table is what is in use of it', async () => {
  const start = performance.now();
  await check({ 'GETPIVOTDATA("Sales",A:A,"Region","North")': 3, 'GETPIVOTDATA("Sales",3:3,"Region","North")': 3 }, PIVOT);
  expect(performance.now() - start).toBeLessThan(2000); // a million empty rows took one for each of these
});
test('a pivot table that begins with a gap', () => check({
  'GETPIVOTDATA("Sales",A3,"Region","New York","Quarter","Q1")': 4, 'GETPIVOTDATA("Sales",A3,"Region","North")': 3, 'GETPIVOTDATA(A3,"Region[New York] Quarter[Q1]")': 4,
}, { ...PIVOT, B3: '' }));
test('a pivot table that changes', async () => {
  const pivots = (range: string) => [{ name: 'Sales', range, dataFields: [{ name: 'Sum of Sales', field: 0 }] }];
  const asked = (region: string, value: Cell['value']): Cell => ({ formula: `GETPIVOTDATA("Sales",A1,"Region","${region}","Quarter","Q2")`, value });
  const bench = await Bench.of([sheetOf('Sheet1', { ...PIVOT, H1: asked('New York', 5), H2: asked('Ohio', 77) }, { pivots: pivots('A1:D5') })]);
  // A result stays, though it cannot be found here, as long as only places change.
  await bench.apply({ path: ['sheets', 0, 'grid'], edit: { insert: 'rows', at: 0, count: 2 } },
    { path: ['sheets', 0, 'grid'], edit: { cells: [[2, 7, { formula: asked('New York', 5).formula!.replace('A1', 'A3') }], [3, 7, { formula: asked('Ohio', 77).formula!.replace('A1', 'A3') }]] } },
    { path: ['sheets', 0, 'pivots'], set: pivots('A3:D7') });
  expect([bench.at('H3'), bench.at('H4')]).toEqual([5, 77]);
  expect(await bench.set({ C6: 6 })).toContain('H3');
  expect([bench.at('H3'), bench.at('H4')]).toEqual([6, '#REF!']);
  await bench.set({ A6: 'Ohio' });
  expect([bench.at('H3'), bench.at('H4')]).toEqual(['#REF!', 6]);
});

test('a single value in place of a lookup table', () => check({
  'VLOOKUP(1,"1",1,0)': '#N/A', 'HLOOKUP(1,"12%",1)': '#N/A', 'VLOOKUP(TRUE,TRUE,1,FALSE)': '#N/A',
}));

test('INDEX of an entire row or column retains the array even for one value', () => check({
  'SUM(INDEX({"1";"2"},2))': 0, 'SUM(INDEX({"1","2"},2))': 2,
  'INDEX(,3)': '#VALUE!', 'INDEX({1,2},-0.2)': '#VALUE!', 'SUM(INDEX("1",0))': 0, 'SUM(INDEX("1",1))': 1, 'COUNT(INDEX(TRUE,0,0))': 0,
}));

test('OpenDocument text addresses can come from cells and formulas and switch sheets after an edit', async () => {
  const sheets = {
    Main: {
      A1: 'Data.A1:Data.A2', B1: '=SUM(INDIRECT(A1))', C1: '=ADDRESS(2,1,1,TRUE,"Data")', D1: '=INDIRECT(C1)',
      E1: '=ADDRESS(2,1,1,FALSE,"Data")', F1: '=INDIRECT(E1,FALSE)', G1: '=INDIRECT("Data.R2C1",FALSE)',
      A2: '=ADDRESS(2,3,1,TRUE,"")', B2: '=ADDRESS(2,3,1,TRUE,"A1")', C2: '=ADDRESS(2,3,1,TRUE,"A.B")',
    },
    Data: { A1: 2, A2: 5 }, "A.B's": { A1: 15 },
  };
  const calc = await Bench.of(sheets, { dialect: 'opendocument' });
  expect(calc.range('B1', 'G1')).toEqual([[7, 'Data.$A$2', 5, 'Data!R2C1', 5, '#REF!']]);
  expect(calc.range('A2', 'C2')).toEqual([['$C$2', "'A1'.$C$2", "'A.B'.$C$2"]]);
  await calc.set({ A1: "$'A.B''s'.$A$1" });
  expect(calc.at('B1')).toBe(15);
  await calc.set({ A1: 8 }, 2);
  expect(calc.at('B1')).toBe(8);
  const excel = await Bench.of(sheets);
  expect(excel.range('B1', 'D1')).toEqual([['#REF!', 'Data!$A$2', 5]]);
});

test('Calc exact lookups compare Boolean cells to zero and one, keeping text and blanks separate', async () => {
  const formulas: Cases = {
    'MATCH(0,A1:A4,0)': 3, 'MATCH(1,A1:A4,0)': 4, 'MATCH("0",A1:A4,0)': 2,
    'MATCH(0,OFFSET(A1,0,0,4,1),0)': 3, 'MATCH(0,A1:A100,0)': 3, 'MATCH(1,A1:A100,0)': 4,
    'VLOOKUP(0,A1:B100,2,FALSE)': 13, 'HLOOKUP(1,A4:B5,2,FALSE)': 9,
    'XLOOKUP(1,A1:A100,B1:B100)': 14, 'XMATCH(1,A1:A100,0,-1)': 4, 'XMATCH(0,A1:A100)': 3,
    'MATCH(TRUE(),{0,1,2},0)': 2, 'MATCH(FALSE(),{0,1,2},0)': 1, 'MATCH(0,A1:A2,0)': '#N/A',
  };
  const data = { A2: '0', A3: false, A4: true, A5: 9, B3: 13, B4: 14, A100: 2 };
  expect(await results(formulas, data, { dialect: 'opendocument' })).toEqual(formulas);
  await check({
    'MATCH(0,A1:A100,0)': '#N/A', 'MATCH(1,A1:A100,0)': '#N/A', 'MATCH(FALSE(),A1:A100,0)': 3,
    'XLOOKUP(TRUE(),A1:A100,B1:B100)': 14, 'MATCH(TRUE(),{0,1,2},0)': '#N/A',
  }, data);
});

test('sparse exact searches preserve their first and last matches through edits', async () => {
  const bench = await Bench.of({
    S: {
      A1: '=MATCH(7,Data!B2:B1048576,0)', A2: '=MATCH("end*",Data!C2:C1048576,0)',
      A3: '=VLOOKUP(7,Data!B2:C1048576,2,FALSE)', A4: '=XMATCH(7,Data!B2:B1048576,0,-1)',
      A5: '=HLOOKUP(7,Data!B1:XFD2,2,FALSE)', A6: '=MATCH(0,Data!B2:B1048576,0)',
    },
    Data: { B1048576: 7, C1048576: 'end', XFD1: 7, XFD2: 'right' },
  });
  const values = () => bench.range('A1', 'A6').flat();
  expect(values()).toEqual([1048575, 1048575, 'end', 1048575, 'right', '#N/A']);
  await bench.set({ B50000: 7, C50000: 'ending', B70000: 0, D1: 7, D2: 'left' }, 1);
  expect(values()).toEqual([49999, 49999, 'ending', 1048575, 'left', 69999]);
});

test('LOOKUP vectors follow Excel for one-cell references, calculated arrays and out-of-range results', async () => {
  const cells = { A1: 1, A2: 2, A3: 3, B1: 11, B2: 12, B3: 13, C1: 21, C2: 22, C3: 23 };
  await check({
    'LOOKUP(2,A1:A3,B1)': 21, 'LOOKUP(2,A1:A3,B1:B1)': 21, 'LOOKUP(2,A1:A3,INDEX(B1:B3,1))': 21,
    'LOOKUP(3,A1:A3,B1:B2)': 13, 'LOOKUP(2,A1:C3)': 22, 'LOOKUP(3,A1:C3,B1:B3)': 13,
    'LOOKUP(2,A1:A3,B1:C3)': '#N/A', 'LOOKUP(2,A1:A3,(B1,B2))': '#N/A', 'LOOKUP(2,(A1,A2))': '#N/A',
    'LOOKUP(3,{1,2,3},{"A","B"})': '#N/A', 'LOOKUP(2,{1;2;3},{11,12;13,14})': '#N/A',
    'LOOKUP(3,A1:A3,B1:B2+0)': '#N/A', 'LOOKUP(3,A1:A3,5)': '#N/A', 'LOOKUP(1,A1:A3,5)': 5,
    'LOOKUP(1,A1:A3,)': '#VALUE!', 'LOOKUP(E1,{0;1;2})': 0, 'LOOKUP(,{0;1;2})': 0,
    'LOOKUP(2,A1:A3,E1:E3)=""': true,
  }, cells);
  const calc = { 'LOOKUP(E1,{0;1;2})': '#N/A', 'LOOKUP(,{0;1;2})': 0, 'LOOKUP(1,A1:A3,)': 0, 'LOOKUP(2,A1:A3,B1:C3)': '#REF!' };
  expect(await results(calc, cells, { dialect: 'opendocument' })).toEqual(calc);
});

test('Excel limits legacy search keys and criteria to 255 UTF-16 units', () => check({
  'COUNTIF(A1:A3,REPT("*",255))': 3, 'COUNTIF(A1:A3,D1)': '#VALUE!', 'COUNTIFS(A1:A3,D1)': '#VALUE!',
  'SUMIF(A1:A3,D1,B1:B3)': '#VALUE!', 'AVERAGEIF(A1:A3,D1,B1:B3)': '#VALUE!',
  'SUMIFS(B1:B3,A1:A3,D1)': '#VALUE!', 'AVERAGEIFS(B1:B3,A1:A3,D1)': '#VALUE!',
  'MAXIFS(B1:B3,A1:A3,D1)': '#VALUE!', 'MINIFS(B1:B3,A1:A3,D1)': '#VALUE!',
  'MATCH(D1,A1:A3,0)': '#VALUE!', 'VLOOKUP(D1,A1:B3,2,0)': '#VALUE!', 'HLOOKUP(D1,A1:B3,2,0)': '#VALUE!',
  'LOOKUP(D1,A1:A3,B1:B3)': '#VALUE!', 'SEARCH(D1,A1)': '#VALUE!', 'SEARCHB(D1,A1)': '#VALUE!',
  'COUNTIF(A1:A3,REPT(UNICHAR(128578),127))': 0, 'COUNTIF(A1:A3,REPT(UNICHAR(128578),128))': '#VALUE!',
  'FIND(D1,A3)': 1, 'FINDB(D1,A3)': 1, 'XMATCH(D1,A1:A3,0)': 3, 'XLOOKUP(D1,A1:A3,B1:B3)': 3,
  'XMATCH(REPT("*",7900),A1:A3,2)': 1, 'XLOOKUP(REPT("a*",4000),A1:A3,B1:B3,0,2)': 2,
}, { A1: 'abc', A2: 'a'.repeat(4000), A3: 'a'.repeat(256), B1: 1, B2: 2, B3: 3, D1: 'a'.repeat(256) }));

test('Excel ignores overlong candidate text in legacy lookups, including wildcard searches', () => check({
  'MATCH("z",A1:A3,1)': 1, 'MATCH("a*",A2:A3,0)': '#N/A', 'MATCH("a",A2:A3,-1)': '#N/A',
  'VLOOKUP("a*",A2:B3,2,0)': '#N/A', 'VLOOKUP("z",A1:B3,2,1)': 1, 'LOOKUP("z",A1:A3,B1:B3)': 1,
  'MATCH("bz",CHOOSE({1,2,3},"a",REPT("b",255),"z"),1)': 2,
  'MATCH("bz",CHOOSE({1,2,3},"a",REPT("b",256),"z"),1)': 1,
  'MATCH("b*",CHOOSE({1,2,3},"a",REPT("b",300),"z"),0)': '#N/A',
  'XMATCH("a*",A2:A3,2)': 1, 'XLOOKUP("a*",A2:A3,B2:B3,,2)': 2, 'COUNTIF(A2:A3,"a*")': 2,
}, { A1: 'abc', A2: 'a'.repeat(320), A3: 'a'.repeat(256), B1: 1, B2: 2, B3: 3 }));

test('sparse approximate lookups retain positions, ties and the first or last unused cell', async () => {
  const bench = await Bench.of({
    S: {
      A1: '=MATCH(2,Data!A1:A1000000,1)', A2: '=MATCH(2,Data!C1:C1000000,-1)', A3: '=VLOOKUP(2,Data!A1:B1000000,2,TRUE)',
      A4: '=XMATCH(2,Data!A1:A1000000,1)', A5: '=XMATCH(2,Data!A1:A1000000,1,-1)',
      A6: '=XMATCH(4,Data!A1:A1000000,1)', A7: '=XMATCH(4,Data!A1:A1000000,1,-1)',
      A8: '=XMATCH(4,Data!A1:A900000,1,-1)', A9: '=XMATCH(1,Data!A1:A1000000,0,-1)',
      A10: '=XLOOKUP(2,Data!A1:A1000000,Data!B1:B1000000,,1,-1)', A11: '=MATCH(2,Across!A1:XFD1,1)',
      A12: '=XMATCH("a*",Data!D100:D1000000,2,-1)',
    },
    Data: { A1: 1, A5: 3, A900000: 3, B1: 11, B5: 55, B900000: 99, C1: 10, C900000: 1, D99: 'apple', D800000: 'apricot' },
    Across: { A1: 1, XFD1: 4 },
  });
  const answers = () => bench.range('A1', 'A12').flat();
  expect(answers()).toEqual([1, 1, 11, 5, 900000, 2, 1000000, 899999, 1, 99, 1, 799901]);
  await bench.set({ A2: 2, B2: 22, A900000: null, C500000: 2, D800000: null }, 1);
  expect(answers()).toEqual([2, 500000, 22, 2, 2, 3, 1000000, 900000, 1, 22, 1, '#N/A']);
});
