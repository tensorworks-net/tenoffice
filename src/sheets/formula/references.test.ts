import { expect, test } from 'vitest';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import { areaName, type Place } from '../refs.ts';
import { carefully, referencesIn, renumbered, withReferences } from './references.ts';

const texts = (formula: string): string[] => referencesIn(formula).map(({ at, end }) => formula.slice(at, end));

test('finds the places in a formula, and what else belongs to a sheet', () => {
  expect(texts('SUM(A1:$B$2,LOG10(C3))+1E5*x.y1&"A9""B9"-Sheet1!D4+\'My sheet\'!E5:F6+Sheet1!Total')).toEqual(['A1:$B$2', 'C3', 'Sheet1!D4', "'My sheet'!E5:F6", 'Sheet1!Total']);
  expect(texts('SUM(A:B,$1:3)+[1]S!A1+Jan:Dec!B2+A1#+S!#REF!+Größe+T1[x]')).toEqual(['A:B', '$1:3', '[1]S!A1', 'Jan:Dec!B2', 'A1', 'S!#REF!']);
});

test('writes them differently', () => {
  expect(withReferences('A1+B2*S!C3', ({ area, prefix }) => (area!.from.row === 1 ? 'X' : prefix && 'Y'))).toBe('A1+X*Y');
  expect(withReferences('1+2', () => 'X')).toBe('1+2');
});

const PARTS = [
  'A1', '$B$2', 'C$3', '$D4', 'XFD1048576', 'XFE1', 'A1048577', 'A0', 'ABCD1', 'a1', 'R1C1', ':', ':', ':', '!', '!', "'", "'My sheet'", "'It''s'", '"', '"A1"', '"a""b"', '(', ')', '[', ']', '[1]',
  'Sheet1', 'S', 'x.y', '_a', 'LOG10', 'SUM(', '1', '12.5', '1E5', '1e', '.5', '+', '-', '*', ',', ' ', '#REF!', '#', '$', '$A', '$1', 'A', 'B', '{', '}', '%', '@', '=', '<>', '?', '\\', 'é', ';', '.', 'TRUE', '00001', 'A00000001',
];
// Formulas thrown together of these.
function* formulas(count: number): Generator<string> {
  let seed = 7;
  const dice = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
  for (let i = 0; i < count; i++) yield Array.from({ length: 1 + dice(7) }, () => PARTS[dice(PARTS.length)]).join('');
}

test('the quick way finds the same as the tokens', () => {
  for (const formula of formulas(20_000)) {
    if (JSON.stringify(referencesIn(formula)) !== JSON.stringify(carefully(formula))) expect(referencesIn(formula), formula).toEqual(carefully(formula));
  }
});

test('ordinary formulas get other numbers for their rows and columns', () => {
  const down = (formula: string) => renumbered(formula, (row) => (row >= 4 ? row + 1 : row), (column) => (column > 25 ? column + 1 : column));
  expect(down('A5*2+SUM($B$1:B$5,"A5",x.y1,1E5)-LOG10(Z4)')).toBe('A6*2+SUM($B$1:B$6,"A5",x.y1,1E5)-LOG10(Z4)');
  expect(down('$AA5+AA1')).toBe('$AB6+AB1');
  expect(down('A1+B2')).toBe('A1+B2');
  // What is not that simple.
  expect(['Data!A5', '\'My sheet\'!A5', 'SUM(A:A)', 'SUM(5:6)', 'SUM(A5:A1048576)', 'a5', 'T1[x]', 'Größe', 'A5:INDEX(A1:A9,2)'].map(down)).toEqual(Array(9).fill(undefined));
  expect(renumbered('A5', () => -1, (column) => column)).toBeUndefined();
});

test('and then they are what they would be by the references', () => {
  const row = (at: number): number => (at >= 1 ? at + 1 : at), column = (at: number): number => (at >= 2 ? at + 1 : at);
  const moved = ({ row: r, column: c, ...rest }: Place): Place => ({ ...rest, row: row(r), column: column(c) });
  let quick = 0;
  for (const formula of formulas(20_000)) {
    const now = renumbered(formula, row, column);
    if (now === undefined) continue;
    quick++;
    const slow = withReferences(formula, ({ area }) => {
      const now = area && areaName({ ...area, from: moved(area.from), ...(area.to && { to: moved(area.to) }) });
      return area && now === areaName(area) ? undefined : now;
    });
    if (now !== slow) expect(now, formula).toBe(slow);
  }
  expect(quick).toBeGreaterThan(5000);
  expect([MAX_ROWS, MAX_COLUMNS]).toEqual([1_048_576, 16_384]);
});
