import { expect, test } from 'vitest';
import { readZip } from '../../core/package/zip.ts';
import { createSheet, createWorkbook } from '../create.ts';
import { gridOf } from '../grid.ts';
import { read, write } from '../index.ts';
import type { Cell, Sheet } from '../model.ts';
import { readFormula, writeFormula, writeReadable } from './formula.ts';

test.each([
  ['SUM(A1:B2)', 'SUM(A1:B2)'],
  ['XLOOKUP(1,A:A,B:B)', '_xlfn.XLOOKUP(1,A:A,B:B)'],
  ['SORT(FILTER(A1:A9,B1:B9>1))', '_xlfn._xlws.SORT(_xlfn._xlws.FILTER(A1:A9,B1:B9>1))'],
  ['LET(x,1,y,x+1,x*y)', '_xlfn.LET(_xlpm.x,1,_xlpm.y,_xlpm.x+1,_xlpm.x*_xlpm.y)'],
  ['LAMBDA(a,b,a+b)(1,2)', '_xlfn.LAMBDA(_xlpm.a,_xlpm.b,_xlpm.a+_xlpm.b)(1,2)'],
  ['LAMBDA(a,[b],IF(ISOMITTED(b),a,b))(1)', '_xlfn.LAMBDA(_xlpm.a,_xlop.b,IF(_xlfn.ISOMITTED(_xlpm.b),_xlpm.a,_xlpm.b))(1)'],
  ['LET(f,LAMBDA(n,n+1),f(2))', '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n+1),_xlpm.f(2))'],
  ['SUM(A1#)', 'SUM(_xlfn.ANCHORARRAY(A1))'],
  ['@A1:A9+1', '_xlfn.SINGLE(A1:A9)+1'],
  ['@INDEX(A1:A9,2)', '_xlfn.SINGLE(INDEX(A1:A9,2))'],
  ['NETWORKDAYS(@#REF!,A38)', 'NETWORKDAYS(_xlfn.SINGLE(#REF!),A38)'],
  ['@#REF!:C1', '_xlfn.SINGLE(#REF!:C1)'],
  ['@A1:#REF!', '_xlfn.SINGLE(A1:#REF!)'],
  ['#REF!#', '_xlfn.ANCHORARRAY(#REF!)'],
  ['@0+@TRUE+@"a"', '_xlfn.SINGLE(0)+_xlfn.SINGLE(TRUE)+_xlfn.SINGLE("a")'],
  ['@-A1:A3+@{1,2}', '_xlfn.SINGLE(-A1:A3)+_xlfn.SINGLE({1,2})'],
  ['@A1:INDEX(B:B,2)*2', '_xlfn.SINGLE(A1:INDEX(B:B,2))*2'],
  ['@A1:B9 B2:C3', '_xlfn.SINGLE(A1:B9 B2:C3)'],
  ['@A1#', '_xlfn.SINGLE(_xlfn.ANCHORARRAY(A1))'],
  ['A1 #', '_xlfn.ANCHORARRAY(A1 )'],
  ['"_xlfn.X"&A1', '"_xlfn.X"&A1'],
  ['BYROW(A1:C3,SUM)', '_xlfn.BYROW(A1:C3,_xleta.SUM)'],
  ['REDUCE(0,Rate,MAX)', '_xlfn.REDUCE(0,Rate,_xleta.MAX)'],
  ['GROUPBY(Year,Rate,HSTACK(SUM,COUNT),,0)', '_xlfn.GROUPBY(Year,Rate,_xlfn.HSTACK(_xleta.SUM,_xleta.COUNT),,0)'],
  ['HSTACK(Rate,Year)', '_xlfn.HSTACK(Rate,Year)'],
  ['LET(sum,1,MAP(A1:A3,sum))', '_xlfn.LET(_xlpm.sum,1,_xlfn.MAP(A1:A3,_xlpm.sum))'],
  ['_xlfn.LATERTHANTHIS(1)+ENCODEURL(A1)', '_xlfn.LATERTHANTHIS(1)+_xlfn.ENCODEURL(A1)'],
  ['TRIMRANGE(A1:B9,2,2)', '_xlfn.TRIMRANGE(A1:B9,2,2)'],
])('%s is %s in a file', (model, file) => {
  expect(writeFormula(model)).toBe(file);
  expect(readFormula(file)).toBe(model);
});

