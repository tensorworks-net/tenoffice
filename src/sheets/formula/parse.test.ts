import { expect, test } from 'vitest';
import type { Node } from './ast.ts';
import { FormulaError, parse, tryParse } from './parse.ts';
import { print } from './print.ts';

// The tree with a parenthesis around everything, to see what belongs to what.
function shape(node: Node): string {
  switch (node.type) {
    case 'binary': return `(${shape(node.left)}${node.operator}${shape(node.right)})`;
    case 'unary': return `(${node.operator}${shape(node.operand)})`;
    case 'postfix': return `(${shape(node.operand)}${node.operator})`;
    case 'parentheses': return shape(node.inner);
    case 'call': return `${node.callee ? shape(node.callee) : node.name}[${node.args.map(shape).join('|')}]`;
    default: return print({ ...node, before: '', after: '' });
  }
}

test.each([
  ['1+2*3', '(1+(2*3))'],
  ['-2^2', '((-2)^2)'],
  ['2^-2^3', '((2^(-2))^3)'],
  ['2^50%', '(2^(50%))'],
  ['-A1%', '((-A1)%)'],
  ['1-2-3', '((1-2)-3)'],
  ['"a"&1+2="a3"', '(("a"&(1+2))="a3")'],
  ['A1:INDEX(B:B,3)', '(A1:INDEX[B:B|3])'],
  ['SUM(A1:B9 B2:C3)', 'SUM[(A1:B9 B2:C3)]'],
  ['SUM((A1,B2),C3)', 'SUM[(A1,B2)|C3]'],
  ['#REF!(SUM(A1:A2))', '#REF![SUM[A1:A2]]'],
  ['SUM((A1,B1:C3 C3))', 'SUM[(A1,(B1:C3 C3))]'],
  ['SUM(A1:B9 #REF!)', 'SUM[(A1:B9 #REF!)]'],
  ['#REF! A1:B9', '(#REF! A1:B9)'],
  ['SUM(A1 , B1)', 'SUM[A1|B1]'],
  ['PI( )', 'PI[]'],
  ['IF( ,)', 'IF[|]'],
  ['A1#+1', '((A1#)+1)'],
  ['@A1:A9*2', '((@A1:A9)*2)'],
  ['LAMBDA(x,x+1)(2)', 'LAMBDA[x|(x+1)][2]'],
  ['IF(A1,,2)', 'IF[A1||2]'],
  ['Sheet1!A1,Sheet1!B2', '(Sheet1!A1,Sheet1!B2)'],
])('%s is %s', (formula, expected) => expect(shape(parse(formula))).toBe(expected));

test.each([
  ' SUM( A1 , B2:C3 ) + 1.50 ', 'NOW()', 'F( )', 'IF(,,)', '{1,-2.5;"a""b",TRUE;#N/A,1E+30}', "'My sheet'!$A$1:B2*Jan:Dec!C3", '[1]Sheet1!A1+[1]!Name',
  'Table1[[#Headers],[A]:[B]]', "SUM(T[[#This Row],[a '[b']]])", '[@Col]', '_xlfn.XLOOKUP(1,A:A,2:2)', '_xlfn.LET(_xlpm.x,1,_xlpm.x+1)', 'A1:B2  B2:C3', 'SUM(A1:B2\n  B2:C3)', '1 + 2 %', '+ - 1', 'Sheet1!#REF!',
  "[3]!'NGG3 LAST'=0", "[3]!'NGG3'", "[2]!'it''s'",
])('%s is printed as it was', (formula) => expect(print(parse(formula))).toBe(formula));

test('structured references', () => {
  expect(parse('T[[#All],[Unit Price]:[Total]]')).toMatchObject({ table: 'T', parts: ['#All'], from: 'Unit Price', to: 'Total' });
  expect(parse('[@[Unit Price]]')).toMatchObject({ parts: ['#This Row'], from: 'Unit Price' });
  expect(parse("T['#A]")).toMatchObject({ table: 'T', parts: [], from: '#A' });
  expect(parse('T[]')).toMatchObject({ table: 'T', parts: [] });
  expect(print({ type: 'table', table: 'T', parts: ['#Totals'], from: 'a#b' })).toBe("T[[#Totals],[a'#b]]");
});

test('what is wrong is said with its place', () => {
  expect(() => parse('SUM(1,2')).toThrow(FormulaError);
  for (const [formula, at] of [['1+', 2], ['SUM(1 2)', 6], ['1)', 1], ['{1,A1}', 3], ['1+T[[a]', 2], ['1#', 1], ['A1##', 3], ['2*1E309', 2]] as const) {
    let found: unknown;
    try { parse(formula); } catch (error) { found = (error as FormulaError).at; }
    expect(found).toBe(at);
  }
  expect(tryParse('1+*2')).toBeUndefined();
});

test('the middle dot of Japanese is part of names of sheets and places', () => {
  expect(parse('Sheet・1!A1')).toMatchObject({ type: 'area', sheet: { sheet: 'Sheet・1' } });
  expect(parse('売上・合計*2')).toMatchObject({ type: 'binary', left: { type: 'name', name: '売上・合計' } });
});
