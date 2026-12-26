import { expect, test } from 'vitest';
import { BASE } from '../../core/edit/sequence.ts';
import { carriedText, NOTE, onTheWay, read, seenFrom, type CellId } from './carried.ts';

const cell = (row: number, column: number): CellId => [[BASE, row], [BASE, column]];

test('a formula that is carried has a note of its way, and none once it is back', () => {
  const there = carriedText('=B5*C5', cell(4, 3), cell(1, 3)), further = carriedText(there, cell(1, 3), cell(7, 3));
  expect(read(there)).toEqual({ text: '=B5*C5', way: { from: cell(4, 3), to: cell(1, 3) } });
  expect(read(further).way).toEqual({ from: cell(4, 3), to: cell(7, 3) });
  expect(carriedText(further, cell(7, 3), cell(4, 3))).toBe('=B5*C5');
  expect(carriedText('=B5', cell(4, 3), cell(4, 3))).toBe('=B5');
});

test('a note that is none is left out', () => {
  for (const note of ['', '[1]', '[[0,1],[0,2],[0,3],"x"]', '{']) expect(read(`${NOTE}${note}${NOTE}=B5`)).toEqual({ text: '=B5' });
  expect(read(`=B5${NOTE}`)).toEqual({ text: `=B5${NOTE}` });
});

test('its own row and column are those where it is now, unless they have a $', () => {
  const way = { from: cell(4, 3), to: [[2, 1], [BASE, 0]] as const }, at = (row: number, column: number, fixedRow = false) => ({ row, column, fixedRow, fixedColumn: false });
  expect(onTheWay({ from: at(4, 1), to: at(4, 3) }, way)).toMatchObject({ from: { row: [2, 1], column: 1 }, to: { row: [2, 1], column: 0 } });
  expect(onTheWay({ from: at(4, 1, true) }, way)).toMatchObject({ from: { row: 4 } });
  expect(onTheWay({ from: at(3, 1) }, way)).toMatchObject({ from: { row: 3 } });
});

test('formulas that say the same of their rows are known by that, and those that lead to other rows', () => {
  const [one, other] = [seenFrom('=B5*C5', cell(4, 3)), seenFrom('=B2*C2', cell(1, 3))];
  expect(one).toEqual({ ...other, leadsTo: { rows: false, columns: true } });
  expect(seenFrom(carriedText('=B5*C5', cell(4, 3), cell(1, 3)), cell(1, 3)).text).toBe(one.text);
  expect(seenFrom('=D4+C5', cell(4, 3)).leadsTo).toEqual({ rows: true, columns: true });
  expect(seenFrom('=B$1', cell(4, 1)).leadsTo).toEqual({ rows: false, columns: false });
});
