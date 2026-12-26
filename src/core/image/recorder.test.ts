import { expect, test } from 'vitest';
import { rectPath, solid, type Item, type Matrix, type PathItem } from '../paint/scene.ts';
import { EVERYTHING, exclude, intersect, NOTHING, union, type Clip } from './clip.ts';
import type { Raster } from './raster.ts';
import { Recorder, type RawPicture } from './recorder.ts';
import { COPY, rasterOperation } from './rop.ts';
import { drawn, flat } from './testing.ts';

const square = (at: number, size: number, color: readonly [number, number, number, number] = [255, 0, 0, 1]): PathItem => ({ type: 'path', path: rectPath({ x: at, y: at, width: size, height: size }), fill: solid(color) });
const clipTo = (at: number, size: number): Clip => intersect(EVERYTHING, { path: square(at, size).path, rule: 'nonzero' });
const record = (draw: (recorder: Recorder) => void): RawPicture => {
  const recorder = new Recorder();
  draw(recorder);
  return recorder.finish(10, 10);
};
const pixels = ({ media }: RawPicture): number[][] => Object.values(media).map(({ data }) => [...data]);
const raster = (...data: number[]): Raster => ({ width: data.length / 4, height: 1, data: Uint8Array.from(data) });
const PLACE: Matrix = [10, 0, 0, 10, 0, 0];

test('what has the same clip shares a group', () => {
  const clip = clipTo(0, 5), inner = intersect(clip, { path: [...square(1, 2).path, ...square(3, 1).path], rule: 'evenodd' });
  const { scene } = record((recorder) => [clip, inner, inner, clip, EVERYTHING].forEach((clip, i) => recorder.add(square(i, 1), clip)));
  const shape = (items: readonly Item[]): unknown[] => items.map((item) => (item.type === 'group' ? shape(item.items) : drawn(item).slice(0, 4)));
  expect(shape(scene)).toEqual([['M0 0', ['M1 1', 'M2 2'], 'M3 3'], 'M4 4']);
});

test('rectangles are combined to one, and nothing is drawn in nothing', () => {
  expect(intersect(clipTo(0, 5), { path: square(2, 5).path, rule: 'nonzero' })).toMatchObject([{ path: rectPath({ x: 2, y: 2, width: 3, height: 3 }) }]);
  expect(intersect(clipTo(0, 1), { path: square(2, 1).path, rule: 'nonzero' })).toEqual(NOTHING);
  expect(union(EVERYTHING, { path: square(0, 1).path, rule: 'nonzero' })).toEqual(EVERYTHING);
  expect(exclude(clipTo(0, 5), { path: square(0, 1).path, rule: 'nonzero' })).toHaveLength(2);
  expect(record((recorder) => recorder.add(square(0, 1), NOTHING)).scene).toEqual([]);
});

test('rectangles taken out one after the other are holes in one path, as long as they do not overlap', () => { // letters in the thumbnail of tdf125885_WordArt3.docx
  const without = (...squares: readonly [at: number, size: number][]): Clip => squares.reduce((clip, [at, size]) => exclude(clip, { path: square(at, size).path, rule: 'nonzero' }), EVERYTHING);
  expect([without([0, 1], [1, 1], [2, 1]).length, without([0, 2], [1, 2]).length]).toEqual([1, 2]);
  expect(without([0, 1], [1, 1])[0]).toMatchObject({ rule: 'evenodd', path: { length: 15 } });
});

test('the bands of a gradient go on under the next one', () => {
  const band = (top: number, red: number): PathItem => ({ type: 'path', path: rectPath({ x: 0, y: top, width: 9, height: 1 }), fill: solid([red, 0, 0, 1]) });
  const { scene } = record((recorder) => [band(0, 0), band(1, 9), band(2, 18), band(3, 255), band(5, 255)].forEach((item) => recorder.add(item, EVERYTHING)));
  expect(scene.map(drawn)).toEqual([
    'M0 0 L9 0 L9 1 L0 1 Z M0 1 L9 1 L9 2 L0 2 Z', 'M0 1 L9 1 L9 2 L0 2 Z M0 2 L9 2 L9 3 L0 3 Z', 'M0 2 L9 2 L9 3 L0 3 Z', 'M0 3 L9 3 L9 4 L0 4 Z', 'M0 5 L9 5 L9 6 L0 6 Z',
  ]);
});

test('a mask and then a picture leave a picture with a hole', () => {
  const SOURCE_AND = 0x88, SOURCE_PAINT = 0xee, mask = raster(255, 255, 255, 255, 0, 0, 0, 255), colors = raster(0, 0, 0, 255, 10, 20, 30, 255);
  const picture = record((recorder) => {
    recorder.blit(rasterOperation(SOURCE_AND, 0, mask), PLACE, EVERYTHING);
    recorder.blit(rasterOperation(SOURCE_PAINT, 0, colors), PLACE, EVERYTHING);
  });
  expect(picture.scene).toHaveLength(1);
  expect(pixels(picture)).toEqual([[0, 0, 0, 0, 10, 20, 30, 255]]);
});

