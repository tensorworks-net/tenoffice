import { expect, test } from 'vitest';
import { fromLatex } from '../latex/index.ts';
import { toStarMath } from './index.ts';

for (const [latex, starMath] of [
  ['\\frac{a+b}{2}', '{{a + b} over {2}}'],
  ['\\sqrt[3]{x}', 'nroot {3} {x}'],
  ['\\sum_{i=1}^n i^2', '{sum from {i = 1} to {n} {{i}^{2}}}'],
  ['\\int_0^1 x', '{int_{0}^{1} {x}}'],
  ['\\hat{x}\\vec{ab}', '{hat {x}} {widevec {a b}}'],
  ['= -1', '{} = - 1'],
  ['a=', 'a = {}'],
  ['\\sin x', '{func sin {x}}'],
  ['f(x)=\\begin{cases} x & y \\\\ -x & z\\end{cases}', 'f (x) = left lbrace matrix {alignr {x} # alignl {y} ## alignr {- x} # alignl {z}} right none'],
  ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', 'left ( matrix {{a} # {b} ## {c} # {d}} right )'],
  ['\\mathbb{R}', '"ℝ"'],
  ['\\mathbf{F}', 'bold nitalic F'],
  ['\\text{if "x"}', '"if \\"x\\""'],
  ['\\underbrace{a+b}_n', '{{a + b} underbrace {n}}'],
] as const) {
  test(`${latex} in StarMath`, () => expect(toStarMath(fromLatex(latex)).replaceAll('` ', '')).toBe(starMath));
}
