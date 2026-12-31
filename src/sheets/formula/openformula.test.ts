import { expect, test } from 'vitest';
import { originalFactors } from './odf-ranges.ts';
import { fromOpenFormula, parseOpenFormula, toOpenFormula } from './openformula.ts';
import { parse } from './parse.ts';
import { sheetOf } from './testing.ts';

// What OpenDocument files write, and the same in Excel's grammar.
const BOTH: Record<string, string> = {
  'of:=ORG.OPENOFFICE.CONVERT(100;"ATS";"EUR")': 'CONVERT_OOO(100,"ATS","EUR")',
  'of:=CONVERT(10;"m";"km")': 'CONVERT(10,"m","km")',
  'of:=JIS([.A1])': 'DBCS(A1)',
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
  'of:=COM.MICROSOFT.LAMBDA(_xlpm.x; _xlop.y; IF(COM.MICROSOFT.ISOMITTED(_xlpm.y);_xlpm.x;_xlpm.y))(1)': 'LAMBDA(x, [y], IF(ISOMITTED(y),x,y))(1)',
  'of:=SUM(COM.MICROSOFT.SINGLE(ABS([.A1:.A9]))+COM.MICROSOFT.ANCHORARRAY(([.A1])))': 'SUM(@ABS(A1:A9)+(A1)#)',
};

test('OpenFormula and Excel say the same in different words', () => {
  for (const [open, plain] of Object.entries(BOTH)) {
    expect(fromOpenFormula(open)).toBe(plain);
    expect(toOpenFormula(plain)).toBe(open);
  }
});

test('an explicit zero field counts all matching records only in Calc', () => {
  for (const fn of ['DCOUNT', 'DCOUNTA']) {
    for (const value of ['0', '0.0', '+0', '-0']) expect(fromOpenFormula(`of:=${fn}([.A1:.B9];${value};[.C1:.C2])`)).toBe(`${fn}(A1:B9,,C1:C2)`);
    expect(fromOpenFormula(`of:=${fn}([.A1:.B9];[.X1];[.C1:.C2])`)).toBe(`${fn}(A1:B9,X1,C1:C2)`);
  }
  expect(fromOpenFormula('of:=DSUM([.A1:.B9];0;[.C1:.C2])')).toBe('DSUM(A1:B9,0,C1:C2)');
});

test('empty OpenFormula aggregates receive an explicit argument for Excel', () => {
  const calls = {
    'SUM()': 'SUM(0)', 'MIN()': 'MIN(#VALUE!)', 'MAX()': 'MAX(#VALUE!)',
    'AVERAGE()': 'AVERAGE(#DIV/0!)', 'COUNT()': 'COUNT("")', 'PRODUCT()': 'PRODUCT(0)',
    'IFERROR(min( );SUM())': 'IFERROR(min( #VALUE!),SUM(0))',
    'SUM(;)': 'SUM(,)', 'SUM([.A1:.A3])': 'SUM(A1:A3)', 'COUNT("SUM()")': 'COUNT("SUM()")',
    'ROW()': 'ROW()', 'SUM(1;2)': 'SUM(1,2)',
  };
  for (const [source, expected] of Object.entries(calls)) {
    expect(fromOpenFormula('of:=' + source)).toBe(expected);
    expect(parseOpenFormula('of:=' + source)).toEqual(parse(expected));
  }
});

test('Calc writes AND and OR between comparisons, with equal precedence below arithmetic and comparisons', () => {
  const cases = {
    'of:=([.A1]=3)AND([.B1]=4)AND([.C1]=5)': 'AND((A1=3),(B1=4),(C1=5))',
    'of:=ISERROR([.A1])AND(ISERROR([.B1])AND([.C1]=5))': 'AND(ISERROR(A1),(AND(ISERROR(B1),(C1=5))))',
    'of:=IF((1=1)OR(1=2)AND(2)+1=3;AND(0;1);"(1)AND(2)")': 'IF(AND(OR((1=1),(1=2)),(2)+1=3),AND(0,1),"(1)AND(2)")',
    'of:=([.A1]) and ([.B1])': 'AND((A1) ,(B1))',
    'of:=([.A1])!AND(1;2)': '(A1) AND(1,2)',
  };
  for (const [open, plain] of Object.entries(cases)) expect(fromOpenFormula(open)).toBe(plain);
  expect(parseOpenFormula('of:=([.A1]=3)OR([.B1]=4)')).toEqual(parse('OR((A1=3),(B1=4))'));
  expect(toOpenFormula(fromOpenFormula('of:=([.A1]=3)AND([.B1]=4)'))).toBe('of:=AND(([.A1]=3);([.B1]=4))');
});

