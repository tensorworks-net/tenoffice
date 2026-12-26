import { expect, test } from 'vitest';
import { readZip } from '../core/package/zip.ts';
import { createSheet, createWorkbook } from './create.ts';
import { type Grid, gridOf } from './grid.ts';
import { read, write } from './index.ts';
import type { Cell } from './model.ts';
import { wholeArrays } from './whole-arrays.ts';

const LAST = { bottom: 65_535, right: 255 };
const places = (cells: readonly (readonly [number, number, Cell])[], dropped = (): void => undefined): string[] =>
  [...wholeArrays(gridOf({ cells }), { ...LAST, onDropped: dropped }).cells()].map(([row, column, cell]) => `${row},${column}${cell.formula === undefined ? '' : '='}`);

test('every cell of an array is there, also those that nobody has calculated', () => {
  expect(places([[0, 1, { formula: 'MUNIT(2)', array: 'B1:C2' }], [1, 1, { value: 0 }]])).toEqual(['0,1=', '0,2', '1,1', '1,2']);
  expect(places([[0, 0, { formula: '1' }], [2, 0, { formula: 'SUM(1)', array: 'A3' }]])).toEqual(['0,0=', '2,0=']);
  expect(places([[65_534, 0, { formula: 'ROW(1:9)', array: 'A65535:A65543' }]])).toEqual(['65534,0=', '65535,0']);
});

test('cells without a value get one if it is asked for', () => {
  const grid = gridOf({ cells: [[0, 0, { formula: 'MUNIT(2)', array: 'A1:B2' }], [0, 1, { format: { number: '0' } }], [1, 1, { value: 5 }]] });
  const whole = wholeArrays(grid, { ...LAST, value: 0 });
  expect([whole.cell(0, 0)?.value, whole.cell(0, 1), whole.cell(1, 0), whole.cell(1, 1)]).toEqual([undefined, { format: { number: '0' }, value: 0 }, { value: 0 }, { value: 5 }]);
});

// Excel drops an array, or ends, if a cell of it has no value, or an error that is a formula or has an empty text beside it.
test('in .ods all cells of an array have values, and errors are no formulas', async () => {
  const grid = gridOf({ cells: [[0, 0, { formula: 'TRANSPOSE(A5:A7)', array: 'A1:C1' }], [0, 1, { value: { error: '#N/A' } }], [2, 0, { value: { error: '#N/A' } }]] });
  const file = await write({ ...createWorkbook(), sheets: [createSheet('S', 's', grid)] }, 'ods'), content = new TextDecoder().decode(readZip(file).get('content.xml')!.read());
  expect([...content.matchAll(/<table:table-cell[^>]*value-type[^>]*>/g)].map(([tag]) => tag)).toEqual([
    '<table:table-cell office:value-type="string" calcext:value-type="error">', '<table:table-cell office:value-type="float" office:value="0">',
    '<table:table-cell table:formula="of:=#N/A" office:value-type="string" office:string-value="" calcext:value-type="error">',
  ]);
  const again = (await read(file)).sheets[0]!.grid;
  expect([0, 1, 2].map((column) => again.cell(0, column)?.value)).toEqual([undefined, { error: '#N/A' }, 0]);
  expect(again.cell(2, 0)?.value).toEqual({ error: '#N/A' });
});

test('an array too large to have all its cells is a value', () => {
  let dropped = 0;
  expect(places([[0, 0, { formula: '1', array: 'A1:IV65536', value: 1 }]], () => void dropped++)).toEqual(['0,0']);
  expect(dropped).toBe(1);
});

test.each(['xls', 'xlsb'] as const)('and so it is written in .%s', async (kind) => {
  const cells: [number, number, Cell][] = [[3, 1, { formula: 'MUNIT(3)', array: 'B4:D6' }], [5, 3, { value: 1 }]];
  const written = (grid: Grid): Promise<Uint8Array> => write({ ...createWorkbook(), sheets: [createSheet('S', 's', grid)] }, kind);
  const all = [3, 4, 5].flatMap((row) => [1, 2, 3].map((column): [number, number, Cell] => cells.find(([r, c]) => r === row && c === column) ?? [row, column, { format: {} }]));
  expect(await written(gridOf({ cells }))).toEqual(await written(gridOf({ cells: all })));
  const again = await read(await written(gridOf({ cells })));
  expect(again.sheets[0]!.grid.cell(3, 1)).toMatchObject({ formula: 'MUNIT(3)', array: 'B4:D6' });
});
