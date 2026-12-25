import { expect, test } from 'vitest';
import { copyFormula, fromR1C1, toR1C1 } from './rewrite.ts';

test('a copied formula takes its relative places along', () => {
  expect(copyFormula('A1+$A1+A$1+$A$1+SUM(B2:$C$3)+D:D+2:2+S!A1', 1, 2)).toBe('C2+$A2+C$1+$A$1+SUM(D3:$C$3)+F:F+3:3+S!C2');
  expect(copyFormula('A1+S!B2', -1, 0)).toBe('#REF!+S!B1');
  expect(copyFormula('"A1"&LOG10(1)', 5, 5)).toBe('"A1"&LOG10(1)');
});

test('formulas of names come in on the other side where they leave the sheet', () => {
  expect(copyFormula('A1+$B2', -1, -2, true)).toBe('XFC1048576+$B1');
});

test('to R1C1 and back', () => {
  const origin = { row: 4, column: 3 }, formula = "SUM($A$1:D4)+'My sheet'!E5&A:A";
  expect(toR1C1(formula, origin)).toBe("SUM(R1C1:R[-1]C)+'My sheet'!RC[1]&C[-3]");
  expect(fromR1C1(toR1C1(formula, origin), origin)).toBe(formula);
});