test('Calc Analysis methods in XLSX become Excel ToolPak calls without changing strings or names', () => {
  const prefix = 'com.sun.star.sheet.addin.Analysis.get';
  const formula = readFormula(prefix + 'Eomonth(' + prefix.toUpperCase() + 'Edate(A1,2),1)');
  expect(formula).toBe('EOMONTH(EDATE(A1,2),1)');
  expect(writeFormula(formula)).toBe(formula);
  for (const source of ['"' + prefix + 'Eomonth(A1,1)"', prefix + 'Eomonth', prefix + 'Sum(1,2)', prefix + 'Custom(A1)'])
    expect(readFormula(source)).toBe(source);
});

test('XLSX exports array inputs in Calc aggregates without implicit intersection', async () => {
  const formulas = [
    'SUMPRODUCT(IFERROR(CEILING.MATH(Durations,300),0))', 'SUMPRODUCT(IFNA(A1:A3,0))',
    'SUMPRODUCT(IF(A1:A3>0,A1:A3,0))', 'SUMPRODUCT(A1:A3,TRANSPOSE(B1:D1))',
    'TEXTJOIN(";",0,TRANSPOSE(A1:B3))', 'CONCAT(TRANSPOSE(A1:B3))',
    'SUMPRODUCT(A1:A3*2)', 'SUMPRODUCT(IFERROR(A1,0))', 'TEXTJOIN(";",0,A1:A3)',
    'CONCAT(TRANSPOSE(1))', 'CONCAT("TRANSPOSE(A1:A3)")', 'SUMPRODUCT(A1:A3)+IFERROR(B1:B3,0)',
  ];
  const cells = formulas.map((formula, row): [number, number, Cell] => [row, 5, { formula }]);
  const book = { ...createWorkbook(), sheets: [createSheet('S', 's', gridOf({ cells }))], names: [{ name: 'Durations', formula: 'S!$A$1:$A$3' }] };
  const ods = await read(await write(book, 'ods'));
  for (const source of [book, ods]) {
    const { sheets: [sheet] } = await read(await write(source, 'xlsx'));
    for (const [row, formula] of formulas.entries()) {
      const cell = sheet!.grid.cell(row, 5);
      expect(cell?.formula).toBe(formula);
      expect(cell?.array).toBe(source === ods && row < 6 ? 'F' + (row + 1) : undefined);
      expect(cell?.dynamic).toBeUndefined();
    }
  }
});

test('columns of the same row are named in full', () => {
  expect(writeFormula('[@Price]*T[@[Tax rate]]+SUM([Price])', { table: 'Sales' })).toBe(
    'Sales[[#This Row],[Price]]*T[[#This Row],[Tax rate]]+SUM([Price])',
  );
});

test('brackets go around more than the operator alone would take', () => {
  expect(readFormula('_xlfn.SINGLE(A1+B1)')).toBe('@(A1+B1)');
  expect(readFormula('_xlfn.ANCHORARRAY(A1:INDEX(B:B,2))')).toBe('(A1:INDEX(B:B,2))#');
});

test('an intersection, range end or spill outside SINGLE stays outside it', () => {
  expect(readFormula('_xlfn.SINGLE(A1:A3) B2:C3')).toBe('(@A1:A3) B2:C3');
  expect(readFormula('_xlfn.SINGLE(#REF!):C3')).toBe('(@#REF!):C3');
  expect(readFormula('_xlfn.ANCHORARRAY(_xlfn.SINGLE(A1))')).toBe('(@A1)#');
  expect(readFormula('_xlfn.SINGLE(A1) + B1')).toBe('@A1 + B1');
});

test('an equals sign in front, as some programs write, is not part of the formula', () => {
  expect(readFormula('=A1')).toBe('A1');
});

test.each(['xls', 'xlsb', 'xlsx'] as const)('deleted sheet references retain the address as Excel does in %s', async (format) => {
  const formulas = ['#REF!A6', '#REF!$E$59', 'SUM(#REF!A1:B2,5)', '#REF!', 'A1+#REF!B2'];
  const cells = formulas.map((formula, row): [number, number, Cell] => [row, 0, { formula, value: { error: '#REF!' } }]);
  const workbook = createWorkbook({ sheets: [{ name: 'Here', grid: gridOf({ cells }) }] });
  const saved = (await read(await write(workbook, format))).sheets[0]!.grid;
  expect(formulas.map((_, row) => saved.cell(row, 0)?.formula)).toEqual(format === 'xlsx'
    ? ['#REF!', '#REF!', 'SUM(#REF!,5)', '#REF!', 'A1+#REF!'] : formulas);
});

test('Excel can remove the UDF prefix when saving a formula it cannot read', () => {
  expect(readFormula('DUMMYFUNCTION("COUNTIF(1,2)")')).toBe('COUNTIF(1,2)');
  expect(readFormula('DUMMYFUNCTION(A1)')).toBe('DUMMYFUNCTION(A1)');
  expect(readFormula('IFERROR(DUMMYFUNCTION("LEN(FORMULA(A1))"),17204)')).toBe('LEN(FORMULA(A1))');
  expect(readFormula('IFERROR(_xludf.DUMMYFUNCTION("COUNTIF(1,""<5"")"),"a&""b""")')).toBe('COUNTIF(1,"<5")');
});