test('names of the workbook are marked, for Excel does not find those of one sheet otherwise', () => {
  const place = { workbook: { sheets: [], names: [{ name: 'Rate', formula: '1' }] }, sheet: 0, row: 0, column: 0 };
  expect(toOpenFormula('RATE*Other+LET(x,Rate,x)', place)).toBe('of:=$$RATE*Other+COM.MICROSOFT.LET(_xlpm.x;$$Rate;_xlpm.x)');
  // As Excel writes them
  expect(fromOpenFormula("of:=$$Rate*'Data'.$$Rate+'My sheet'.$$Rate+COM.MICROSOFT.LET($$_xlpm.x;1;_xlpm.x)")).toBe("Rate*Data!Rate+'My sheet'!Rate+LET(x,1,x)");
});

test('optional arguments, ordinary names, quoted formulas and table columns keep their own meanings', () => {
  expect(fromOpenFormula('of:=SUM(_xlop.Rate;_xlop.Total)')).toBe('SUM(_xlop.Rate,_xlop.Total)');
  expect(fromOpenFormula('of:=COM.MICROSOFT.LAMBDA(_xlop.x;SUM(_xlop.Rate;_xlpm.x))(1)')).toBe('LAMBDA([x],SUM(_xlop.Rate,x))(1)');
  expect(fromOpenFormula('of:=($$AND)OR(INDIRECT("R1C1";FALSE()))')).toBe('OR((AND),(INDIRECT("R1C1",FALSE())))');
  expect(fromOpenFormula('of:="(1)AND(2) _xlop.x"')).toBe('"(1)AND(2) _xlop.x"');
  const table = { id: 't', name: 'Prices', range: 'A1:B3', columns: [{ name: 'Item' }, { name: 'Price' }] };
  const place = { workbook: { sheets: [sheetOf('One', {}, { tables: [table] })] }, sheet: 0, row: 1, column: 0 };
  expect(toOpenFormula('LAMBDA([Price],SUM([Price])+Price)(1)', place)).toBe('of:=COM.MICROSOFT.LAMBDA(_xlop.Price;SUM([.$B$2:.$B$3])+_xlpm.Price)(1)');
  expect(toOpenFormula('LAMBDA(_xlop.Price,Price)(1)', place)).toBe('of:=COM.MICROSOFT.LAMBDA(_xlop.Price;_xlpm.Price)(1)');
});

test("Excel's newer names are written as the standard's own, for it does not read the others", () => {
  const cases = {
    'STDEV.S(A1:A9)': 'STDEV([.A1:.A9])', 'NORM.S.INV(0.5)': 'LEGACY.NORMSINV(0.5)', 'LOGNORM.DIST(1,2,3,FALSE)': 'LOGNORMDIST(1;2;3;FALSE)', 'F.DIST(1,2,3,TRUE)': 'FDIST(1;2;3;TRUE)',
    'BETA.DIST(0.5,1,2,TRUE)': 'COM.MICROSOFT.BETA.DIST(0.5;1;2;TRUE)', 'BETA.DIST(0.5,1,2,FALSE,,3)': 'COM.MICROSOFT.BETA.DIST(0.5;1;2;FALSE;;3)', 'NORM.S.DIST(1,TRUE)': 'COM.MICROSOFT.NORM.S.DIST(1;TRUE)',
  };
  for (const [plain, open] of Object.entries(cases)) expect(toOpenFormula(plain)).toBe(`of:=${open}`);
  for (const plain of ['CHISQ.DIST(1,2,TRUE)', 'CHISQ.INV(0.5,2)', 'SKEW.P(A1:A9)', 'F.INV(0.5,1,2)', 'BETA.DIST(MAX({1,2},3),1,2,TRUE,0,1)']) expect(fromOpenFormula(toOpenFormula(plain))).toBe(plain);
  expect(fromOpenFormula('of:=COM.MICROSOFT.STDEV.S([.A1:.A9])+STDEV(1;2)+CHISQDIST(1;2)')).toBe('STDEV.S(A1:A9)+STDEV(1,2)+CHISQDIST(1,2)');
});

