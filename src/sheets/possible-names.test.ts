import { expect, test } from 'vitest';
import { createSheet, createWorkbook, sheetName } from './create.ts';
import { type Grid, gridOf } from './grid.ts';
import { read, write } from './index.ts';

const LONG = 'A sheet with a name of more than 31 characters', SHORT = 'A sheet with a name of more tha';
const refersTo = (name: string): Grid => gridOf({ cells: [[0, 0, { formula: `'${name}'!A1*2`, value: 10 }]] });
const bookOf = (...sheets: readonly (readonly [name: string, grid?: Grid])[]) => ({ ...createWorkbook(), sheets: sheets.map(([name, grid], i) => createSheet(name, `s${i}`, grid)) });

test.each(['xlsx', 'xlsb', 'xls'] as const)('a name that is too long for Excel is shorter in .%s, and formulas and names go along', async (kind) => {
  const told: string[] = [], book = { ...bookOf([LONG], ['b', refersTo(LONG)], [`${LONG}!`, refersTo(`${LONG}!`)]), names: [{ name: 'There', formula: `'${LONG}'!$A$1` }] };
  const { sheets, names } = await read(await write(book, kind, { onWarning: ({ message }) => told.push(message) }));
  expect(sheets.map(({ name }) => name)).toEqual([SHORT, 'b', 'A sheet with a name of more (2)']);
  expect(sheets.map(({ grid }) => grid.cell(0, 0)?.formula)).toEqual([undefined, `'${SHORT}'!A1*2`, "'A sheet with a name of more (2)'!A1*2"]);
  expect([names[0]!.formula, told.length]).toEqual([`'${SHORT}'!$A$1`, 2]);
});

test('LibreOffice has longer names', async () => {
  const { sheets } = await read(await write(bookOf([LONG], ['b', refersTo(LONG)]), 'ods'));
  expect([sheets[0]!.name, sheets[1]!.grid.cell(0, 0)?.formula]).toEqual([LONG, `'${LONG}'!A1*2`]);
});

test.each(['xlsx', 'xlsb', 'xls', 'ods'] as const)('names that no program takes are others in .%s', async (kind) => {
  const { sheets } = await read(await write(bookOf(['Same'], ['same', refersTo('Same')], ['a[b]'], ['a/b'], [''], ["'q'"], [' kept ']), kind));
  expect(sheets.map(({ name }) => name)).toEqual(['Same', 'same (2)', 'a(b)', 'a b', 'Sheet', 'q', ' kept ']);
  expect(sheets[1]!.grid.cell(0, 0)?.formula?.replaceAll("'", '')).toBe('Same!A1*2');
});

test('a name does not end with half a character', () => {
  expect(sheetName('😀'.repeat(16))).toBe('😀'.repeat(15));
  expect(sheetName(`${'x'.repeat(30)}'y`)).toBe('x'.repeat(30));
});