test('a color is half transparent by three operations, of which PowerPoint moves the one in the middle by a pixel', () => { // the thumbnail of 000307.ppt
  const YELLOW = 0x00ffff, GRAY = 0x808080, PATTERN_INVERT = 0x5a, PATTERN_AND = 0xa0, moved: Matrix = [10, 0, 0, 10, 0.02, 0];
  const { scene } = record((recorder) => {
    recorder.blit(rasterOperation(PATTERN_INVERT, YELLOW), PLACE, EVERYTHING);
    recorder.blit(rasterOperation(PATTERN_AND, GRAY), moved, EVERYTHING);
    recorder.blit(rasterOperation(PATTERN_INVERT, YELLOW), PLACE, EVERYTHING);
  });
  expect(scene).toHaveLength(1);
  const { color: [red, green, blue, alpha] } = (scene[0] as PathItem).fill as Extract<PathItem['fill'], { type: 'solid' }>;
  expect([red, green, blue]).toEqual([255, 255, 0]);
  expect(alpha).toBeCloseTo(0.5, 2);
});

test('so is a color of which the middle operation is given in parts of a pixel, but a picture is not one with its shadow', () => { // bars of a chart
  const PURPLE = 0xff9999, PATTERN_INVERT = 0x5a, PATTERN_AND = 0xa0, SOURCE_AND = 0x88, bar: Matrix = [33, 0, 0, 13, 74, 240], exact: Matrix = [32.9, 0, 0, 12.4, 74.1, 240.8];
  const { scene } = record((recorder) => {
    recorder.blit(rasterOperation(PATTERN_INVERT, PURPLE), bar, EVERYTHING);
    recorder.blit(rasterOperation(PATTERN_AND, 0), exact, EVERYTHING);
    recorder.blit(rasterOperation(PATTERN_INVERT, PURPLE), bar, EVERYTHING);
  });
  expect(scene).toHaveLength(1);
  expect((scene[0] as PathItem).fill).toEqual(solid([153, 153, 255, 1]));

  const mask = raster(0, 0, 0, 255, 9, 9, 9, 255);
  expect(record((recorder) => {
    recorder.blit(rasterOperation(SOURCE_AND, 0, mask), bar, EVERYTHING);
    recorder.blit(rasterOperation(SOURCE_AND, 0, mask), exact, EVERYTHING);
  }).scene).toHaveLength(2);
});

test('operations somewhere else do not combine, and those that do nothing are left out', () => {
  const PAINT_BLACK = rasterOperation(0xee, 0, raster(0, 0, 0, 255)), DARKEN = rasterOperation(0x88, 0, raster(9, 9, 9, 255, 99, 99, 99, 255));
  const { scene } = record((recorder) => {
    recorder.blit(DARKEN, PLACE, EVERYTHING);
    recorder.blit(DARKEN, [5, 0, 0, 5, 0, 0], EVERYTHING);
    recorder.blit(PAINT_BLACK, [2, 0, 0, 2, 0, 0], EVERYTHING);
  });
  expect(scene).toMatchObject([{ type: 'image', bounds: { width: 10 } }, { type: 'image', bounds: { width: 5 } }]);
});

test('drawing in the shape of what was filled with black between two inverted drawings', () => {
  const drawing = square(0, 9), light = square(0, 9, [9, 9, 9, 1]);
  const { scene } = record((recorder) => {
    recorder.invert(drawing, light, EVERYTHING);
    recorder.add(square(2, 3, [0, 0, 0, 1]), EVERYTHING);
    recorder.invert(drawing, light, EVERYTHING);
  });
  expect(scene).toMatchObject([{ type: 'group', clip: square(2, 3).path, items: [drawing] }]);
  const alone = record((recorder) => recorder.invert(drawing, light, EVERYTHING));
  expect(alone.scene).toEqual([light]);
});

test('lines with one look become one path', () => {
  const look = { stroke: { paint: solid([0, 0, 0, 1]), width: 1 } };
  const { scene } = record((recorder) => {
    recorder.extend([['M', 0, 0], ['L', 5, 0]], look, EVERYTHING);
    recorder.extend([['M', 5, 0], ['L', 5, 5]], look, EVERYTHING);
    recorder.extend([['M', 7, 7], ['L', 8, 8]], look, EVERYTHING);
  });
  expect(flat(scene).map(drawn)).toEqual(['M0 0 L5 0 L5 5 M7 7 L8 8']);
});

test('the same picture is kept once, and there is an end to how many pixels there may be', () => {
  const picture = record((recorder) => [1, 2].forEach(() => recorder.copy(raster(1, 2, 3, 255, 4, 5, 6, 255), PLACE, EVERYTHING)));
  expect([picture.scene.length, Object.keys(picture.media).length]).toEqual([2, 1]);
  expect(() => record((recorder) => { for (let i = 0; i < 100; i++) recorder.spend(1 << 24); })).toThrow(RangeError);
});

test('raster operations by their truth table', () => {
  const RED = 0x0000ff, white = raster(255, 255, 255, 255);
  expect(rasterOperation(COPY, 0, white)).toMatchObject({ keep: Uint32Array.of(0), flip: Uint32Array.of(0xffffff) });
  expect(rasterOperation(0x5a, RED)).toMatchObject({ keep: Uint32Array.of(0xffffff), flip: Uint32Array.of(RED) }); // PATINVERT
  expect(rasterOperation(0x55, 0)).toMatchObject({ keep: Uint32Array.of(0xffffff), flip: Uint32Array.of(0xffffff) }); // DSTINVERT
});
