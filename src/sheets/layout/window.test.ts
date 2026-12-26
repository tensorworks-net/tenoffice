import { expect, test } from 'vitest';
import type { Rect } from '../../core/paint/scene.ts';
import { windowOf } from './panes.ts';
import { COLUMN, environment, leaves, type SheetInput, workbookOf } from './testing.ts';
import { SheetTiles } from './tiles.ts';
import { paintAhead, paintWindow, type WindowPaintOptions } from './window.ts';

const show = (sheet: SheetInput, scroll = { row: 0, column: 0 }, options: WindowPaintOptions = {}, zoom = 1) => {
  const workbook = workbookOf(sheet), window = windowOf(workbook, 0, scroll, { width: 400, height: 200, zoom }, environment);
  const page = paintWindow(workbook, 0, window, environment, options), all = leaves(page.scene);
  const text = (wanted: string): [number, number] | undefined => {
    const item = all.find((leaf) => leaf.type === 'text' && leaf.text === wanted);
    return item?.type === 'text' ? [item.matrix[0] * item.x + item.matrix[4], item.matrix[3] * item.y + item.matrix[5]] : undefined;
  };
  return { window, page, all, text };
};
const isIn = ({ x, y, width, height }: Rect, [px, py]: readonly [number, number]): boolean => px >= x && px <= x + width && py >= y && py <= y + height;

test('cells are beside their headings, and the scene is as large as the window', () => {
  const { page, window: { cells }, text } = show({ cells: { B2: 'here' } });
  expect([page.width, page.height]).toEqual([400, 200]);
  const [x, y] = text('here')!, [letterX, letterY] = text('B')!, [numberX, numberY] = text('2')!;
  expect(x).toBeGreaterThan(cells.x + COLUMN);
  expect(Math.abs(numberY - y)).toBeLessThan(3);
  expect([letterX > cells.x + COLUMN, letterX < cells.x + 2 * COLUMN, letterY < cells.y, numberX < cells.x]).toEqual([true, true, true, true]);
});

test('scrolled and larger, a cell stays with its headings', () => {
  const { window: { cells }, text } = show({ cells: { D40: 'here' } }, { row: 38, column: 2 }, {}, 1.5), [x, y] = text('here')!;
  expect(isIn(cells, [x, y])).toBe(true);
  expect([Math.abs(text('40')![1] - y) < 5, text('D')![0] > cells.x + 1.5 * COLUMN]).toEqual([true, true]);
});

test('from right to left the numbers are on the right', () => {
  const { window: { cells }, text } = show({ cells: { A1: 'here' }, view: { rtl: true } });
  expect(text('1')![0]).toBeGreaterThan(cells.x + cells.width);
  expect(text('A')![0]).toBeGreaterThan(text('B')![0]);
});

test('a selection has a frame that is open where it goes on, and a handle where it ends', () => {
  const strokes = (bottom: number): number[] => show({}, undefined, { selection: [{ top: 1, left: 1, bottom, right: 2 }], active: { row: 1, column: 1 } }).all
    .flatMap((leaf) => (leaf.type === 'path' && leaf.stroke?.width === 1.5 && !leaf.fill ? [leaf.path.length] : []));
  expect(strokes(3)[0]).toBe(8);
  expect(strokes(90)[0]).toBe(6);
});

test('frozen panes do not scroll', () => {
  const { text } = show({ cells: { A1: 'title', A90: 'low' }, view: { frozenRows: 1 } }, { row: 89, column: 0 });
  expect(text('title')![1]).toBeLessThan(text('low')![1]);
  expect([text('1') !== undefined, text('90') !== undefined, text('50')]).toEqual([true, true, undefined]);
});

test('what comes into sight next is painted for as long as there is time, and then nothing is left to do', () => {
  const tiles = new SheetTiles(), { window } = show({ cells: { A90: 'below' } }, undefined, { tiles }), workbook = workbookOf({ cells: { A90: 'below' } });
  let left = 1;
  const ahead = (hasTime: () => boolean): boolean => paintAhead(workbook, 0, window, environment, { tiles }, hasTime);
  expect(ahead(() => left-- > 0)).toBe(true);
  expect(ahead(() => true)).toBe(false);
});
