import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { Item, PathItem, TextItem } from '../paint/scene.ts';
import { playPict } from './pict.ts';
import { decodePng, encodePng } from './png.ts';
import type { Picture } from './recorder.ts';
import { big, drawn, flat, u16, u32, u8, type Part } from './testing.ts';

// A picture of 100 by 100 points. Its instructions are words, and what follows them is padded to words.
type Instruction = readonly [code: number, ...parts: Part[]];
const pict = (...instructions: Instruction[]): Uint8Array => big(u16(0, 0, 0, 100, 100, 0x0011, 0x02ff, 0x0c00), new Uint8Array(24), ...instructions.map(([code, ...parts]) => {
  const data = big(...parts);
  return big(u16(code), data, new Uint8Array(data.length & 1));
}), u16(0xff));
const play = (...instructions: Instruction[]): Picture => playPict(pict(...instructions), fixedFonts());
const items = (...instructions: Instruction[]): Item[] => flat(play(...instructions).scene);
const rect = (left: number, top: number, right: number, bottom: number): Part => u16(top, left, bottom, right);
const fixed = (value: number): Part => u32(value * 65536);

test('shapes are framed inside of their edge, painted, and used again', () => {
  const [frame, paint] = items([0x07, u16(2, 2)], [0x30, rect(10, 20, 30, 40)], [0x1a, u16(0xffff, 0, 0)], [0x39]) as PathItem[];
  expect(drawn(frame)).toBe('M11 21 L29 21 L29 39 L11 39 Z');
  expect(frame!.stroke).toMatchObject({ width: 2 });
  expect(paint).toMatchObject({ fill: { color: [255, 0, 0, 1] } });
  expect(drawn(paint)).toBe('M10 20 L30 20 L30 40 L10 40 Z');
});

test('the shorter instructions of the first version', () => {
  const picture = playPict(big(u16(0, 0, 0, 50, 50), u8(0x11, 1, 0x31), rect(1, 2, 3, 4), u8(0xff)), fixedFonts());
  expect(picture).toMatchObject({ width: 50, height: 50 });
  expect(flat(picture.scene).map(drawn)).toEqual(['M1 2 L3 2 L3 4 L1 4 Z']);
});

test('lines go on from where the last one ended', () => {
  expect(items([0x20, u16(0, 0, 10, 20)], [0x23, u8(5, 0xff)]).map(drawn)).toEqual(['M1 1 L21 11 L26 10']);
});

test('a line to where it starts is a dot', () => {
  expect(items([0x07, u16(2, 3)], [0x20, u16(10, 20, 10, 20)]).map(drawn)).toEqual(['M20 10 L23 10 L23 12 L20 12 Z']);
});

test('polygons, slices and patterns', () => {
  const polygon: Instruction = [0x71, u16(22), rect(0, 0, 9, 9), u16(0, 0, 0, 9, 9, 9)];
  expect(items(polygon).map(drawn)).toEqual(['M0 0 L9 0 L9 9 Z']);
  expect(drawn(items([0x61, rect(0, 0, 20, 20), u16(0, 90)])[0])).toBe('M10 10 L10 0 C16 0 20 4 20 10 Z');
  expect((items([0x09, u8(0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55)], polygon)[0] as PathItem).fill!.type).toBe('pattern');
});

test('a region is given by what changes from row to row', () => {
  const END = 0x7fff, region: Part[] = [u16(10 + 2 * 15), rect(0, 0, 30, 20), u16(0, 0, 10, END, 10, 10, 30, END, 20, 0, 30, END, END)];
  const { scene } = play([0x01, u16(10 + 26), ...region.slice(1)], [0x31, rect(0, 0, 99, 99)]);
  expect(drawn({ type: 'path', path: (scene[0] as Item & { type: 'group' }).clip! })).toBe('M0 0 L10 0 L10 10 L0 10 Z M0 10 L30 10 L30 20 L0 20 Z');
});

