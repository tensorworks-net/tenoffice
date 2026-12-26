// Functions come when they are asked for. Test files share their modules, so this one takes fresh ones that have none yet.
import { expect, test, vi } from 'vitest';

test('nothing is calculated without the functions it needs', async () => {
  vi.resetModules();
  const { Calculation } = await import('./calculation.ts'), { workbookOf } = await import('./testing.ts');
  const workbook = workbookOf({ Sheet1: { A1: { formula: 'DELTA(1,1)', value: 5 }, B1: { formula: 'A1+1', value: 6 } } }, { calculation: { fullOnLoad: true } });
  const calculation = new Calculation(workbook), values = () => [calculation.value(0, 0, 0), calculation.value(0, 0, 1)];
  expect([calculation.calculate(), calculation.done, ...values()]).toEqual([true, false, 5, 6]);
  expect([await calculation.load(), calculation.calculate(), calculation.done, ...values()]).toEqual([true, true, true, 1, 2]);
});
