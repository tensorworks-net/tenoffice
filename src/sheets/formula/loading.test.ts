// Functions come when they are asked for. Test files share their modules, so this one takes fresh ones that have none yet.
import { expect, test, vi } from 'vitest';

test('a formula spills from the first edit, before any of its functions have loaded', async () => {
  vi.resetModules();
  const { Calculation } = await import('./calculation.ts'), { workbookOf } = await import('./testing.ts');
  const { isForSeveral } = await import('./several.ts'), { findFunction } = await import('./functions/index.ts');
  const { enterText } = await import('../edit/enter.ts'), { after, at } = await import('../edit/testing.ts');
  const book = workbookOf({ Sheet1: { A1: -3, A2: 2 } }), calculation = new Calculation(book);
  const several = (formula: string) => isForSeveral(formula, 0, calculation);
  expect(findFunction('ABS')).toBeUndefined();
  expect(['ABS(A1:A2)', 'IF(TRUE,A1:A2,0)', 'SUM(ROW(A1:A2))', 'LEN(A1:A2)', 'XLOOKUP(1,A1:A2,B1:C2)'].map(several))
    .toEqual([true, true, true, true, true]);
  expect(['SUM(A1:A2)', 'SUMPRODUCT(ROW(A1:A2))', 'INDEX(A1:A2,1)', 'SUMIFS(A1:A2,B1:B2,1,C1:C2,2)'].map(several))
    .toEqual([false, false, false, false]);
  expect(await calculation.load()).toBe(false);
  const edit = enterText(book, at('B1'), '=ABS(A1:A2)', { calculation });
  calculation.update(after(book, edit), edit.ops);
  await calculation.finish();
  expect([calculation.value(0, 0, 1), calculation.value(0, 1, 1)]).toEqual([3, 2]);
});

test('extra arguments in a typed formula do not prevent spill detection', async () => {
  const { Calculation } = await import('./calculation.ts'), { workbookOf } = await import('./testing.ts');
  const { isForSeveral } = await import('./several.ts'), { loadFunctions } = await import('./functions/index.ts');
  await loadFunctions(['ABS']);
  expect(isForSeveral('ABS(1,2)', 0, new Calculation(workbookOf({ Sheet1: {} })))).toBe(false);
});

test('a local name can still call a built-in function on the first calculation', async () => {
  vi.resetModules();
  const { Calculation } = await import('./calculation.ts'), { workbookOf } = await import('./testing.ts');
  const { findFunction } = await import('./functions/index.ts');
  const book = workbookOf({ Sheet1: {
    A1: '=LAMBDA(SQRT,SQRT(SQRT))(4)',
    A2: '=LET(sqrt,16,SQRT(sqrt))',
    A3: '=LAMBDA(SQRT,SQRT(4))(LAMBDA(x,x+1))',
  } });
  expect(findFunction('SQRT')).toBeUndefined();
  const calculation = new Calculation(book);
  await calculation.finish();
  expect([0, 1, 2].map((row) => calculation.value(0, row, 0))).toEqual([2, 4, 5]);
});

test('nothing is calculated without the functions it needs', async () => {
  vi.resetModules();
  const { Calculation } = await import('./calculation.ts'), { workbookOf } = await import('./testing.ts');
  const workbook = workbookOf({ Sheet1: { A1: { formula: 'DELTA(1,1)', value: 5 }, B1: { formula: 'A1+1', value: 6 } } }, { calculation: { fullOnLoad: true } });
  const calculation = new Calculation(workbook), values = () => [calculation.value(0, 0, 0), calculation.value(0, 0, 1)];
  expect([calculation.calculate(), calculation.done, ...values()]).toEqual([true, false, 5, 6]);
  expect([await calculation.load(), calculation.calculate(), calculation.done, ...values()]).toEqual([true, true, true, 1, 2]);
});