test('text goes on from where the last one began', () => {
  const found = items([0x2c, u16(8, 77), u8(5), 'Times'], [0x03, u16(77)], [0x0d, u16(10)], [0x28, u16(20, 10), u8(2), 'ab'], [0x2b, u8(5, 12, 1), '\x8e']) as TextItem[];
  expect(found).toMatchObject([{ text: 'ab', x: 10, y: 20, font: { family: 'Times', size: 10 } }, { text: 'é', x: 15, y: 32 }]);
});

test('text in the Symbol font is what the font shows', () => {
  const missing = { ...fixedFonts(), resolve: () => 'Arial' };
  const { scene } = playPict(pict([0x03, u16(23)], [0x28, u16(20, 10), u8(3), 'Ds\xd1']), missing);
  expect(flat(scene)).toMatchObject([{ text: 'Δσ∇' }]);
});

const pixels = (picture: Picture): number[] => [...decodePng(Object.values(picture.media)[0]!.data).data];
test('bitmaps of one bit, of a palette and of whole colors', () => {
  const bits = play([0x90, u16(1), rect(0, 0, 2, 1), rect(0, 0, 2, 1), rect(10, 10, 30, 20), u16(0), u8(0x40)]);
  expect(flat(bits.scene)).toMatchObject([{ type: 'image', bounds: { x: 10, y: 10, width: 20, height: 10 } }]);
  expect(pixels(bits)).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);

  const map = (stride: number, packing: number, depth: number, planes: number): Part[] => [u16(0x8000 | stride), rect(0, 0, 2, 1), u16(0, packing), u32(0), fixed(72), fixed(72), u16(0, depth, planes, 8), u32(0, 0, 0)];
  const colors = [u32(0), u16(0, 1), u16(0, 0xffff, 0, 0), u16(1, 0, 0, 0xffff)];
  expect(pixels(play([0x98, ...map(2, 0, 8, 1), ...colors, rect(0, 0, 2, 1), rect(0, 0, 2, 1), u16(0), u8(1, 0)]))).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  // Red, green and blue each in a row of their own.
  expect(pixels(play([0x9a, u32(0xff), ...map(8, 4, 32, 3), rect(0, 0, 2, 1), rect(0, 0, 2, 1), u16(0), u8(7, 5, 1, 2, 3, 4, 5, 6)]))).toEqual([1, 3, 5, 255, 2, 4, 6, 255]);
});

const movie = (file: Uint8Array): Instruction => {
  const description = big(u32(86), 'png ', new Uint8Array(36), u32(file.length), new Uint8Array(38));
  const body = big(u16(0), fixed(1), u32(0, 0, 0), fixed(1), u32(0), fixed(7), fixed(9), u32(0x40000000, 0), rect(0, 0, 0, 0), u16(0), rect(0, 0, 40, 30), u32(0, 0), description, file);
  return [0x8200, u32(body.length), body];
};

test('a picture of QuickTime is shown, and not the text for those without it', () => {
  const file = encodePng({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) });
  const picture = play(movie(file), [0x28, u16(9, 9), u8(5), 'needs']);
  expect(flat(picture.scene)).toMatchObject([{ type: 'image', bounds: { x: 7, y: 9, width: 40, height: 30 } }]);
  expect(Object.values(picture.media)[0]).toMatchObject({ type: 'image/png', data: file });
});

test('a PNG of QuickTime in which everything is transparent is not', () => {
  expect(pixels(play(movie(encodePng({ width: 2, height: 1, data: Uint8Array.of(1, 2, 3, 0, 4, 5, 6, 0) }))))).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
});

test('unknown instructions are passed over, and damage ends the picture', () => {
  expect(items([0x25, u16(3), 'abc'], [0xa1, u16(100, 5), 'about'], [0x0300, new Uint8Array(6)], [0x9000, u32(2), 'ab'], [0x31, rect(0, 0, 1, 1)], [0x98, u16(9)])).toHaveLength(1);
});
