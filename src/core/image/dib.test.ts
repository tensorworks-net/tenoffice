import { expect, test } from 'vitest';
import { BLACK_AND_WHITE, readBmp, readDib, type DibOptions } from './dib.ts';
import type { Raster } from './raster.ts';
import { dib, little, u16, u32, u8, type Part } from './testing.ts';

const colors = ({ data }: Raster): number[][] => Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]);
const read = (data: Uint8Array, options?: DibOptions): number[][] => colors(readDib(data, undefined, options).decode() as Raster);
const header = (width: number, height: number, depth: number, compression: number, ...rest: Part[]): Uint8Array =>
  little(u32(40, width, height), u16(1, depth), u32(compression, 0, 0, 0, 0, 0), ...rest);
const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], BLUE = [0, 0, 255, 255], BLACK = [0, 0, 0, 255], NONE = [0, 0, 0, 0];

test('rows go up, or down if the height is negative', () => {
  const rows = u8(0, 0, 255, 0, 255, 0, 0, 0);
  expect(read(header(1, 2, 24, 0, rows))).toEqual([BLUE, RED]);
  expect(read(header(1, -2, 24, 0, rows))).toEqual([RED, BLUE]);
});

test('masks say where the colors are', () => {
  expect(read(header(2, 1, 16, 3, u32(0xf800, 0x7e0, 0x1f), u16(0xf800, 0x07e0)))).toEqual([RED, GREEN]);
  expect(read(header(2, 1, 16, 0, u16(0x7c00, 0x001f)))).toEqual([RED, BLUE]);
});

test('runs, ends of lines, and steps to elsewhere', () => {
  const palette = u32(0, 0xff0000, 0x00ff00, 0x0000ff, ...new Array<number>(252).fill(0));
  expect(read(header(3, 2, 8, 1, palette, u8(2, 1, 0, 0, 0, 3, 2, 3, 1, 0, 0, 1)))).toEqual([GREEN, BLUE, RED, RED, RED, NONE]);
  expect(read(header(2, 1, 8, 1, palette, u8(0, 2, 1, 0, 1, 2, 0, 1)))).toEqual([NONE, GREEN]);
});

test('the fourth byte is nothing, unless a mask or the reader says otherwise', () => {
  const pixel = u8(0, 0, 100, 128);
  expect(read(header(1, 1, 32, 0, pixel))).toEqual([[100, 0, 0, 255]]);
  expect(read(header(1, 1, 32, 0, pixel), { alpha: true })).toEqual([[199, 0, 0, 128]]); // it was multiplied in
});

test('color tables of numbers in a palette, of two colors that are given, and none', () => {
  const bits = u8(0x40, 0, 0, 0);
  expect(read(header(2, 1, 1, 0, u16(1, 0), bits), { palette: [[0, 0, 255], [255, 0, 0]] })).toEqual([RED, BLUE]);
  expect(read(dib(2, 1, 1, [5, 6], [0x40, 0, 0, 0]), { mono: BLACK_AND_WHITE })).toEqual([BLACK, [255, 255, 255, 255]]);
  expect(read(header(2, 1, 1, 0, bits), { mono: BLACK_AND_WHITE, tableless: true })).toEqual([BLACK, [255, 255, 255, 255]]);
});

test('files whose offset points into the masks', () => {
  const file = little('BM', u32(70, 0, 54), header(1, 1, 32, 3, u32(0xff0000, 0xff00, 0xff), u8(0, 0, 255, 0)));
  expect(colors(readBmp(file).decode() as Raster)).toEqual([RED]);
});

test('the headers of OS/2', () => {
  expect(read(little(u32(12), u16(1, 1, 1, 1), u8(0, 0, 0, 0, 255, 0), u8(0x80, 0, 0, 0)))).toEqual([GREEN]);
});

test('pictures of PNG and JPEG inside are given as they are', () => {
  expect(readDib(header(1, 1, 0, 5, u8(1, 2, 3))).decode()).toEqual(Uint8Array.of(1, 2, 3));
});

test('sizes that cannot be are refused', () => {
  expect(() => readDib(header(1 << 20, 1 << 20, 24, 0)).decode()).toThrow(RangeError);
  expect(() => readDib(new Uint8Array(3))).toThrow(RangeError);
});
