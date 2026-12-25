import { expect, test } from 'vitest';
import { carefully, referencesIn, withReferences } from './references.ts';

const texts = (formula: string): string[] => referencesIn(formula).map(({ at, end }) => formula.slice(at, end));

test('finds the places in a formula, and what else belongs to a sheet', () => {
  expect(texts('SUM(A1:$B$2,LOG10(C3))+1E5*x.y1&"A9""B9"-Sheet1!D4+\'My sheet\'!E5:F6+Sheet1!Total')).toEqual(['A1:$B$2', 'C3', 'Sheet1!D4', "'My sheet'!E5:F6", 'Sheet1!Total']);
  expect(texts('SUM(A:B,$1:3)+[1]S!A1+Jan:Dec!B2+A1#+S!#REF!+Größe+T1[x]')).toEqual(['A:B', '$1:3', '[1]S!A1', 'Jan:Dec!B2', 'A1', 'S!#REF!']);
});

test('writes them differently', () => {
  expect(withReferences('A1+B2*S!C3', ({ area, prefix }) => (area!.from.row === 1 ? 'X' : prefix && 'Y'))).toBe('A1+X*Y');
  expect(withReferences('1+2', () => 'X')).toBe('1+2');
});

test('the quick way finds the same as the tokens', () => {
  const PARTS = [
    'A1', '$B$2', 'C$3', '$D4', 'XFD1048576', 'XFE1', 'A1048577', 'A0', 'ABCD1', 'a1', 'R1C1', ':', ':', ':', '!', '!', "'", "'My sheet'", "'It''s'", '"', '"A1"', '"a""b"', '(', ')', '[', ']', '[1]',
    'Sheet1', 'S', 'x.y', '_a', 'LOG10', 'SUM(', '1', '12.5', '1E5', '1e', '.5', '+', '-', '*', ',', ' ', '#REF!', '#', '$', '$A', '$1', 'A', 'B', '{', '}', '%', '@', '=', '<>', '?', '\\', 'é', ';', '.', 'TRUE', '00001', 'A00000001',
  ];
  let seed = 7;
  const dice = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
  for (let i = 0; i < 20_000; i++) {
    const formula = Array.from({ length: 1 + dice(7) }, () => PARTS[dice(PARTS.length)]).join('');
    if (JSON.stringify(referencesIn(formula)) !== JSON.stringify(carefully(formula))) expect(referencesIn(formula), formula).toEqual(carefully(formula));
  }
});