test('the two Calc beta distributions keep their names and argument order', () => {
  for (const [open, plain] of [
    ['of:=COM.MICROSOFT.BETA.DIST(12;8;10;1;1;3)', 'BETA.DIST(12,8,10,1,1,3)'],
    ['of:=BETADIST(12;8;10;1;3;1)', 'BETADIST(12,8,10,1,3,1)'],
  ] as const) {
    expect(fromOpenFormula(open)).toBe(plain);
    expect(toOpenFormula(plain)).toBe(open);
  }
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

test('INDIRECT translates Calc A1 text for Excel and leaves names, R1C1 and other strings alone', () => {
  const cases = {
    'INDIRECT("Data.A1")': 'INDIRECT("Data!A1")',
    'INDIRECT("Data.$A1:Data.B$2")': 'INDIRECT("Data!$A1:B$2")',
    'SUM(INDIRECT("Data.A:A"))': 'SUM(INDIRECT("Data!A:A"))',
    'INDIRECT("densité_HQ."&ADDRESS(1;2))': 'INDIRECT("densité_HQ!"&ADDRESS(1,2))',
    'INDIRECT("Data.A1";FALSE())': 'INDIRECT("Data.A1",FALSE())',
    'INDIRECT("Rate.today")&"Data.A1"': 'INDIRECT("Rate.today")&"Data.A1"',
    'INDIRECT("Rate."&"today")': 'INDIRECT("Rate."&"today")',
    'INDIRECT("Data.A"&[.B1])': 'INDIRECT("Data.A"&B1)',
    'INDIRECT("Data.A1:.B1")': 'INDIRECT("Data.A1:.B1")',
  };
  for (const [source, expected] of Object.entries(cases)) {
    expect(fromOpenFormula('of:=' + source)).toBe(expected);
    expect(fromOpenFormula(toOpenFormula(expected))).toBe(expected);
  }
  expect(fromOpenFormula(`of:=INDIRECT("$'A.B''s'.$A$1")`)).toBe(`INDIRECT("'A.B''s'!$A$1")`);
  expect(fromOpenFormula('msoxl:=INDIRECT("Data.A1")')).toBe('INDIRECT("Data.A1")');
});

test('a long sum of calls with translated arguments avoids recursive rewrites', () => {
  const count = 5000;
  expect(fromOpenFormula('of:=' + Array(count).fill('INDIRECT("Data.A1")').join('+')))
    .toBe(Array(count).fill('INDIRECT("Data!A1")').join('+'));
});

test('SUMPRODUCT makes Calc logical arguments and blanks explicit without changing nested comparisons', () => {
  const cases = {
    'SUMPRODUCT([.B7:.B9]>11;[.C7:.C9];[.D7:.D9])': 'SUMPRODUCT(--(B7:B9>11),C7:C9,D7:D9)',
    'SUMPRODUCT(([.A1:.A2]=2);LEFT([.B1:.B2];2)="ok")': 'SUMPRODUCT(--((A1:A2=2)),--(LEFT(B1:B2,2)="ok"))',
    'SUMPRODUCT(IF([.A1:.A2]>2;1;0);[.B1:.B2])': 'SUMPRODUCT(IF(A1:A2>2,1,0),B1:B2)',
    'SUMPRODUCT(([.A1:.A2]>2)*[.B1:.B2])': 'SUMPRODUCT((A1:A2>2)*B1:B2)',
    'SUMPRODUCT([.B1:.B1];[.A1])': 'SUMPRODUCT(N(B1:B1),N(A1))',
    'SUMPRODUCT(TRUE();3)': 'SUMPRODUCT(--(TRUE()),3)',
    'SUMPRODUCT({TRUE;FALSE};{1;2})': 'SUMPRODUCT(N({TRUE,FALSE}),{1,2})',
    'SUMPRODUCT(2;)': 'SUMPRODUCT(2,0)',
    'SUMPRODUCT()': 'SUMPRODUCT()',
  };
  for (const [source, expected] of Object.entries(cases)) {
    expect(fromOpenFormula('of:=' + source)).toBe(expected);
    expect(fromOpenFormula(toOpenFormula(expected))).toBe(expected);
  }
  expect(fromOpenFormula('msoxl:=SUMPRODUCT(A1:A2>2,B1:B2)')).toBe('SUMPRODUCT(A1:A2>2,B1:B2)');
});

test('only literal clock times in TIMEVALUE and VALUE get the space before AM or PM', () => {
  expect(fromOpenFormula('of:=TIMEVALUE("12:00am")+VALUE("4PM")')).toBe('TIMEVALUE("12:00 am")+VALUE("4 PM")');
  expect(fromOpenFormula('of:=TIMEVALUE("4PM"&[.B1])&"12PM"')).toBe('TIMEVALUE("4PM"&B1)&"12PM"');
  expect(fromOpenFormula('of:=TIMEVALUE("4P")')).toBe('TIMEVALUE("4P")');
  expect(fromOpenFormula('of:=TIMEVALUE("04:02:03.5Pm")')).toBe('TIMEVALUE("04:02:03.5 Pm")');
});

test('Calc ASC splits the two horizontal strokes in the Excel expression just once', () => {
  const plain = 'ASC(SUBSTITUTE(A1,"―","ｰ"))&ASC("ASCII")';
  expect(fromOpenFormula('of:=ASC([.A1])&ASC("ASCII")')).toBe(plain);
  expect(fromOpenFormula(toOpenFormula(plain))).toBe(plain);
  expect(fromOpenFormula('of:=ASC("ASC(―)")')).toBe('ASC(SUBSTITUTE("ASC(―)","―","ｰ"))');
});

test('omitted array entries keep their positions without becoming search keys or changing optional arguments', () => {
  const cases = {
    '{||}': '{0;0;0}',
    '{;1;"";}': '{0,1,"",0}',
    'SUM({1|2|3|||})': 'SUM({1;2;3;"";"";""})',
    'LOOKUP(3;{1|2|3|||};{11|12|13|||})': 'LOOKUP(3,{1;2;3;#N/A;#N/A;#N/A},{11;12;13;"";"";""})',
    'IF([.A1];;INDEX({;2|;|3;};2;1))': 'IF(A1,,INDEX({"",2;"","";3,""},2,1))',
    'COUNTA({1;;3};{"a;;b";""; })': '(COUNTA({1,"",3},{"a;;b","", ""})-2)',
    '2*COUNTA({;})+COUNTA({1;;3}+1)': '2*(COUNTA({"",""})-2)+COUNTA({1,"",3}+1)',
    'MATCH("";{1||3};0)': 'MATCH("",{1;#N/A;3},0)',
    'SUM(1;IF(1;;2);3)&"{;;}"': 'SUM(1,IF(1,,2),3)&"{;;}"',
  };
  for (const [source, expected] of Object.entries(cases)) expect(fromOpenFormula('of:=' + source)).toBe(expected);
});

test('Calc can count several references and repeated cells in a union', () => {
  const cases = {
    'ROWS()+COLUMNS()': 'N(0)+N(0)',
    'COLUMNS([.A1:.D4];[.B1:.B4])': 'SUM(COLUMNS(A1:D4),COLUMNS(B1:B4))',
    'ROWS({1;2};{2|3})': 'SUM(ROWS({1,2}),ROWS({2;3}))',
    'COUNTBLANK(([.A1:.D4]~[.A1:.D4]))': 'SUM(COUNTBLANK(A1:D4),COUNTBLANK(A1:D4))',
    'COUNTIF(([.A1:.A2]~[.B1:.B2]);[.C1])': 'SUM(COUNTIF(A1:A2,C1),COUNTIF(B1:B2,C1))',
    'SUMIF(([.A1:.A2]~[.B1:.B2]);2)': 'SUM(SUMIF(A1:A2,2),SUMIF(B1:B2,2))',
    'SUMIF(([.A1:.A2]~[.B1:.B2]);2;[.A1:.B2])': 'SUMIF((A1:A2,B1:B2),2,A1:B2)',
    'GCD(;6)+LCM(6;)': 'GCD(0,6)+LCM(6,0)',
    'LCM([.A1])': 'LCM(--A1)',
  };
  for (const [open, plain] of Object.entries(cases)) expect(fromOpenFormula('of:=' + open)).toBe(plain);
  expect(fromOpenFormula('msoxl:=LCM(6,)')).toBe('LCM(6,)');
  const translated = fromOpenFormula('of:=LCM(([.A1]~[.B1:.B3]))');
  expect(originalFactors(translated)).toBe('LCM(A1:A1,B1:B3)');
  const edited = fromOpenFormula('of:=GCD([.B1:.C3])').replace('_twFactor*1', '_twFactor*2');
  expect(edited).toContain('_twFactor*2');
  expect(originalFactors(edited)).toBe(edited);
});
