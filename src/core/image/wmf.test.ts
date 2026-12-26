import { concat } from '../package/bytes.ts';
import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { Item, PathItem, TextItem } from '../paint/scene.ts';
import { dib, drawn, emf, flat, little, u16, u32, u8, wmf } from './testing.ts';
import { readWmfHeader } from './wmf-header.ts';
import { playWmf } from './wmf.ts';

type Records = Parameters<typeof wmf>;
const items = (...records: Records): Item[] => flat(playWmf(wmf(...records), fixedFonts()).scene);

// Objects go into the first free slot. Arguments come last to first.
const RED = 0x0000ff;
const NO_PEN: Records = [[0x2fa, u16(5, 0, 0), u32(0)], [0x12d, u16(0)]];
const rectangle = (left: number, top: number, right: number, bottom: number): Records[0] => [0x41b, u16(bottom, right, top, left)];
const font = (charset: number, family = 'Arial'): Records => [[0x2fb, u16(-10, 0, 0, 0, 400), u8(0, 0, 0, charset, 0, 0, 0, 0), family + '\0'], [0x12d, u16(0)], [0x12e, u16(24)], [0x102, u16(1)]];

test('the window is stretched to the size in the header', () => {
  const picture = playWmf(wmf([0x20c, u16(1000, 1000)], ...NO_PEN, rectangle(100, 200, 300, 400)), fixedFonts());
  expect(picture).toMatchObject({ width: 100, height: 100 });
  expect(flat(picture.scene).map(drawn)).toEqual(['M10 20 L30 20 L30 40 L10 40 Z']);
});

test('a picture in the picture has a part of it, and one in that a part of the part', () => { // as on the slide of 004594.ppt
  const inside = (over: number, times: number): Records => [[0x1e], [0x103, u16(8)], [0x412, u16(over, times, over, times)], [0x20b, u16(0, 0)], [0x20c, u16(10, 10)]];
  const found = items([0x20c, u16(1000, 1000)], ...NO_PEN, ...inside(4, 2), rectangle(0, 0, 10, 10), ...inside(5, 1), rectangle(0, 0, 10, 10), [0x127, u16(-1)], [0x127, u16(-1)], rectangle(0, 0, 1000, 1000));
  expect(found.map(drawn)).toEqual(['M0 0 L50 0 L50 50 L0 50 Z', 'M0 0 L10 0 L10 10 L0 10 Z', 'M0 0 L100 0 L100 100 L0 100 Z']);
});

test('of a picture that is cut off in its header nothing is known', () => { // as in testBinControlWord.rtf
  const data = wmf([0x20c, u16(1000, 1000)]);
  expect([0, 3, 21, 39].map((length) => readWmfHeader(data.subarray(0, length)))).toEqual([undefined, undefined, undefined, undefined]);
  expect(readWmfHeader(data)).toMatchObject({ width: 100 });
});

test('without a header, the first window is the size, in pixels', () => {
  const data = wmf([0x20c, u16(40, 80)], ...NO_PEN, rectangle(0, 0, 80, 20)).subarray(22);
  const picture = playWmf(data, fixedFonts());
  expect(picture).toMatchObject({ width: 60, height: 30 });
  expect(flat(picture.scene).map(drawn)).toEqual(['M0 0 L60 0 L60 15 L0 15 Z']);
});

test('objects take the first slot that is free, also unknown ones', () => {
  const brush = (color: number): Records[0] => [0x2fc, u16(0), u32(color), u16(0)];
  const found = items(...NO_PEN, [0x2fd], brush(0xff), brush(0xff00), [0x1f0, u16(2)], brush(0xff0000), [0x12d, u16(2)], rectangle(0, 0, 9, 9), [0x12d, u16(3)], rectangle(0, 0, 9, 9));
  expect(found).toMatchObject([{ fill: { color: [0, 0, 255, 1] } }, { fill: { color: [0, 255, 0, 1] } }]);
});

test('removing what was never there leaves the slots as they are', () => {
  const [item] = items([0x1f0, u16(5)], ...NO_PEN, [0x2fc, u16(0), u32(RED), u16(0)], [0x12d, u16(1)], rectangle(0, 0, 9, 9)) as PathItem[];
  expect(item).toMatchObject({ fill: { color: [255, 0, 0, 1] } });
  expect(item!.stroke).toBeUndefined();
});

test('lines are as wide as they are, but too thin ones a pixel', () => {
  const pen = (width: number): Records => [[0x2fa, u16(0, width, 0), u32(RED)], [0x12d, u16(0)], [0x214, u16(0, 0)], [0x213, u16(9, 9)]];
  const width = (units: number) => (flat(playWmf(wmf([0x20c, u16(1000, 1000)], ...pen(units)), fixedFonts()).scene) as PathItem[])[0]!.stroke!.width;
  expect([20, 5, 3].map(width)).toEqual([2, 0.5, 0]);
});

