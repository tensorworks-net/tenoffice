import { expect, test } from 'vitest';
import { cellName, parseCell, rangeName } from '../../refs.ts';
import { Bench } from '../testing.ts';
import { arrowsFrom, arrowsOfError, arrowsTo, dependentLevels, dependentsOf, hasError, precedentLevels, precedentsOf, traceError } from './trace.ts';

const at = (name: string, sheet = 0) => ({ sheet, ...parseCell(name)! });
const cell = ({ sheet, row, column }: { sheet: number; row: number; column: number }): string => `${sheet ? `${sheet}!` : ''}${cellName(row, column)}`;
const area = ({ sheet, ...range }: Parameters<typeof rangeName>[0] & { sheet: number }): string => `${sheet ? `${sheet}!` : ''}${rangeName(range)}`;
const bench = await Bench.of({ One: { A1: 1, A2: 2, B1: '=SUM(A1:A2)+A1+A1', B2: '=B1*Two!A1', C1: '=B1+B2', D1: '#=SEQUENCE(2)', E1: '=D2' }, Two: { A1: '=One!A1', A2: '=One!B2' } });
const { calculation } = bench;

test('what a cell uses, and what uses it', () => {
  expect(precedentsOf(calculation, at('B1')).map(area)).toEqual(['A1:A2', 'A1']);
  expect(precedentsOf(calculation, at('A1'))).toEqual([]);
  expect(dependentsOf(calculation, at('A1')).map(cell)).toEqual(['B1', '1!A1']);
  expect(dependentsOf(calculation, at('D2')).map(cell)).toEqual(['E1']);
});
test('level by level, each once', () => {
  expect([...precedentLevels(calculation, at('C1'))].map((level) => level.map(area))).toEqual([['B1', 'B2'], ['A1:A2', 'A1', '1!A1']]);
  expect([...dependentLevels(calculation, at('A1'))].map((level) => level.map(cell))).toEqual([['B1', '1!A1'], ['C1', 'B2'], ['1!A2']]);
});
test('levels end in a circle', async () => {
  const round = (await Bench.of({ One: { A1: '=B1', B1: '=A1' } })).calculation;
  expect([...dependentLevels(round, at('A1'))].map((level) => level.map(cell))).toEqual([['B1']]);
  expect([...precedentLevels(round, at('A1'))].map((level) => level.map(area))).toEqual([['B1']]);
});
const arrow = ({ from, to }: ReturnType<typeof arrowsTo>[number]): string => `${area(from)} > ${cell(to)}`;
test('arrows, from all that a formula uses and to all that use a cell, as far as is asked for', () => {
  expect(arrowsTo(calculation, at('C1'), 1).map(arrow)).toEqual(['B1 > C1', 'B2 > C1']);
  expect(arrowsTo(calculation, at('C1'), 2).map(arrow)).toEqual(['B1 > C1', 'B2 > C1', 'A1:A2 > B1', 'A1 > B1', 'B1 > B2', '1!A1 > B2']);
  expect(arrowsTo(calculation, at('C1'), 9)).toHaveLength(7);
  expect(arrowsTo(calculation, at('C1'), 9, 3)).toHaveLength(3);
  expect(arrowsTo(calculation, at('A1'), 1)).toEqual([]);
  expect(arrowsFrom(calculation, at('A1'), 1).map(arrow)).toEqual(['A1 > B1', 'A1 > 1!A1']);
  expect(arrowsFrom(calculation, at('A1'), 2).map(arrow)).toEqual(['A1 > B1', 'A1 > 1!A1', 'B1 > C1', 'B1 > B2', '1!A1 > B2']);
});
test('arrows end in a circle', async () => {
  const round = (await Bench.of({ One: { A1: '=B1', B1: '=A1' } })).calculation;
  expect(arrowsTo(round, at('A1'), 9).map(arrow)).toEqual(['B1 > A1', 'A1 > B1']);
  expect(arrowsFrom(round, at('A1'), 9).map(arrow)).toEqual(['A1 > B1', 'B1 > A1']);
});
test('where an error comes from', async () => {
  const wrong = (await Bench.of({ One: { A1: 0, A2: '=1/A1', A3: 5, B1: '=SUM(A1:A3)', C1: '=B1+A3', D1: '=C1+A2' } })).calculation;
  expect(traceError(wrong, at('D1')).map(cell)).toEqual(['D1', 'C1', 'B1', 'A2']);
  expect(traceError(wrong, at('A2')).map(cell)).toEqual(['A2']);
  expect(arrowsOfError(wrong, at('D1')).map(arrow)).toEqual(['C1 > D1', 'B1 > C1', 'A2 > B1']);
  expect(arrowsOfError(wrong, at('A2'))).toEqual([]);
  expect([['A1', 'A3'], ['A1', 'A1']].map(([from, to]) => hasError(wrong, { sheet: 0, top: at(from!).row, left: 0, bottom: at(to!).row, right: 0 }))).toEqual([true, false]);
});
