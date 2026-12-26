import { expect, test } from 'vitest';
import type { Workbook } from '../model.ts';
import { geometryOf } from './geometry.ts';
import { environment, sheetOf, type SheetInput, workbookOf } from './testing.ts';
import { SheetTiles } from './tiles.ts';

const AREA = { top: 0, left: 0, bottom: 20, right: 9 };
const tilesOf = (tiles: SheetTiles, workbook: Workbook) => tiles.tiles(workbook, 0, AREA, geometryOf(workbook, workbook.sheets[0]!, environment.fonts), environment);
const edited = (workbook: Workbook, input: SheetInput): Workbook => ({ ...workbook, sheets: [sheetOf(input)] });

test('an edit changes the scenes of the tiles where it is seen, and no others', () => {
  const tiles = new SheetTiles(), cells = { A1: 'a', J20: 'b' }, workbook = workbookOf({ cells }), before = tilesOf(tiles, workbook);
  expect(before.map(({ key }) => key)).toEqual(['sheet1!0,0,15,7', 'sheet1!0,8,15,15', 'sheet1!16,0,31,7', 'sheet1!16,8,31,15']);
  expect(tilesOf(tiles, workbook).map((tile, i) => tile === before[i])).toEqual([true, true, true, true]);
  const after = tilesOf(tiles, edited(workbook, { cells: { ...cells, A1: 'other' } }));
  expect(after.map(({ scene }, i) => scene === before[i]!.scene)).toEqual([false, true, true, true]);
});

test('a tile that only moves keeps its scene', () => {
  const tiles = new SheetTiles(), cells = { A1: 'a', A20: 'b' }, workbook = workbookOf({ cells }), before = tilesOf(tiles, workbook);
  const after = tilesOf(tiles, edited(workbook, { cells, rows: { 1: { height: 30 } } }));
  expect(after[2]!.rect.y).toBeGreaterThan(before[2]!.rect.y);
  expect(after[2]!.scene).toBe(before[2]!.scene);
});

test('the larger the cells are seen, the fewer of them a tile has', () => {
  const workbook = workbookOf({ cells: { A1: 1 } }), geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  const first = (zoom: number) => new SheetTiles().tiles(workbook, 0, AREA, geometry, environment, { pixel: 0.75 / zoom })[0]!.cells;
  expect([0.5, 1, 1.1, 2, 4].map((zoom) => [first(zoom).bottom + 1, first(zoom).right + 1])).toEqual([[16, 8], [16, 8], [16, 8], [8, 4], [4, 2]]);
});

test('for a canvas to keep its picture a tile is the same item until something in it changes, or its place', () => {
  const tiles = new SheetTiles(), cells = { A1: 'a', A20: 'b' }, workbook = workbookOf({ cells }), [first, , third] = tilesOf(tiles, workbook);
  expect(first!.item).toMatchObject({ isLasting: true, items: first!.scene });
  const again = tilesOf(tiles, edited(workbook, { cells, rows: { 5: { height: 30 } } }));
  expect(again[0]!.item).not.toBe(first!.item);
  expect(again[2]!.item).not.toBe(third!.item);
  expect(tilesOf(tiles, edited(workbook, { cells: { ...cells, A20: 'other' }, rows: { 5: { height: 30 } } }))[0]!.item).toBe(again[0]!.item);
});

test('text reaching into the next tile is painted by both', () => {
  const [first, second] = tilesOf(new SheetTiles(), workbookOf({ cells: { H1: 'x'.repeat(30) } }));
  expect(first!.scene.length && second!.scene.length).toBeGreaterThan(0);
});

test('what one scrolls to next is painted ahead, a tile at a time', () => {
  const tiles = new SheetTiles(), workbook = workbookOf({ cells: { A40: { value: 'a '.repeat(50), format: { align: { wrap: true } } } } });
  const geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts), ahead = (options = {}) => tiles.ahead(workbook, 0, AREA, geometry, environment, options);
  tilesOf(tiles, workbook);
  let painted = 0;
  while (ahead()) painted++;
  expect(painted).toBe(2 + 2);                       // two below and two on the right: before the sheet there is nothing
  expect(geometry.rows.size(39)).toBeGreaterThan(20); // and what is there will not move any more
  expect(ahead({ pixel: 0.3 })).toBeDefined();          // at another zoom they look different
  tiles.refresh();
  expect(ahead()).toBeDefined();
});

test('first ahead is where one is scrolling to, and there the nearest', () => {
  const workbook = workbookOf({ cells: { A1: 1 } }), geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  const ahead = (tiles: SheetTiles, top: number, left: number) => {
    const next = tiles.ahead(workbook, 0, { top, left, bottom: top + 31, right: left + 15 }, geometry, environment)!;
    return [next.top - top, next.left - left];
  };
  const scrolled = (down: number, across: number) => {
    const tiles = new SheetTiles();
    ahead(tiles, 160, 80);
    return ahead(tiles, 160 + down, 80 + across);
  };
  expect([scrolled(16, 0), scrolled(-16, 0), scrolled(0, 8), scrolled(0, -8)]).toEqual([[32, 0], [-16, 0], [0, 16], [0, -8]]);
});

test('the headings are the same items too, until their looks change', () => {
  const { headings } = new SheetTiles(), workbook = workbookOf({ cells: { A1: 1 } }), geometry = geometryOf(workbook, workbook.sheets[0]!, environment.fonts);
  const rows = (last: number, active = -1) => headings.paint('rows', workbook, geometry, 5, last, environment, { size: 20, states: (row) => (row === active ? 'active' : 'plain') });
  const before = rows(30);
  expect(before).toHaveLength(2);
  expect(rows(40).map((item, i) => item === before[i])).toEqual([true, true, false]);
  expect(rows(40, 20).map((item, i) => item === before[i])).toEqual([true, false, false]);
});
