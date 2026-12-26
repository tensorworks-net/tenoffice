import { expect, test } from 'vitest';
import { itemBounds, NOWHERE, union } from '../../paint/bounds.ts';
import type { Item, Rect } from '../../paint/scene.ts';
import { borderArtNames, isBorderArt, paintBorderArt, takesColor, type ArtSide } from './index.ts';

const RED = [255, 0, 0, 1] as const, all = (side: ArtSide) => ({ top: side, right: side, bottom: side, left: side });
const page = { x: 10, y: 20, width: 200, height: 300 };
const around = (items: readonly Item[]): Rect => items.map(itemBounds).reduce(union, NOWHERE);

test('every motif is there, and keeps to the edge of the page', () => {
  expect(borderArtNames().length).toBe(171);
  for (const style of borderArtNames()) {
    const items = paintBorderArt(all({ style, size: 20, color: RED }), page), { x, y, width, height } = around(items);
    expect([style, items.length > 0, x > 7 && y > 17 && x + width < 213 && y + height < 323, x < 18 && y < 32 && x + width > 202 && y + height > 308]).toEqual([style, true, true, true]);
  }
});

test('there are as many pictures as fit, with a corner each, none of them turned', () => {
  const circles = (style: string, size: number) => paintBorderArt(all({ style, size, color: RED }), page).filter((item) => item.type === 'path').flatMap((item) => item.path.filter(([letter]) => letter === 'M')).length;
  // hypnotic: four rings in each of 8 across and 13 down twice, and 4 corners
  expect(circles('hypnotic', 20)).toBe(4 * (2 * 8 + 2 * 13 + 4));
  expect(circles('hypnotic', 21)).toBe(4 * (2 * 7 + 2 * 12 + 4));
});

test('what goes along the sides joins from tile to tile, and is stretched for that', () => {
  const [line] = paintBorderArt({ top: { style: 'basicWideInline', size: 30, color: RED } }, page);
  const { x, y, width, height } = around([line!]);
  expect([x, y, Math.round(width), height]).toEqual([10, 23, 200, 13.5]);
  const starts = line!.type === 'path' ? line!.path.filter(([letter]) => letter === 'M').map((command) => command[1]) : [];
  expect(starts.map((x) => Math.round(Number(x)))).toEqual([10, 39, 67, 96, 124, 153, 181]);
});

test('some take the color of the border, others have their own', () => {
  expect([takesColor('starsBlack'), takesColor('stars'), isBorderArt('single'), isBorderArt('constructor')]).toEqual([true, false, false, false]);
  const colors = (style: string) => paintBorderArt({ top: { style, size: 20, color: RED } }, page).map((item) => (item.type === 'path' && item.fill?.type === 'solid' ? item.fill.color : undefined));
  expect([colors('starsBlack'), colors('stars')]).toEqual([[RED], [[244, 196, 48, 1]]]);
});

test('nothing is drawn of unknown ones, and little of a page without room', () => {
  expect(paintBorderArt(all({ style: 'custom', size: 20, color: RED }), page)).toEqual([]);
  expect(paintBorderArt(all({ style: 'apples', size: 0, color: RED }), page)).toEqual([]);
  expect(paintBorderArt(all({ style: 'apples', size: 31, color: RED }), { x: 0, y: 0, width: 20, height: 20 }).length).toBe(4 * 3); // corners
});
