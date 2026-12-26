import { describe, expect, test } from 'vitest';
import { mathRun as run, type Row } from '../model.ts';
import { fromLinear } from './read.ts';
import { toLinear } from './write.ts';

describe('UnicodeMath', () => {
  test('a fraction takes what is next to its sign, without the brackets around it', () => {
    expect(fromLinear('(a+b)/2c')).toEqual([{ type: 'fraction', numerator: [run('a+b')], denominator: [run('2c')] }]);
    expect(fromLinear('x+1/2')).toEqual([run('x+'), { type: 'fraction', numerator: [run('1')], denominator: [run('2')] }]);
  });
  test('what follows a fraction does not go on with its number', () => {
    const row: Row = [{ type: 'fraction', numerator: [run('10')], denominator: [run('9')] }, run('.81')];
    expect([toLinear(row), fromLinear(toLinear(row))]).toEqual(['10/9 .81', row]);
  });
  test('scripts are of one letter or one number', () => {
    expect(fromLinear('ab^2')).toEqual([run('a'), { type: 'script', base: [run('b')], sup: [run('2')] }]);
    expect(fromLinear('x_i^10')).toEqual([{ type: 'script', base: [run('x')], sub: [run('i')], sup: [run('10')] }]);
    expect(fromLinear('x^y^z')).toEqual([{ type: 'script', base: [run('x')], sup: [{ type: 'script', base: [run('y')], sup: [run('z')] }] }]);
  });
  test('sums have limits and something they are about', () => {
    expect(fromLinear('∑_(k=0)^n▒k')).toEqual([{ type: 'nary', operator: '∑', sub: [run('k=0')], sup: [run('n')], base: [run('k')] }]);
    expect(fromLinear('∫f')).toEqual([{ type: 'nary', operator: '∫', hideSub: true, hideSup: true, sub: [], sup: [], base: [run('f')] }]);
  });
  test('names of functions are upright and have an argument', () => {
    expect(fromLinear('sin x')).toEqual([{ type: 'function', name: [run('sin', { style: 'plain' })], base: [run('x')] }]);
    expect(fromLinear('𝐬𝐢𝐧 x')).toEqual([{ type: 'function', name: [run('sin', { style: 'bold' })], base: [run('x')] }]);
    expect(fromLinear('lim_(n→∞) a_n')).toEqual([{ type: 'function', name: [{ type: 'limit', position: 'below', base: [run('lim', { style: 'plain' })], limit: [run('n→∞')] }],
      base: [{ type: 'script', base: [run('a')], sub: [run('n')] }] }]);
  });
  test('names after a backslash', () => {
    expect(fromLinear('\\alpha +\\sqrt x')).toEqual([run('α+'), { type: 'radical', hideDegree: true, degree: [], base: [run('x')] }]);
    expect(fromLinear('\\nothing')).toEqual([run('\\nothing')]);
  });
  test('matrices and equations under each other', () => {
    expect(fromLinear('■(a&b@c)')).toEqual([{ type: 'matrix', columns: [{ count: 2, align: 'center' }], rows: [[[run('a')], [run('b')]], [[run('c')], []]] }]);
    expect(fromLinear('█(x&=1@y&=2)')).toEqual([{ type: 'array', rows: [[run('x&=1')], [run('y&=2')]] }]);
  });
  test('brackets of any kind, seen or not', () => {
    expect(fromLinear('[0,1)')).toEqual([{ type: 'delimiter', open: '[', close: ')', parts: [[run('0,1')]] }]);
    expect(fromLinear('{a┤')).toEqual([{ type: 'delimiter', open: '{', close: '', parts: [[run('a')]] }]);
    expect(fromLinear('|x|+|y|')).toEqual([{ type: 'delimiter', open: '|', close: '|', parts: [[run('x')]] }, run('+'), { type: 'delimiter', open: '|', close: '|', parts: [[run('y')]] }]);
  });
  test('what is half written stays', () => {
    for (const text of ['1/', '1/(', 'x^', 'x_(a+', '√', '/2', '(a', 'a)', '|a', '■(a', '∑', '"a', '^', '\\']) expect(toLinear(fromLinear(text)).replace(/\\(?=[^a-z]|$)/g, '')).toBe(text.replace(/\\/g, ''));
  });
  test('letters of other alphabets are letters with a look', () => {
    expect(fromLinear('𝐱ℝ')).toEqual([run('x', { style: 'bold' }), run('R', { style: 'plain', script: 'doubleStruck' })]);
    expect(fromLinear('𝑎b')).toEqual([run('a'), run('b', { style: 'plain' })]);
  });
  test('a structure that is there already is one thing', () => {
    const row: Row = [run('1/'), { type: 'radical', hideDegree: true, degree: [], base: [run('2')] }];
    expect(fromLinear(row)).toEqual([{ type: 'fraction', numerator: [run('1')], denominator: [row[1]] }]);
  });
  test('is written as it is read', () => {
    for (const text of ['x^2/(a+b)', '√(n&x+1)', '√x', '(a│b)', 'sin x', 'sin^2 x', 'log_2(x)', 'e^(-x^2)', '(_6^14)C', 'x┴"def"', '⏟(a+b)_n', '¯ab', '▁x', '▭(a+b)', '▭(48&a)',
      '■(a&b@c&d)', '{█(1&"if "x>0@0&x≤0)┤', '∑_(k=0)^n▒k^2', '∫_0^1▒〖x^2 dx〗', 'n¦k', '(n¦k)', 'x̂', '(ab)̂', 'lim┬(n→∞) a_n', '⟡(x)', 'a\\/b', '〖ab〗^2', '→┴ab', '□(a=b)', 'a⁄b', 'x^2 y',
      'x^2 a/b', '((a+b))/c', '|x/y|', '‖x‖', '⌊x⌋', '⟨a│b⟩']) expect.soft(toLinear(fromLinear(text))).toBe(text);
  });
});
