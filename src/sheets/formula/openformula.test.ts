import { expect, test } from 'vitest';
import { fromOpenFormula, parseOpenFormula, toOpenFormula } from './openformula.ts';
import { parse } from './parse.ts';
import { sheetOf } from './testing.ts';

// What OpenDocument files write, and the same in Excel's grammar.
const BOTH: Record<string, string> = {
  'of:=SUM([.A1:.B2];3)': 'SUM(A1:B2,3)',
  "of:=[$Data.C3]+[$'My sheet'.$B$2]": "Data!C3+'My sheet'!$B$2",
  'of:=[.A1:.A1048576]': 'A1:A1048576',
  'of:=SUM([.B:.C])*[.2:.3]': 'SUM(B:C)*2:3',
  'of:={1;2|"a;b";TRUE}': '{1,2;"a;b",TRUE}',
  'of:=SUM(([.A1]~[.B2:.C3]);1)': 'SUM((A1,B2:C3),1)',
  'of:=[.A1:.C3]![.B2:.D4]': 'A1:C3 B2:D4',
  'of:=IF([.A1]="";;-2^2%)': 'IF(A1="",,-2^2%)',
  'of:=COM.MICROSOFT.XLOOKUP([.A1];[.B1:.B9];[.C1:.C9])': 'XLOOKUP(A1,B1:B9,C1:C9)',
  'of:=LEGACY.NORMSDIST(1)': 'NORMSDIST(1)',
  'of:=1+LOGNORMDIST(ABS([.A1]);1;2;TRUE)*2': '1+LOGNORMDIST(ABS(A1),1,2)*2',
  'of:=HYPGEOMDIST(1;2;3;4;FALSE)+HYPGEOMDIST(LOGNORMDIST(1;2;3;TRUE);2;3;4;FALSE)': 'HYPGEOMDIST(1,2,3,4)+HYPGEOMDIST(LOGNORMDIST(1,2,3),2,3,4)',
  'of:=COM.MICROSOFT.CEILING(-1.5;-1)': 'CEILING(-1.5,-1)',
  'of:=CEILING(1.5)': 'CEILING.MATH(1.5)',
  'of:=[.#REF!]+#N/A': '#REF!+#N/A',
  'of:=Total * 2': 'Total * 2',
  'of:=SUM([$Jan.A1:$Mar.B2])': 'SUM(Jan:Mar!A1:B2)',
  'of:=SUM([$Jan.A1:$Mar.A1])': 'SUM(Jan:Mar!A1)',
  "of:=['file:///tmp/other.ods'#$Sheet1.A1]": "'file:///tmp/[other.ods]Sheet1'!A1",
  'of:=COM.MICROSOFT.SINGLE([.A1:.A9])': '@A1:A9',
  'of:=COM.MICROSOFT.ANCHORARRAY([.A1])': 'A1#',
  "of:=$Data.Rate*$'My sheet'.Rate": "Data!Rate*'My sheet'!Rate",
  'of:=COM.MICROSOFT.LET(_xlpm.x;[.A1];_xlpm.x*[.B1])': 'LET(x,A1,x*B1)',
  'of:=SUM(COM.MICROSOFT.SINGLE(ABS([.A1:.A9]))+COM.MICROSOFT.ANCHORARRAY(([.A1])))': 'SUM(@ABS(A1:A9)+(A1)#)',
};

test('OpenFormula and Excel say the same in different words', () => {
  for (const [open, plain] of Object.entries(BOTH)) {
    expect(fromOpenFormula(open)).toBe(plain);
    expect(toOpenFormula(plain)).toBe(open);
  }
});

test('names of the workbook are marked, for Excel does not find those of one sheet otherwise', () => {
  const place = { workbook: { sheets: [], names: [{ name: 'Rate', formula: '1' }] }, sheet: 0, row: 0, column: 0 };
  expect(toOpenFormula('RATE*Other+LET(x,Rate,x)', place)).toBe('of:=$$RATE*Other+COM.MICROSOFT.LET(_xlpm.x;$$Rate;_xlpm.x)');
  // As Excel writes them
  expect(fromOpenFormula("of:=$$Rate*'Data'.$$Rate+'My sheet'.$$Rate+COM.MICROSOFT.LET($$_xlpm.x;1;_xlpm.x)")).toBe("Rate*Data!Rate+'My sheet'!Rate+LET(x,1,x)");
});

