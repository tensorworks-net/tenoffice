import { expect, test } from 'vitest';
import type { Workbook } from '../model.ts';
import { geometryOf } from './geometry.ts';
import { environment, sheetOf, type SheetInput, workbookOf } from './testing.ts';
import { SheetTiles } from './tiles.ts';

const AREA = { top: 0, left: 0, bottom: 40, right: 9 };
const tilesOf = (tiles: SheetTiles, workbook: Workbook) => tiles.tiles(workbook, 0, AREA, geometryOf(workbook, workbook.sheets[0]!, environment.fonts), environment);
const edited = (workbook: Workbook, input: SheetInput): Workbook => ({ ...workbook, sheets: [sheetOf(input)] });

test('an edit changes the scenes of the tiles where it is seen, and no others', () => {
  const tiles = new SheetTiles(), cells = { A1: 'a', J40: 'b' }, workbook = workbookOf({ cells }), before = tilesOf(tiles, workbook);
  expect(before.map(({ key }) => key)).toEqual(['sheet1!0,0', 'sheet1!0,8', 'sheet1!32,0', 'sheet1!32,8']);
  expect(tilesOf(tiles, workbook).map((tile, i) => tile === before[i])).toEqual([true, true, true, true]);
  const after = tilesOf(tiles, edited(workbook, { cells: { ...cells, A1: 'other' } }));
  expect(after.map(({ scene }, i) => scene === before[i]!.scene)).toEqual([false, true, true, true]);
});

test('a tile that only moves keeps its scene', () => {
  const tiles = new SheetTiles(), cells = { A1: 'a', A40: 'b' }, workbook = workbookOf({ cells }), before = tilesOf(tiles, workbook);
  const after = tilesOf(tiles, edited(workbook, { cells, rows: { 1: { height: 30 } } }));
  expect(after[2]!.rect.y).toBeGreaterThan(before[2]!.rect.y);
  expect(after[2]!.scene).toBe(before[2]!.scene);
});

test('text reaching into the next tile is painted by both', () => {
  const [first, second] = tilesOf(new SheetTiles(), workbookOf({ cells: { H1: 'x'.repeat(30) } }));
  expect(first!.scene.length && second!.scene.length).toBeGreaterThan(0);
});
