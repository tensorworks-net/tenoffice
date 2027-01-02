// Formulas and number formats with what Excel 2021 gives for them, so that no Excel is needed here. They are those where we gave
// the same when they were recorded (formulas-random.corpus.ts --record): they show that it stays so, not how much is like Excel.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Calculation } from '../src/sheets/formula/calculation.ts';
import type { Scalar } from '../src/sheets/model.ts';
import { ARRAYS, HEIGHT, same, WIDTH, workbookOf } from './asked.ts';

type Kept = Scalar | null | readonly (readonly (Scalar | null)[])[];
const kept: Readonly<Record<string, Kept>> = JSON.parse(readFileSync(new URL('office/formulas.json', import.meta.url), 'utf8'));

// "1/2" is a day of the year it is read in: the clock stands in the one they were recorded in
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: ((kept['VALUE("1/2")'] as number) - 25_569) * 86_400_000 + 43_200_000 }); });
afterAll(() => { vi.useRealTimers(); });

test('formulas give what Excel gives', async () => {
  const formulas = Object.keys(kept), calculation = new Calculation(workbookOf(formulas), { all: true });
  await calculation.finish();
  const wrong = formulas.flatMap((formula, i) => {
    const excel = kept[formula]!, rows = Array.isArray(excel) ? (excel as readonly (readonly (Scalar | null)[])[]) : [[excel as Scalar | null]];
    return rows.flatMap((row, r) => row.flatMap((they, c) => {
      const we = calculation.value(0, i * HEIGHT + r, 1 + c);
      return same(we, they ?? undefined, true) ? [] : [{ formula, at: [r, c], we, they }];
    }));
  });
  expect(wrong).toEqual([]);
  expect(formulas.length).toBeGreaterThan(5000);
  expect(formulas.filter((formula) => ARRAYS.test(formula)).length * WIDTH).toBeGreaterThan(100);
});