test("Excel's newer names are written as the standard's own, for it does not read the others", () => {
  const cases = {
    'STDEV.S(A1:A9)': 'STDEV([.A1:.A9])', 'NORM.S.INV(0.5)': 'LEGACY.NORMSINV(0.5)', 'LOGNORM.DIST(1,2,3,FALSE)': 'LOGNORMDIST(1;2;3;FALSE)', 'F.DIST(1,2,3,TRUE)': 'FDIST(1;2;3;TRUE)',
    'BETA.DIST(0.5,1,2,TRUE)': 'BETADIST(0.5;1;2;0;1;TRUE)', 'BETA.DIST(0.5,1,2,FALSE,,3)': 'BETADIST(0.5;1;2;0;3;FALSE)', 'NORM.S.DIST(1,TRUE)': 'COM.MICROSOFT.NORM.S.DIST(1;TRUE)',
  };
  for (const [plain, open] of Object.entries(cases)) expect(toOpenFormula(plain)).toBe(`of:=${open}`);
  for (const plain of ['CHISQ.DIST(1,2,TRUE)', 'CHISQ.INV(0.5,2)', 'SKEW.P(A1:A9)', 'F.INV(0.5,1,2)', 'BETA.DIST(MAX({1,2},3),1,2,TRUE,0,1)']) expect(fromOpenFormula(toOpenFormula(plain))).toBe(plain);
  expect(fromOpenFormula('of:=COM.MICROSOFT.STDEV.S([.A1:.A9])+STDEV(1;2)+CHISQDIST(1;2)')).toBe('STDEV.S(A1:A9)+STDEV(1,2)+CHISQDIST(1,2)');
});

test('the two functions with one argument more are the newer ones if it is not the usual one', () => {
  expect(fromOpenFormula('of:=LOGNORMDIST(1;2;3;FALSE())')).toBe('LOGNORM.DIST(1,2,3,FALSE())');
  expect(fromOpenFormula('of:=LOGNORMDIST(1;2;3;TRUE())')).toBe('LOGNORMDIST(1,2,3)');
  expect(fromOpenFormula('of:=HYPGEOMDIST(1;2;3;4;[.A1])')).toBe('HYPGEOM.DIST(1,2,3,4,A1)');
  expect(fromOpenFormula('of:=LOGNORMDIST(1;2;3)')).toBe('LOGNORMDIST(1,2,3)');
});

test('writes tables as the places they are', () => {
  const table = { id: 't', name: 'Prices', range: 'B2:C5', columns: [{ name: 'Item' }, { name: 'Price' }] };
  const workbook = { sheets: [sheetOf('One', {}, { tables: [table] }), sheetOf('Two', {})] };
  const write = (formula: string, sheet = 0) => toOpenFormula(formula, { workbook, sheet, row: 3, column: 3 });
  expect(write('SUM(Prices[Price])')).toBe('of:=SUM([.$C$3:.$C$5])');
  expect(write('SUM(prices[#All])', 1)).toBe('of:=SUM([$One.$B$2:.$C$5])');
  expect(toOpenFormula('[@Price]*2', { workbook, sheet: 0, row: 3, column: 2 })).toBe('of:=[.$C4]*2');
  expect(write('SUM(Nothing[Price])')).toBe('of:=SUM([.#REF!])');
});

test('reads what older and careless files have', () => {
  const cases: Record<string, string> = {
    'of:=com.microsoft.concat(MyOwn(1))': 'concat(MyOwn(1))', 'oooc:=SUM([.A1];[.B1])': 'SUM(A1,B1)', '=SUM([.A1:.B1])': 'SUM(A1:B1)', 'msoxl:=SUM(A1,B1)': 'SUM(A1,B1)', 'of:=[.A1]=Err:502': 'A1=#VALUE!', 'of:=SUM([.A1]~[.B1])': 'SUM((A1,B1))',
    "of:=$$'My name'+1": 'My name+1', 'of:=ORG.LIBREOFFICE.EASTERSUNDAY(2024)': 'EASTERSUNDAY(2024)', 'of:=COM.SUN.STAR.SHEET.ADDIN.ANALYSIS.GETBIN2DEC(1)': 'BIN2DEC(1)', "of:=[.A1:'It''s'.B2]": 'A1:B2',
  };
  for (const [open, plain] of Object.entries(cases)) expect([open, fromOpenFormula(open)]).toEqual([open, plain]);
});

test('what is no formula stays what it is', () => {
  expect(toOpenFormula('SUM(A1')).toBe('msoxl:=SUM(A1');
  expect(fromOpenFormula(toOpenFormula('SUM(A1'))).toBe('SUM(A1');
});

test('both ways of writing give the same tree', () => {
  expect(parseOpenFormula('of:=SUM([.A1:.B2];[$Sheet2.C3])')).toEqual(parse('SUM(A1:B2,Sheet2!C3)'));
});