test('calls with edits or other arguments stay intact', () => {
  for (const source of [
    'DUMMYFUNCTION("A1")', 'DUMMYFUNCTION("COUNTIF(1,2)"&)', 'DUMMYFUNCTION("COUNTIF(1,2)")+1',
    'IFERROR(DUMMYFUNCTION("COUNTIF(1,2)"),A1)', 'IFERROR(DUMMYFUNCTION("1+2"),0)',
    'IFERROR(DUMMYFUNCTION("COUNTIF(1,2)"),1+2)', 'DUMMYFUNCTION("' + '"'.repeat(500) + 'x)',
  ]) expect(readFormula(source)).toBe(source);
});

test('quoted arguments preserve surrogate pairs at the split between chunks', () => {
  const source = 'COUNTIF(1,"' + 'x'.repeat(108) + '😀' + 'y'.repeat(100) + '")';
  const encoded = writeReadable(source);
  expect(encoded).toContain('😀');
  expect(readFormula(encoded)).toBe(source);
});

test('functions of Excel 2007 have no prefix, whatever their case', () => {
  expect(writeFormula('sumifs(A:A,B:B,1)+iferror(A1,2)')).toBe('sumifs(A:A,B:B,1)+iferror(A1,2)');
});

test('ranges without what is empty at their ends', () => {
  expect(readFormula('SUM(_xlfn._TRO_TRAILING(A1:B9))+_xlfn._TRO_LEADING(A:A)+_xlfn._TRO_ALL(C:C)')).toBe(
    'SUM(TRIMRANGE(A1:B9,2,2))+TRIMRANGE(A:A,1,1)+TRIMRANGE(C:C,3,3)',
  );
});

test('functions of Excel 2007 lose a prefix that others gave them', () => {
  expect(readFormula('_xlfn.IFERROR(A1,_xlfn.SUMIFS(A:A,B:B,1))')).toBe('IFERROR(A1,SUMIFS(A:A,B:B,1))');
});

