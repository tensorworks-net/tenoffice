import { expect, test } from 'vitest';
import { tokenize, type TokenizeOptions } from './tokens.ts';

const show = (source: string, options?: TokenizeOptions) => {
  const tokens = tokenize(source, options);
  expect(tokens.map(({ text }) => text).join('')).toBe(source);
  return tokens.filter(({ type }) => type !== 'space').map(({ type, text }) => (type === text ? type : `${type} ${text}`));
};

test('a formula of the usual parts', () => {
  expect(show('IF(A1>=1.5E+3, "a""b", TRUE)&-$B$2%')).toEqual([
    'function IF', '(', 'area A1', 'operator >=', 'number 1.5E+3', ',', 'text "a""b"', ',', 'logical TRUE', ')',
    'operator &', 'operator -', 'area $B$2', 'operator %',
  ]);
});

test('areas are one token: ranges, whole rows and whole columns', () => {
  expect(show('A1:B2+$A:$C+1:3')).toEqual(['area A1:B2', 'operator +', 'area $A:$C', 'operator +', 'area 1:3']);
  expect(show('A1:INDEX(B:B,3)')).toEqual(['area A1', 'operator :', 'function INDEX', '(', 'area B:B', ',', 'number 3', ')']);
});

test('what only looks like a cell is not one', () => {
  expect(show('LOG10(XFE1)+A0+A1B+ABC_1')).toEqual(['function LOG10', '(', 'name XFE1', ')', 'operator +', 'name A0', 'operator +', 'name A1B', 'operator +', 'name ABC_1']);
  expect(show('A1:LOG10(1)')).toEqual(['area A1', 'operator :', 'function LOG10', '(', 'number 1', ')']);
});

test('sheets go with what they are in front of', () => {
  expect(show("'It''s 1'!A1+Jan:Dec!B2+[1]Sheet1!C3:C4+[2]!Total+Sheet1!Rate+'C:\\x\\[b.xlsx]S'!A1")).toEqual([
    "area 'It''s 1'!A1", 'operator +', 'area Jan:Dec!B2', 'operator +', 'area [1]Sheet1!C3:C4', 'operator +', 'name [2]!Total', 'operator +',
    'name Sheet1!Rate', 'operator +', "area 'C:\\x\\[b.xlsx]S'!A1",
  ]);
});

test('errors, and places that were lost', () => {
  expect(show('#REF!Total*2')).toEqual(['error #REF!Total', 'operator *', 'number 2']);
  expect(show('#N/A+Sheet1!#REF!+#REF!A1+#DIV/0!')).toEqual(['error #N/A', 'operator +', 'error Sheet1!#REF!', 'operator +', 'error #REF!A1', 'operator +', 'error #DIV/0!']);
});

test('tables, with brackets in brackets and escapes', () => {
  expect(show("SUM(T1[[#Headers],[a'[b]:[c]])+[@Price]+T1[]")).toEqual([
    'function SUM', '(', "table T1[[#Headers],[a'[b]:[c]]", ')', 'operator +', 'table [@Price]', 'operator +', 'table T1[]',
  ]);
});

test('constants in braces, spills and single values', () => {
  expect(show('{1,"a";-2,#N/A}')).toEqual(['{', 'number 1', ',', 'text "a"', ';', 'operator -', 'number 2', ',', 'error #N/A', '}']);
  expect(show('@A1:A3+B1#')).toEqual(['operator @', 'area A1:A3', 'operator +', 'area B1', 'operator #']);
});

test('R1C1 places', () => {
  expect(show('SUM(R[-1]C:R1C[2],C1,RC)', { r1c1: true })).toEqual(['function SUM', '(', 'area R[-1]C:R1C[2]', ',', 'area C1', ',', 'area RC', ')']);
});

test('what makes no sense is still all there', () => {
  expect(show('"open')).toEqual(['unknown "open']);
  expect(show('1 ~ [oops')).toEqual(['number 1', 'unknown ~', 'table [oops']);
});