test('text is in the character set of its font, with places for every byte', () => {
  const [plain] = items(...font(204), [0x521, u16(3), u8(0xcc, 0xe8, 0xf0, 0), u16(20, 10)]) as TextItem[];
  expect(plain).toMatchObject({ text: 'Мир', x: 10, y: 20 });
  const [japanese] = items(...font(128), [0xa32, u16(20, 10, 4, 0), u8(0x93, 0xfa, 0x96, 0x7b), u16(5, 5, 5, 5)]) as TextItem[];
  expect(japanese).toMatchObject({ text: '日本', x: 10, width: 20 });
});

test('the signs of old formulas are letters in fonts of their own', () => {
  const others = { ...fixedFonts(), resolve: () => 'Arial' };
  const shown = (family: string, letter: string, charset = 0) => flat(playWmf(wmf(...font(charset, family), [0x521, u16(1), letter + '\0', u16(50, 5)]), others).scene);
  expect(shown('Fences', 'a')).toMatchObject([{ text: '(', font: { family: 'Times New Roman', size: 5 } }]);
  expect(shown('MT Extra', '%', 2)).toMatchObject([{ text: '˜', font: { family: 'MT Extra', size: 10 } }]);
  expect(shown('MT Extra', 'r', 2)).toMatchObject([{ text: '→', y: 52 }]); // lower than the 50 of others
  expect(shown('Symbol', '\xbe', 2)).toMatchObject([{ text: '—', y: 50.7 }]); // the shaft of an arrow
  expect(shown('MT Extra', '!', 2)).toEqual([]);       // one that is not known leaves a gap
  expect(shown('Typographic Ext', '#', 2)).toMatchObject([{ text: '#' }]);
});

test('a bitmap that is stretched', () => {
  const picture = playWmf(wmf([0xf43, u32(0xcc0020), u16(0, 1, 2, 0, 0, 10, 20, 5, 5), dib(2, 1, 1, [0, 0xffffff], [0x40, 0, 0, 0])]), fixedFonts());
  expect(flat(picture.scene)).toMatchObject([{ type: 'image', bounds: { x: 5, y: 5, width: 20, height: 10 } }]);
  expect([...Object.values(picture.media)[0]!.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
});

test('an EMF in its comments is played instead', () => {
  const inner = emf([37, u32(0x80000008)], [43, u32(1, 2, 3, 4)]), half = inner.length >> 1;
  const piece = (data: Uint8Array, rest: number): Records[0] => {
    const comment = little('WMFC', u32(1, 0x10000), u16(0), u32(0, 2, data.length, rest, inner.length), data);
    return [0x626, u16(15, comment.length), comment];
  };
  const found = items(piece(inner.subarray(0, half), inner.length - half), piece(inner.subarray(half), 0), ...NO_PEN, rectangle(0, 0, 99, 99));
  expect(found.map(drawn)).toEqual(['M1 2 L3 2 L3 4 L1 4 Z']);
});

test('GDI+ writes the header two bytes longer', () => {
  const data = wmf(...NO_PEN, rectangle(0, 0, 9, 9));
  expect(flat(playWmf(concat([data.subarray(0, 22), new Uint8Array(2), data.subarray(22)]), fixedFonts()).scene)).toHaveLength(1);
});

test('damaged records are left out, and the rest is drawn', () => {
  expect(items([0x324, u16(30000, 1, 1)], [0x12d], [0xf43, u32(0xcc0020), u16(1)], ...NO_PEN, rectangle(0, 0, 9, 9)).map(drawn)).toEqual(['M0 0 L9 0 L9 9 L0 9 Z']);
});

test('characters may rise above the ones before them', () => {
  const found = items([0x102, u16(1)], [0xa32, u16(50, 10, 3, 0x2000), 'abc\0', u16(6, 0, 6, 20, 6, 0)]) as TextItem[];
  expect(found.map(({ text, x, y }) => [text, x, Math.round(y - found[0]!.y)])).toEqual([['ab', 10, 0], ['c', 22, -20]]);
  const [, next] = items([0x102, u16(1)], [0x12e, u16(1)], [0x214, u16(50, 10)], [0xa32, u16(0, 0, 1, 0x2000), 'a\0', u16(6, 20)], [0x521, u16(1), 'b\0', u16(0, 0)]) as TextItem[];
  expect([next!.x, Math.round(next!.y - found[0]!.y)]).toEqual([16, -20]);
});

test('patterns of one bit have the colors of the time they are used', () => {
  const used = (style: number): number[] => {
    const { media } = playWmf(wmf([0x142, u16(style, 0), dib(1, 1, 1, [0, 0xffffff], [0x80, 0, 0, 0])], [0x12d, u16(0)], [0x201, u32(0x0000ff)], rectangle(0, 0, 9, 9)), fixedFonts());
    return [...Object.values(media)[0]!.data];
  };
  expect(used(3)).toEqual([255, 0, 0, 255]);
  expect(used(5)).toEqual([255, 255, 255, 255]);
});
