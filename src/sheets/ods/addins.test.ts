import { expect, test } from 'vitest';
import { addInInputs } from './addins.ts';

test('Calc lifts add-in arguments in matrix formulas, without flattening aggregate inputs or coercing text to numbers', () => {
  expect(addInInputs('IF(B1:B3>1,BIN2DEC(E1:E3),0)', true)).toBe('IF(B1:B3>1,BIN2DEC(+E1:E3),0)');
  expect(addInInputs('XNPV(A1:A2,B1:B2,C1:C2)', true)).toBe('XNPV(+A1:A2,B1:B2,C1:C2)');
  expect(addInInputs('YEARFRAC(A1:A2,B1:B2,1)', true)).toBe('YEARFRAC(+A1:A2,+B1:B2,1)');
  expect(addInInputs('BIN2DEC(E1:E3)', false)).toBe('BIN2DEC(E1:E3)');
  for (const formula of [
    'BIN2DEC(E1)', 'BIN2DEC(+E1:E3)', 'IMSUM(B1:B2)', 'SUMPRODUCT(A1:A2,B1:B2)',
    'COMPLEX(A1:A2,B1:B2,C1:C2)', 'BIN2HEX(A1:A2,B1:B2)', 'XIRR(A1:A2,B1:B2,C1:C2)',
    'ERF(A1:A2,B1:B2)', 'YEARFRAC(A1:A2,B1:B2,C1:C2)', 'INTRATE(A1:A2,B1:B2,1,2,C1:C2)',
  ]) expect(addInInputs(formula, true)).toBe(formula);
});

test('Calc passes logical constants to add-ins as numbers, and distinguishes an empty ERF upper limit from zero', () => {
  expect(addInInputs('COMPLEX(TRUE(),FALSE)', false)).toBe('COMPLEX(--TRUE(),--FALSE)');
  expect(addInInputs('ERF(TRUE(),)', false)).toBe('ERF(--TRUE())');
  expect(addInInputs('ERF(1,)', false)).toBe('ERF(1)');
  for (const formula of ['ERF(1,0)', 'ERF(,1)', 'ERF(1,FALSE()+0)', 'IF(TRUE(),1,FALSE())', 'BIN2DEC("FALSE")'])
    expect(addInInputs(formula, false)).toBe(formula);
});
