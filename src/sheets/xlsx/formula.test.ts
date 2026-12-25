import { expect, test } from 'vitest';
import { readFormula, writeFormula } from './formula.ts';

test.each([
  ['SUM(A1:B2)', 'SUM(A1:B2)'],
  ['XLOOKUP(1,A:A,B:B)', '_xlfn.XLOOKUP(1,A:A,B:B)'],
  ['SORT(FILTER(A1:A9,B1:B9>1))', '_xlfn._xlws.SORT(_xlfn._xlws.FILTER(A1:A9,B1:B9>1))'],
  ['LET(x,1,y,x+1,x*y)', '_xlfn.LET(_xlpm.x,1,_xlpm.y,_xlpm.x+1,_xlpm.x*_xlpm.y)'],
  ['LAMBDA(a,b,a+b)(1,2)', '_xlfn.LAMBDA(_xlpm.a,_xlpm.b,_xlpm.a+_xlpm.b)(1,2)'],
  ['LET(f,LAMBDA(n,n+1),f(2))', '_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.n,_xlpm.n+1),_xlpm.f(2))'],
  ['SUM(A1#)', 'SUM(_xlfn.ANCHORARRAY(A1))'],
  ['@A1:A9+1', '_xlfn.SINGLE(A1:A9)+1'],
  ['@INDEX(A1:A9,2)', '_xlfn.SINGLE(INDEX(A1:A9,2))'],
  ['"_xlfn.X"&A1', '"_xlfn.X"&A1'],
])('%s is %s in a file', (model, file) => {
  expect(writeFormula(model)).toBe(file);
  expect(readFormula(file)).toBe(model);
});

test('columns of the same row are named in full', () => {
  expect(writeFormula('[@Price]*T[@[Tax rate]]+SUM([Price])', 'Sales')).toBe('Sales[[#This Row],[Price]]*T[[#This Row],[Tax rate]]+SUM([Price])');
});

test('an equals sign in front, as some programs write, is not part of the formula', () => {
  expect(readFormula('=A1')).toBe('A1');
});

test('functions of Excel 2007 have no prefix, whatever their case', () => {
  expect(writeFormula('sumifs(A:A,B:B,1)+iferror(A1,2)')).toBe('sumifs(A:A,B:B,1)+iferror(A1,2)');
});
