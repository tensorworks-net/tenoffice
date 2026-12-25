import { expect, test } from 'vitest';
import { valuesIn } from './area-values.ts';
import { cellsOf } from './environment.ts';
import { geometryOf } from './geometry.ts';
import { environment, sheetOf, type SheetInput, workbookOf } from './testing.ts';

const AREA = { sheet: 0, top: 0, left: 0, bottom: 2, right: 0 };
const input: SheetInput = { cells: { A1: 1, A2: 2, A3: 3 } };

test('hidden rows are left out, also when only they have changed', () => {
  const before = workbookOf(input), cells = cellsOf(before, environment), sheet = before.sheets[0]!;
  // As a calculation does it, which knows nothing of rows: what is remembered lasts while the values do.
  const known = new Map<string, unknown>();
  const remember = <T>(_: object, what: string, make: () => T): T => {
    if (!known.has(what)) known.set(what, make());
    return known.get(what) as T;
  };
  const lasting = { ...cells, remember };
  expect(valuesIn(lasting, sheet, AREA, geometryOf(before, sheet, environment.fonts)).values.flat()).toEqual([1, 2, 3]);
  const filtered = sheetOf({ ...input, rows: { 2: { hidden: true } } });
  expect(valuesIn(lasting, filtered, AREA, geometryOf(before, filtered, environment.fonts))).toMatchObject({ rows: [0, 2], values: [[1], [3]] });
});

test('a whole column ends where the sheet does', () => {
  const workbook = workbookOf(input);
  expect(valuesIn(cellsOf(workbook, environment), workbook.sheets[0], { ...AREA, bottom: 1_048_575 }).rows).toEqual([0, 1, 2]);
});
