import { expect, test } from 'vitest';
import { LIMITS, setLimits } from '../limits.ts';
import { crc32 } from '../package/checksum.ts';
import { zlib } from '../package/deflate.ts';
import { decodePng, encodePng, readPng } from './png.ts';
import type { Raster } from './raster.ts';
import { big, u32, u8, type Part } from './testing.ts';

const raster = (width: number, height: number, pixel: (x: number, y: number) => readonly number[]): Raster =>
  ({ width, height, data: Uint8Array.from({ length: height }, (_, y) => y).length ? Uint8Array.from(Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => pixel(x, y))).flat(2)) : new Uint8Array() });
const chunk = (type: string, ...parts: Part[]): Uint8Array => {
  const body = big(type, ...parts);
  return big(u32(body.length - 4), body, u32(crc32(body)));
};
const png = (width: number, height: number, depth: number, type: number, rows: number[], { interlaced = 0, before = [] as Uint8Array[] } = {}): Uint8Array =>
  big(u8(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', u32(width, height), u8(depth, type, 0, 0, interlaced)), ...before, chunk('IDAT', zlib(Uint8Array.from(rows))), chunk('IEND'));

test('pixels survive being written and read again', () => {
  const colorful = raster(5, 3, (x, y) => [x * 50, y * 80, 7, 255]), clear = raster(3, 2, (x, y) => [1, 2, 3, x * 100 + y]);
  expect(decodePng(encodePng(colorful))).toEqual(colorful);
  expect(decodePng(encodePng(clear))).toEqual(clear);
});

test('it is written with no more than the picture needs', () => {
  expect(readPng(encodePng(raster(9, 2, (x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]))))).toMatchObject({ depth: 1, type: 0 });
  expect(readPng(encodePng(raster(2, 2, (x) => [x, x, x, 255])))).toMatchObject({ depth: 8, type: 0 });
  expect(readPng(encodePng(raster(2, 2, (x) => [x, 0, 0, 255])))).toMatchObject({ depth: 8, type: 2 });
  expect(readPng(encodePng(raster(2, 2, (x) => [x, 0, 0, 9])))).toMatchObject({ depth: 8, type: 6 });
});

test('palettes, transparency and 16 bits are understood', () => {
  const palette = [chunk('PLTE', u8(255, 0, 0, 0, 0, 255)), chunk('tRNS', u8(128))];
  expect([...decodePng(png(2, 1, 1, 3, [0, 0b01000000], { before: palette })).data]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
  expect([...decodePng(png(1, 1, 16, 2, [0, 200, 1, 100, 2, 50, 3])).data]).toEqual([200, 100, 50, 255]);
  const key = [chunk('tRNS', u8(0, 7))];
  expect([...decodePng(png(2, 1, 8, 0, [0, 7, 8], { before: key })).data]).toEqual([7, 7, 7, 0, 8, 8, 8, 255]);
});

test('interlaced pictures come out in order', () => {
  // The passes of a picture of 3 by 3 pixels: one, none, none, one, two (below), two, three.
  const rows = [0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6];
  expect([...decodePng(png(3, 3, 8, 0, rows, { interlaced: 1 })).data].filter((_, i) => i % 4 === 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('sizes that cannot be are refused', () => {
  expect(() => decodePng(png(1 << 20, 1 << 20, 8, 0, [0]))).toThrow(RangeError);
});

test('of a picture that is cut off, the rows that are there are shown', () => {
  const whole = encodePng(raster(16, 400, (x, y) => [(x * y * 37) % 256, (x * 91) ^ y, y % 251, 255])), { data } = decodePng(whole.subarray(0, whole.length >> 1)), { data: all } = decodePng(whole);
  const lines = Array.from({ length: 400 }, (_, y) => data.subarray(y * 64, y * 64 + 64)), there = lines.findIndex((line) => line.every((byte) => byte === 0));
  expect(there).toBeGreaterThan(20);
  expect(there).toBeLessThan(300);
  expect(data.subarray(0, there * 64)).toEqual(all.subarray(0, there * 64));
  expect(data.subarray(there * 64).every((byte) => byte === 0)).toBe(true);
});

test('more data than there are pixels is not unpacked', () => {
  const rows = new Uint8Array(2 ** 24), small = big(u8(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', u32(1, 1), u8(8, 0, 0, 0, 0)), chunk('IDAT', zlib(rows)));
  setLimits({ unpacked: 1000 });
  try { expect(decodePng(small).data).toEqual(Uint8Array.of(0, 0, 0, 255)); } finally { setLimits(LIMITS); }
});
