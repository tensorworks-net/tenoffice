import { expect, test } from 'vitest';
import type { Cell } from '../../model.ts';
import { cellName } from '../../refs.ts';
import { Bench, type Entries } from '../testing.ts';
import { stepsOf } from './steps.ts';

// Each step as the formula with the next part in «», and the result.
async function steps(formula: string | Cell, cells: Entries = {}, more: Parameters<typeof Bench.of>[1] = {}): Promise<string[]> {
  const bench = await Bench.of({ Sheet1: { ...cells, H2: typeof formula === 'string' ? `=${formula}` : formula } }, more), list = [...stepsOf(bench.calculation, { sheet: 0, row: 1, column: 7 })];
  return [...list.map(({ text, from, to, cell }) => `${text.slice(0, from)}«${text.slice(from, to)}»${text.slice(to)}${cell ? ` → ${cellName(cell.row, cell.column)}` : ''}`), list.at(-1)?.result ?? ''];
}
const CELLS = { A1: 1, A2: 2, A3: 3, B1: '=A1*10', B2: 'x' };

test('from the left, and from inside to outside', async () => {
  expect(await steps('SUM(A1:A3)*(B1 + 2)', CELLS)).toEqual(['«SUM(A1:A3)»*(B1 + 2)', '6*(«B1» + 2) → B1', '6*(«10 + 2»)', '«6*12»', '72']);
  expect(await steps('A1+A2-A3&B2', CELLS)).toEqual(['«A1»+A2-A3&B2', '1+«A2»-A3&B2', '«1+2»-A3&B2', '3-«A3»&B2', '«3-3»&B2', '0&«B2»', '«0&"x"»', '"0x"']);
  expect(await steps('-A2^2%', CELLS)).toEqual(['-«A2»^2%', '«-2»^2%', '-2^«2%»', '«-2^0.02»', '#NUM!']);
});
test('only the branch that is taken', async () => {
  expect(await steps('IF(A1>5,A2,A3+1)', CELLS)).toEqual(['IF(«A1»>5,A2,A3+1)', 'IF(«1>5»,A2,A3+1)', 'IF(FALSE,A2,«A3»+1)', 'IF(FALSE,A2,«3+1»)', '«IF(FALSE,A2,4)»', '4']);
  expect(await steps('IFERROR(1/0,A2)', CELLS)).toEqual(['IFERROR(«1/0»,A2)', 'IFERROR(#DIV/0!,«A2»)', '«IFERROR(#DIV/0!,2)»', '2']);
  expect(await steps('IFS(A1=2,1/0,A2=2,A3,TRUE,9)', CELLS)).toEqual(['IFS(«A1»=2,1/0,A2=2,A3,TRUE,9)', 'IFS(«1=2»,1/0,A2=2,A3,TRUE,9)', 'IFS(FALSE,1/0,«A2»=2,A3,TRUE,9)', 'IFS(FALSE,1/0,«2=2»,A3,TRUE,9)', 'IFS(FALSE,1/0,TRUE,«A3»,TRUE,9)', '«IFS(FALSE,1/0,TRUE,3,TRUE,9)»', '3']);
  expect(await steps('SWITCH(A2,1,"a",2,"b","c")', CELLS)).toEqual(['SWITCH(«A2»,1,"a",2,"b","c")', '«SWITCH(2,1,"a",2,"b","c")»', '"b"']);
  expect(await steps('CHOOSE(2,A1,A3)', CELLS)).toEqual(['CHOOSE(2,A1,«A3»)', '«CHOOSE(2,A1,3)»', '3']);
});
test('ranges: where they cross the row, or all of their values', async () => {
  expect(await steps('A1:A3*2', CELLS)).toEqual(['«A1:A3»*2', '«2*2»', '4']);
  expect(await steps({ formula: 'SUM(A1:A3*2)', array: 'H2' }, CELLS)).toEqual(['SUM(«A1:A3»*2)', 'SUM(«{1;2;3}*2»)', '«SUM({2;4;6})»', '12']);
  expect(await steps('SUM(OFFSET(A1,0,0,A2,1))', CELLS)).toEqual(['SUM(OFFSET(A1,0,0,«A2»,1))', 'SUM(«OFFSET(A1,0,0,2,1)»)', '«SUM($A$1:$A$2)»', '3']);
});
test('names, and functions with names of their own', async () => {
  expect(await steps('Rate*A2', CELLS, { names: [{ name: 'Rate', formula: 'Sheet1!$A$3' }] })).toEqual(['«Rate»*A2', '3*«A2»', '«3*2»', '6']);
  expect(await steps('LET(x,A2,x*x)+1', CELLS)).toEqual(['«LET(x,A2,x*x)»+1', '«4+1»', '5']);
});
test('a constant has no steps, a call that cannot be only one, and a long sum many', async () => {
  expect(await steps({ value: 5 })).toEqual(['']);
  expect(await steps('LEFT(B2,1,A1)', CELLS)).toHaveLength(2);
  expect(await steps(Array(200).fill('A1').join('+'), CELLS)).toHaveLength(400);
});
test('nearly nothing is nothing at the end only, as when it is calculated', async () => {
  expect((await steps('1.1-1-0.1')).at(-1)).toBe('0');
  expect(await steps('(1.1-1-0.1)*1E+17')).toEqual(['(«1.1-1»-0.1)*1E+17', '(«0.1-0.1»)*1E+17', '«8.32667268468867E-17*1E+17»', '8.32667268468867']);
});
