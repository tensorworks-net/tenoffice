import { expect, test } from 'vitest';
import { fromLatex } from './latex/index.ts';
import { roughSize } from './rough-size.ts';

// As large as LibreOffice makes them at 14 points.
test.each([
  ['\\frac{a+b}{2c}', 23.7, 28.5], ['\\sqrt[3]{x^2+y^2}', 37.5, 16.5], ['\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}', 110.6, 32.5],
  ['\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', 33.6, 30.6], ['\\mathbf{F}=m\\mathbf{a}, \\mathrm{d}x', 55.2, 13.3], ['\\lim_{x\\to 0}\\frac{\\sin x}{x}=1', 59.2, 28.5],
])('%s', (latex, width, height) => {
  const size = roughSize(fromLatex(latex), 14);
  expect(Math.abs(Math.log(size.width / width))).toBeLessThan(0.2);
  expect(Math.abs(Math.log(size.height / height))).toBeLessThan(0.2);
});
