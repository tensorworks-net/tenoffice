import { describe, expect, test } from 'vitest';
import { toLinear } from '../linear/write.ts';
import { mathRun as run } from '../model.ts';
import { fromLatex } from './read.ts';
import { toLatex } from './write.ts';

const read = (latex: string): string => toLinear(fromLatex(latex));

describe('LaTeX is read', () => {
  test.each([
    ['x^2', 'x^2'], ['x_i^{10}', 'x_i^10'], ['x^10', 'x^1 0'], ["f'(x)", 'f^′(x)'],
    ['\\frac{a+b}{2}', '(a+b)/2'], ['\\frac12', '1/2'], ['{a \\over b}', 'a/b'], ['\\binom nk', '(n¦k)'], ['\\sqrt[3]{x+1}', '√(3&x+1)'],
    ['\\sum_{k=0}^n k^2 + 1', '∑_(k=0)^n▒k^2+1'], ['\\int_0^1 x\\,dx = 1', '∫_0^1▒〖x\u2009dx〗=1'],
    ['\\sin^2 x + \\cos x', 'sin^2 x+cos x'], ['\\lim_{x \\to 0} f(x)', 'lim┬(x→0) 〖f(x)〗'], ['\\operatorname{rot} F', 'rot⁡F'],
    ['\\left\\{ \\frac ab \\right.', '{a/b┤'], ['\\left( a \\middle| b \\right)', '(a│b)'], ['(a+b)^2', '(a+b)^2'], ['[0,1)', '[0,1)'],
    ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', '(■(a&b@c&d))'], ['\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{else} \\end{cases}', '{█(1&x>0@0&"else")┤'],
    ['\\begin{aligned} a &= b \\\\ &= c \\end{aligned}', '█(a&=b@&=c)'], ['\\mathbb{R}^n', 'ℝ^n'], ['\\mathbf{x}\\cdot\\vec v', '𝐱⋅v⃗'], ['\\overline{ab}', '¯ab'],
    ['\\underbrace{a+b}_{n}', '⏟(a+b)_n'], ['{}_6^{14}C', '(_6^14)C'], ['a \\not= b \\not\\in C', 'a≠b∉C'], ['$$x\\le y$$', 'x≤y'], ['x % is a comment\n+ y', 'x+y'], ['a\\;b', 'a\u2005b'],
    ['\\xrightarrow{f}', '→┴f'], ['\\boxed{x}', '▭(x)'], ['\\unknown{x}', '"\\unknown"x'],
  ])('%s', (latex, linear) => expect(read(latex)).toBe(linear));

  test('damaged as it may be', () => {
    for (const latex of ['', '{', '}', '^', '_', '\\', '\\frac', '\\frac{a', '\\left(', '\\right)', '\\begin{matrix} a & ', '\\end{x}', '\\begin', '&', '\\\\', '\\sqrt[', '^^^', "'", '\\not', '\\middle|', '{'.repeat(3000), '\\sqrt'.repeat(3000)]) {
      expect(() => read(latex)).not.toThrow();
    }
  });
  test('lines', () => expect(fromLatex('a \\\\ b').lines).toEqual([[run('a\vb')]]));
});

describe('LaTeX is written', () => {
  test('as it is read', () => {
    for (const latex of ['x^{2}', '\\frac{a+b}{2}', '\\sqrt[3]{x}', '\\sum_{k=0}^{n} k^{2}', '\\int\\limits_{0}^{1} x', '\\sin x', '\\sin^{2} x', '\\lim_{x\\to 0} x', '\\operatorname{rot} F', '\\alpha\\beta x',
      '\\alpha x', '(a+b)^{2}', '\\left(\\frac{a}{b}\\right)', '\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}', '\\begin{cases}1 & x>0 \\\\ 0 & \\text{else}\\end{cases}', '\\begin{aligned}a&=b \\\\ &=c\\end{aligned}',
      '\\mathbb{R}', '\\mathbf{x}+\\mathrm{d}y', '\\hat{x}', '\\widehat{xy}', '\\overline{ab}', '\\underbrace{a+b}_{n}', '{}_{6}^{14}C', '\\binom{n}{k}', '\\text{if }x', '\\overset{f}{=}', '\\boxed{x}', '\\cancel{x}',
      '\\left\\{a\\right.', '\\lfloor x\\rfloor']) {
      expect.soft(toLatex(fromLatex(latex))).toBe(latex);
    }
  });
  test('letters of the alphabets that Unicode has', () => expect(toLatex([run('𝐱𝔸α')])).toBe('\\mathbf{x}\\mathbb{A}\\alpha'));
});