test.each([
  ['FACT()'], ['ROW((SUM(1),C1:C2))'], ['COUNTIF({1,2},">1")'], ['COUNTIF(A1:A3*2,1)'], ['RANK(1,{1,2})'], ['SUMIFS(A:A,B:B)'], ['IFS(1,2,3)'], ['1E+309'], ['{1,2;3}'],
  ['STYLE("Good")'], ['1+zoom(1)'], ['GET.CELL(38,A1)'], ['SORTBY(A1:A3,B1:B3,1,C1:C3)'], ['GETPIVOTDATA("a",A1,"b")'], ['LET(1,1,1)'], ['LET(A1,1,A1)'], ['LET(x,1,x,2,x)'], ['SUM(1'], ['SUM(FACT(),"say ""hi""")'],
])('Excel would not open a file with %s, so that is a text in it, and a formula here again', (formula) => {
  const told: string[] = [], file = writeReadable(formula, { onUnreadable: (what) => told.push(what) });
  expect(file).toMatch(/^_xludf\.DUMMYFUNCTION\("/);
  expect(told).toEqual([formula]);
  expect(readFormula(file)).toBe(formula);
});

test.each([
  ['COUNTIF(A1:A3,">1")'], ['COUNTIF(OFFSET(A1,0,0,3),1)'], ['COUNTIF((A1:A3,B1:B3),1)'], ['COUNTIF(#REF!,1)'], ['COUNTIF(Prices,1)'], ['RANK(A1,A1:A9)'], ['SUM(1,)'], ['ROW()'], ['SUMIFS(A:A,B:B,1,C:C,2)'],
  ['LET(x,1,y,2,x+y)'], ['LET(a_1,1,a_2,2,a_1)'], ['SORTBY(A1:A3,B1:B3)'], ['SORTBY(A1:A3,B1:B3,1,C1:C3,-1)'], ['GETPIVOTDATA("a",A1,"b",1)'], ['FILTER(A1:A3,B1:B3)'], ['THAIDIGIT("1")'],
  ['NOTHERE()'], ['IF(A1>0,"a","b")'], ['1E-300'],
])('and leaves %s as it is', (formula) => expect(writeReadable(formula).replace(/_xl(?:fn|ws|pm)\./g, '')).toBe(formula));

test.each(['xls', 'xlsb'] as const)('and .%s has all of them back', async (kind) => {
  const formulas = ['SORTBY(A1:A3,B1:B3,1,C1:C3)', 'LET(1,1,1)', 'STYLE("Good")', 'COUNTIF({1,2},">1")'], cells = formulas.map((formula, row): [number, number, Cell] => [row, 5, { formula, value: row }]);
  const { sheets: [sheet] } = await read(await write({ ...createWorkbook(), sheets: [createSheet('S', 's', gridOf({ cells }))] }, kind));
  expect(formulas.map((_, row) => sheet!.grid.cell(row, 5))).toEqual(formulas.map((formula, value) => ({ formula, value })));
});

test.each(['xlsm', 'xlsb'] as const)('macro sheets in .%s keep their functions', async (kind) => {
  const told: string[] = [], macro: Sheet = { ...createSheet('M', 'm', gridOf({ cells: [[0, 0, { formula: 'ALERT("a")' }], [1, 0, { formula: 'RETURN()' }]] })), type: 'macro' };
  const { sheets: [, sheet] } = await read(await write({ ...createWorkbook(), sheets: [createSheet('S', 's'), macro] }, kind, { onWarning: ({ message }) => told.push(message) }));
  expect([sheet!.type, sheet!.grid.cell(0, 0)?.formula, sheet!.grid.cell(1, 0)?.formula, told]).toEqual(['macro', 'ALERT("a")', 'RETURN()', []]);
});

test('a name can have functions of macro sheets, but only in a workbook with macros', async () => {
  const workbook = { ...createWorkbook(), names: [{ name: 'Color', formula: 'GET.CELL(38,Sheet1!$A$1)' }] };
  const written = async (kind: 'xlsx' | 'xlsm') => {
    const file = await write(workbook, kind);
    return [new TextDecoder().decode(readZip(file).get('xl/workbook.xml')!.read()).match(/<definedName [^>]*>(.*?)</)![1], (await read(file)).names[0]!.formula];
  };
  expect(await written('xlsm')).toEqual(['GET.CELL(38,Sheet1!$A$1)', 'GET.CELL(38,Sheet1!$A$1)']);
  expect(await written('xlsx')).toEqual(['_xludf.DUMMYFUNCTION("GET.CELL(38,Sheet1!$A$1)")', 'GET.CELL(38,Sheet1!$A$1)']);
});

test('a text of more than 255 characters is written as several', () => {
  const text = 'ab'.repeat(200), file = writeReadable(`LEN("${text}")`);
  expect(file).toMatch(/^LEN\(\("(ab){60}"&"/);
  expect(file.replaceAll('"&"', '')).toBe(`LEN(("${text}"))`);
});

test('Calc ADDRESS keeps the dot in text and lets Excel use its own syntax inside INDIRECT', () => {
  const cases = {
    'ADDRESS(1,1,2,,"Sheet2")': '("Sheet2."&ADDRESS(1,1,2))',
    'LEN(ADDRESS(2,3,1,1,"Sheet 3"))': `LEN(("'Sheet 3'."&ADDRESS(2,3,1,1)))`,
    'ADDRESS(2,3,1,TRUE(),"Data")': '("Data."&ADDRESS(2,3,1,TRUE()))',
    'ADDRESS(2,3,1,0,"Data")': '("Data!"&ADDRESS(2,3,1,0))',
    'ADDRESS(2,3,1,1,"")': 'ADDRESS(2,3,1,1)',
    'INDIRECT(ADDRESS(1,2,1,1,"Data"))': 'INDIRECT(ADDRESS(1,2,1,1,"Data"))',
    'ADDRESS(2,3,1,A1,"Data")': 'ADDRESS(2,3,1,A1,"Data")',
  };
  for (const [source, expected] of Object.entries(cases)) {
    expect(writeReadable(source, { fromOdf: true })).toBe(expected);
    expect(writeReadable(source)).toBe(source);
  }
});

test('ASC keeps Excel horizontal bars and converts Calc bars in references and nested calls', () => {
  expect(writeReadable('ASC(A1)')).toBe('ASC(A1)');
  expect(writeReadable('JIS(ASC(A1))', { fromOdf: true })).toBe('DBCS(ASC(SUBSTITUTE(A1,"―","ｰ")))');
});

test('OpenOffice currency conversion from Calc XLSX keeps its distinct name', () => {
  expect(readFormula('_xlfn.ORG.OPENOFFICE.CONVERT(100,"EUR","BGN")')).toBe('CONVERT_OOO(100,"EUR","BGN")');
  expect(readFormula('ORG.OPENOFFICE.CONVERT(100,"ATS","EUR")')).toBe('CONVERT_OOO(100,"ATS","EUR")');
});
