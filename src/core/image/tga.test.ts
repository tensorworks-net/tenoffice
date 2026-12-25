import { expect, test } from 'vitest';
import { little, u16, u8, type Part } from './testing.ts';
import { readTga } from './tga.ts';

const tga = (kind: number, width: number, height: number, depth: number, look: number, ...parts: Part[]): Uint8Array =>
  little(u8(0, 0, kind), new Uint8Array(5), u16(0, 0, width, height), u8(depth, look), ...parts);

test('rows go up unless it says otherwise', () => {
  const rows = u8(3, 2, 1, 6, 5, 4);
  expect([...readTga(tga(2, 1, 2, 24, 0, rows)).data]).toEqual([4, 5, 6, 255, 1, 2, 3, 255]);
  expect([...readTga(tga(2, 1, 2, 24, 0x20, rows)).data]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
});

test('runs and copies of gray', () => {
  expect([...readTga(tga(11, 5, 1, 8, 0x20, u8(0x82, 9, 1, 7, 8))).data].filter((_, i) => i % 4 === 0)).toEqual([9, 9, 9, 7, 8]);
});

test('a palette, and 16 bits', () => {
  const indexed = little(u8(0, 1, 1), u16(0, 2), u8(24), u16(0, 0, 2, 1), u8(8, 0x20), u8(3, 2, 1, 6, 5, 4), u8(1, 0));
  expect([...readTga(indexed).data]).toEqual([4, 5, 6, 255, 1, 2, 3, 255]);
  expect([...readTga(tga(2, 1, 1, 16, 0x20, u16(0x7c1f))).data]).toEqual([255, 0, 255, 255]);
});

test('transparency counts if there is anything to see', () => {
  expect([...readTga(tga(2, 2, 1, 32, 0x28, u8(3, 2, 1, 128, 3, 2, 1, 0))).data]).toEqual([1, 2, 3, 128, 1, 2, 3, 0]);
  expect([...readTga(tga(2, 1, 1, 32, 0x28, u8(3, 2, 1, 0))).data]).toEqual([1, 2, 3, 255]);
});
