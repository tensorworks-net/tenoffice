import { expect, test } from 'vitest';
import { readPcx } from './pcx.ts';
import { little, u16, u8, type Part } from './testing.ts';

const pcx = (width: number, height: number, depth: number, planes: number, stride: number, colors: number[], ...parts: Part[]): Uint8Array =>
  little(u8(10, 5, 1, depth), u16(0, 0, width - 1, height - 1, 72, 72), u8(...colors), new Uint8Array(48 - colors.length), u8(0, planes), u16(stride), new Uint8Array(60), ...parts);

test('planes of bytes are the parts of a color, with runs over the end of a row', () => {
  const data = pcx(2, 2, 8, 3, 2, [], u8(1, 2, 0xc3, 9, 4, 5, 6, 7, 8, 0xc1, 200, 0xc1, 201));
  expect([...readPcx(data).data]).toEqual([1, 9, 9, 255, 2, 9, 4, 255, 5, 7, 200, 255, 6, 8, 201, 255]);
});

test('planes of bits make up the number of a color', () => {
  const data = pcx(2, 1, 1, 4, 2, [0, 0, 0, 10, 20, 30, 0, 0, 0, 40, 50, 60], u8(0xc1, 0xc0, 0, 0x40, 0, 0, 0, 0, 0));
  expect([...readPcx(data).data]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
});

test('the palette of 256 colors is at the end', () => {
  const palette = new Uint8Array(768);
  palette.set([7, 8, 9], 5 * 3);
  expect([...readPcx(pcx(1, 1, 8, 1, 2, [], u8(5, 0, 12), palette)).data]).toEqual([7, 8, 9, 255]);
});

test('what is cut short is transparent from there on', () => {
  expect([...readPcx(pcx(1, 3, 8, 3, 1, [], u8(1, 2, 3))).data]).toEqual([1, 2, 3, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
});
