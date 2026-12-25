import { expect, test } from 'vitest';
import { parseCell } from '../../refs.ts';
import { Bench, type Entries } from '../testing.ts';
import { seekGoal } from './goal.ts';

const place = (name: string) => ({ sheet: 0, ...parseCell(name)! });
async function seek(cells: Entries, cell: string, target: number, changing: string) {
  const bench = await Bench.of({ Sheet1: cells }), before = bench.range('A1', 'D4'), found = seekGoal(bench.calculation, { cell: place(cell), target, changing: place(changing) });
  expect(bench.range('A1', 'D4')).toEqual(before);
  return found;
}

test('a straight line: exactly', async () => {
  expect(await seek({ A1: 3, B1: '=A1*7+4' }, 'B1', 39, 'A1')).toEqual({ value: 5, result: 39, reached: true });
  expect(await seek({ B1: '=A1/3' }, 'B1', 0.1, 'A1')).toEqual({ value: 0.3, result: 0.3 / 3, reached: true });
});
test('the interest of a loan, by way of other cells', async () => {
  const found = await seek({ A1: 0.05, A2: 100000, A3: 180, B1: '=A1/12', C1: '=PMT(B1,A3,A2)' }, 'C1', -900, 'A1');
  expect(found?.reached).toBe(true);
  expect(found?.value).toBeCloseTo(0.0702095, 6);
});
test('curves: the solution next to where it starts', async () => {
  expect(await seek({ A1: 1, B1: '=A1^2' }, 'B1', 49, 'A1')).toMatchObject({ value: 7, reached: true });
  expect(await seek({ A1: -1, B1: '=A1^2' }, 'B1', 49, 'A1')).toMatchObject({ value: -7, reached: true });
  expect((await seek({ B1: '=EXP(A1)' }, 'B1', 1e6, 'A1'))?.value).toBeCloseTo(Math.log(1e6), 9);
  expect((await seek({ A1: 1, B1: '=A1^3-2*A1' }, 'B1', 4, 'A1'))?.value).toBe(2);
});
test('where the start says nothing: flat, or a step', async () => {
  expect(await seek({ A1: 0, B1: '=A1^2' }, 'B1', 9, 'A1')).toMatchObject({ reached: true });
  expect(await seek({ A1: 1, B1: '=IF(A1>1000,A1*2,5)' }, 'B1', 5000, 'A1')).toMatchObject({ value: 2500, reached: true });
});
test('what cannot be reached: as near as it gets', async () => {
  const found = await seek({ A1: 3, B1: '=A1^2+1' }, 'B1', 0, 'A1');
  expect(found?.reached).toBe(false);
  expect(found?.result).toBeCloseTo(1, 1);
  expect(await seek({ A1: 1, B1: '=INT(A1)' }, 'B1', 2.5, 'A1')).toMatchObject({ reached: false });
});
test('cells that cannot be asked', async () => {
  expect(await seek({ A1: 1, B1: 2 }, 'B1', 5, 'A1')).toBeUndefined();
  expect(await seek({ A1: '=1', B1: '=A1' }, 'B1', 5, 'A1')).toBeUndefined();
  expect(await seek({ A1: 1, B1: '=A1&"x"' }, 'B1', 5, 'A1')).toBeUndefined();
  expect(await seek({ A1: 1, C1: 2, B1: '=C1' }, 'B1', 5, 'A1')).toMatchObject({ reached: false });
});
