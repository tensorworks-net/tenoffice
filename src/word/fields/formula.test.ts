import { expect, test } from 'vitest';
import { plainText, richText } from '../../core/text/text.ts';
import type { Table } from '../model.ts';
import { evaluate, FormulaError, type FormulaContext } from './formula.ts';

const tableOf = (...rows: string[][]): Table => ({ type: 'table', block: true, props: {}, columns: [], rows: rows.map((cells) => ({ props: {}, cells: cells.map((text) => ({ props: {}, content: richText(text) })) })) });
const context = (more: Partial<FormulaContext> = {}): FormulaContext =>
  ({ locale: { language: 'en-US', decimal: '.', group: ',' }, separator: ',', bookmark: () => undefined, table: () => undefined, textOf: (content) => plainText(content), ...more });
const value = (formula: string, more: Partial<FormulaContext> = {}): number | string => {
  try {
    return evaluate(formula, context(more)).value;
  } catch (error) {
    if (error instanceof FormulaError) return error.message;
    throw error;
  }
};

test('operators, from the strongest to the weakest', () => {
  expect(value('((-1 + X^2) * 3 - Y)/2', { bookmark: (name) => ({ X: '4', Y: '2' })[name] })).toBe(21.5);
  expect([value('2+3*4'), value('2^3^2'), value('10-2-3'), value('50%*4'), value('1+1=2'), value('3<>3'), value('2>=3')]).toEqual([14, 64, 5, 2, 1, 0, 0]);
});

test('functions', () => {
  expect([value('MOD(-21,5)'), value('ROUND(2.345, 2)'), value('ROUND(1234,-2)'), value('int(-3.7)'), value('AVERAGE(1,2,6)'), value('AND(1, 0)'), value('OR(1,0)'), value('NOT(0)')]).toEqual([-1, 2.35, 1200, -3, 3, 0, 1, 1]);
  expect([value('DEFINED(X)'), value('DEFINED(1+1)'), value('DEFINED(1/0)+1')]).toEqual([0, 1, 1]);
});

test('thousands and arguments, by the language', () => {
  expect([value('1,234.5'), value('SUM(1,234)')]).toEqual([1234.5, 235]);
  expect(value('SUM(1.234,5;2)', { locale: { language: 'de-DE', decimal: ',', group: '.' }, separator: ';' })).toBe(1236.5);
});

test('cells of the table it is in', () => {
  const table = tableOf(['Item', 'Price', '2'], ['Tea', '$1,200.50', '(3)'], ['', '10%', ''], ['Sum', '', '']);
  const at = (row: number, cell: number) => ({ cell: { table, row, cell } });
  expect(value('SUM(ABOVE)', at(3, 1))).toBeCloseTo(1200.6);
  expect(value('SUM(B1:B3)', at(3, 1))).toBeCloseTo(1200.6);
  expect(value('B2 * 2', at(0, 0))).toBe(2401);
  expect(value('SUM(LEFT)', at(1, 2))).toBe(1200.5);
  expect(value('SUM(C:C)', at(0, 0))).toBe(-1);
  expect(value('COUNT(2:2)', at(0, 0))).toBe(2);
  expect(value('SUM(ABOVE)')).toBe('!The Formula Not In Table');
});

test('cells to a side go on over empty ones next to the formula, up to one without a number', () => {
  const table = tableOf(['2', '20', '', ''], ['1', 'x', '3', '']);
  expect([value('SUM(LEFT)', { cell: { table, row: 0, cell: 3 } }), value('SUM(LEFT)', { cell: { table, row: 1, cell: 3 } })]).toEqual([22, 3]);
});

test('results have as many decimals as the numbers in them, and their thousands', () => {
  const { decimals, grouped } = evaluate('1,000.125 + 2.5', context());
  expect([decimals, grouped, evaluate('1/3', context()).decimals]).toEqual([3, true, 2]);
});

test('cells of a table with a bookmark', () => {
  const table = tableOf(['1', '2'], ['3', '4']);
  expect(value('SUM(Sales A1:B2) + Sales B2', { table: (name) => (name === 'Sales' ? table : undefined) })).toBe(14);
});

test('what goes wrong is said', () => {
  expect([value('1/0'), value('2+'), value('(1'), value('X+1'), value('1 2'), value('1,5+1'), value('NOPE(1)')])
    .toEqual(['!Zero Divide', '!Unexpected End of Formula', '!Syntax Error', '!Undefined Bookmark, X', '!Missing Operator', '!Syntax Error, ,', '!Syntax Error, 1']);
  expect(value('('.repeat(100_000))).toBe('!Syntax Error');
});
