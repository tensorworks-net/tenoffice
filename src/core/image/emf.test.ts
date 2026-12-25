import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { rectPath, type Item, type PathItem, type TextItem } from '../paint/scene.ts';
import { playEmf } from './emf.ts';
import type { RawPicture } from './recorder.ts';
import { dib, drawn, emf, f32, flat, little, u16, u32, u8, wide, type Part } from './testing.ts';

type Records = Parameters<typeof emf>;
const play = (...records: Records): RawPicture => playEmf(emf(...records), fixedFonts());
const items = (...records: Records): Item[] => flat(play(...records).scene);
const paths = (...records: Records): string[] => items(...records).map(drawn);
const pixels = (picture: RawPicture): number[] => [...Object.values(picture.media)[0]!.data];

// Records by name. A brush is made and selected, as is a pen.
const RED = 0x0000ff, NO_PEN = 0x80000008;
const brush = (color: number, id = 1): Records => [[39, u32(id, 0, color, 0)], [37, u32(id)]];
const rectangle = (...sides: number[]): Records[0] => [43, u32(...sides)];
const select = (id: number): Records[0] => [37, u32(id)];
const font = (height: number, { angle = 0, family = 'Arial' } = {}): Records => [[82, u32(9, height, 0, angle, 0, 400, 0, 0), wide(family.padEnd(33, '\0'))], [37, u32(9)], [18, u32(1)]];
const text = (value: string, x: number, y: number, { dx, options = 0, box = [0, 0, 0, 0] }: { dx?: number[]; options?: number; box?: number[] } = {}): Records[0] =>
  [84, u32(0, 0, 0, 0), u32(1), f32(1, 1), u32(x, y, value.length, 76, options, ...box, dx ? 76 + value.length * 2 + (value.length % 2) * 2 : 0), wide(value), u8(...(value.length % 2 ? [0, 0] : [])), ...(dx ? [u32(...dx)] : [])];

test('the picture is as large as its frame, and shapes are where the device had them', () => {
  const picture = play(select(NO_PEN), ...brush(RED), rectangle(10, 20, 30, 40));
  expect([picture.width, picture.height].map(Math.round)).toEqual([100, 100]);
  expect(flat(picture.scene)).toMatchObject([{ type: 'path', fill: { color: [255, 0, 0, 1] } }]);
  expect(drawn(flat(picture.scene)[0])).toBe('M10 20 L30 20 L30 40 L10 40 Z');
});

test('window and viewport stretch, move and turn over what is drawn', () => {
  expect(paths([17, u32(8)], [9, u32(1000, 1000)], [11, u32(100, -100)], [12, u32(0, 100)], select(NO_PEN), rectangle(0, 0, 500, 100))).toEqual(['M0 100 L50 100 L50 90 L0 90 Z']);
});

test('without a viewport, a scale that is the same both ways counts upwards', () => {
  // The device is 720 pixels in 254 millimeters: 720 by -720 for 2540 by 2540.
  expect(paths([17, u32(7)], [9, u32(720, 720)], select(NO_PEN), rectangle(0, 0, 10, -20))).toEqual(['M0 0 L10 0 L10 20 L0 20 Z']);
});

test('a world transform applies until the state is restored', () => {
  expect(paths(select(NO_PEN), [33], [35, f32(2, 0, 0, 2, 5, 0)], rectangle(0, 0, 10, 10), [34, u32(-1)], rectangle(0, 0, 10, 10))).toEqual(['M5 0 L25 0 L25 20 L5 20 Z', 'M0 0 L10 0 L10 10 L0 10 Z']);
});

test('lines that follow each other with one pen are one path', () => {
  const lines = items([27, u32(1, 1)], [54, u32(5, 1)], [54, u32(5, 5)], [27, u32(8, 8)], [54, u32(9, 9)]);
  expect(lines.map(drawn)).toEqual(['M1 1 L5 1 L5 5 M8 8 L9 9']);
});

test('pens have a width, dashes, and no less than a pixel', () => {
  const pen = (style: number, width: number): Records => [[38, u32(2, style, width, 0, RED)], [37, u32(2)], [27, u32(0, 0)], [54, u32(9, 0)]];
  expect((items(...pen(0, 4))[0] as PathItem).stroke).toMatchObject({ width: expect.closeTo(4, 1), paint: { color: [255, 0, 0, 1] } });
  expect((items(...pen(1, 1))[0] as PathItem).stroke!.dash).toBeDefined();
  expect((items([35, f32(0.1, 0, 0, 0.1, 0, 0)], ...pen(0, 1))[0] as PathItem).stroke!.width).toBe(0);
});

test('a path is collected, then filled', () => {
  const found = items(select(NO_PEN), ...brush(RED), [59], [27, u32(0, 0)], [54, u32(10, 0)], [88, u32(0, 0, 0, 0, 3), u16(12, 0, 12, 5, 10, 10)], [61], [60], [62, u32(0, 0, 0, 0)]);
  expect(found.map(drawn)).toEqual(['M0 0 L10 0 C12 0 12 5 10 10 Z']);
});

test('clips narrow, are replaced, and are left with the state', () => {
  const { scene } = play(select(NO_PEN), [33], [30, u32(0, 0, 50, 50)], [30, u32(25, 25, 99, 99)], rectangle(0, 0, 99, 99), [34, u32(-1)], rectangle(1, 1, 2, 2));
  expect(scene.map(({ type }) => type)).toEqual(['group', 'path']);
  expect(drawn({ type: 'path', path: (scene[0] as Item & { type: 'group' }).clip! })).toBe('M25 25 L50 25 L50 50 L25 50 Z');
});

const matrix = (...values: number[]) => values.map((value) => expect.closeTo(value, 3));

test('text stands where its alignment says, turned with its font', () => {
  const [top] = items(...font(-10), text('abc', 20, 30)) as TextItem[];
  expect(top).toMatchObject({ text: 'abc', x: expect.closeTo(20, 1), y: expect.closeTo(38, 1), font: { family: 'Arial', size: expect.closeTo(10, 1) } }); // the ascent is 8
  const [end] = items(...font(-10), [22, u32(24 | 2)], text('abc', 50, 30)) as TextItem[];
  expect(end).toMatchObject({ x: expect.closeTo(35, 1), y: expect.closeTo(30, 1) });
  const { scene } = play(...font(-10, { angle: 900 }), [22, u32(24)], text('up', 20, 30));
  expect((scene[0] as Item & { type: 'group' }).transform!.map(Math.round)).toEqual([0, -1, 1, 0, 20, 30]);
});

test('where an axis points up text stays upright, but turns the other way', () => {
  const upwards: Records = [[17, u32(8)], [9, u32(100, 100)], [11, u32(100, -100)], [12, u32(0, 100)]];
  expect(play(...upwards, ...font(-10, { angle: 2700 }), [22, u32(24)], text('up', 20, 30)).scene).toMatchObject([{ type: 'group', transform: matrix(0, -1, 1, 0, 20, 70) }]);
  expect(items(...upwards, ...font(-10), [22, u32(24)], text('level', 20, 30))).toMatchObject([{ x: expect.closeTo(20, 1), y: expect.closeTo(70, 1) }]);
});

test('text is cut where its characters are not where our font would have them', () => {
  const found = items(...font(-10), text('abcd', 0, 0, { dx: [5, 5, 30, 5] })) as TextItem[];
  expect(found.map(({ text, x }) => [text, Math.round(x)])).toEqual([['abc', 0], ['d', 40]]);
  expect(items(...font(-10), text('abcd', 0, 0, { dx: [6, 6, 6, 6] }))).toHaveLength(1);
});

test('a rectangle that the options say is not there paints nothing', () => {
  const see = (options: number) => items([18, u32(1)], text('a', 0, 0, { options, box: [0, 0, 50, 50] })).map(({ type }) => type);
  expect(see(2)).toEqual(['path', 'text']);
  expect(see(2 | 0x100)).toEqual(['text']);
});

test('text is read from the right if the record or the alignment says so, unless it is Latin', () => {
  const see = (value: string, align: number, options = 0) => (items([18, u32(1)], [22, u32(align)], text(value, 0, 0, { options }))[0] as TextItem).rtl ?? false;
  expect([see('אב', 0, 0x80), see('אב', 256), see('ab', 256)]).toEqual([true, true, false]);
});

test('words of two directions in one text stand where the algorithm of Unicode puts them', () => {
  const see = (options: number) => (items(...font(-10), text('ab אבג 12', 0, 0, { options, dx: [5, 5, 5, 5, 5, 5, 5, 5, 5] })) as TextItem[]).map(({ text, x, rtl }) => [text.trim(), Math.round(x), rtl ?? false]);
  expect(see(0)).toEqual([['ab', 0, false], ['12', 15, false], ['אבג', 25, true]]);
  expect(see(0x80)).toEqual([['12', 0, false], ['אבג', 10, true], ['ab', 35, false]]);
});

test('text in a path that becomes a clip is there by its outlines, if the font has any', () => {
  const face = { measures: { unitsPerEm: 10 }, outline: () => rectPath({ x: 0, y: 0, width: 4, height: 8 }) };
  const shape = (text: string) => [{ face, glyphs: Array.from(text, (_, cluster) => ({ glyph: 1, advance: 5, x: 0, y: 0, cluster, code: 65 })) }];
  const file = emf(...font(-10), [22, u32(24)], [59], text('ab', 20, 30), [60], [67, u32(5)], select(NO_PEN), rectangle(0, 0, 90, 90));
  const [clipped] = playEmf(file, { ...fixedFonts(), shape } as unknown as Fonts).scene as [Item & { type: 'group' }];
  expect(drawn({ type: 'path', path: clipped.clip! })).toBe('M20 30 L24 30 L24 22 L20 22 Z M25 30 L29 30 L29 22 L25 22 Z');
  expect(playEmf(file, fixedFonts()).scene).toMatchObject([{ type: 'path' }]);
});

test('a new miter limit counts for the pen that is there already', () => {
  const lines = items([58, f32(3)], rectangle(0, 0, 9, 9), [58, f32(7)], rectangle(20, 20, 29, 29)) as PathItem[];
  expect(lines.map(({ stroke }) => stroke?.miterLimit)).toEqual([3, 7]);
});

test('symbols that the font has at places of its own become characters', () => {
  const symbol: Records = [[82, u32(9, -10, 0, 0, 0, 400), u8(0, 0, 0, 2, 0, 0, 0, 0), wide('Symbol'.padEnd(33, '\0'))], [37, u32(9)], [18, u32(1)]];
  const missing = { ...fixedFonts(), resolve: () => 'Arial' };
  expect((flat(playEmf(emf(...symbol, text('ab', 0, 0)), missing).scene)[0] as TextItem).text).toBe('αβ');
});

// A bitmap of two pixels, red and blue, put at 10, 10 by 20, 10.
const stretch = (rop: number, header: Uint8Array, bits: Uint8Array): Records[0] => [81, u32(0, 0, 0, 0), u32(10, 10, 0, 0, 2, 1, 80, header.length, 80 + header.length, bits.length, 0, rop, 20, 10), header, bits];
const pair = dib(2, 1, 24, [], []);

test('bitmaps become pictures of the scene', () => {
  const picture = play(stretch(0xcc0020, pair, Uint8Array.of(0, 0, 255, 255, 0, 0, 0, 0)));
  expect(flat(picture.scene)).toMatchObject([{ type: 'image', image: Object.keys(picture.media)[0], bounds: { x: expect.closeTo(10, 1), width: expect.closeTo(20, 1) } }]);
  expect(pixels(picture)).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
});

test('a mask and a picture on the same place become one with holes', () => {
  const mask = stretch(0x8800c6, pair, Uint8Array.of(255, 255, 255, 0, 0, 0, 0, 0)), image = stretch(0xee0086, pair, Uint8Array.of(0, 0, 0, 0, 0, 255, 0, 0));
  const picture = play(mask, image);
  expect(flat(picture.scene)).toHaveLength(1);
  expect(pixels(picture)).toEqual([0, 0, 0, 0, 255, 0, 0, 255]);
});

const invert = (color: number): Records => [[20, u32(7)], ...brush(color), rectangle(0, 0, 50, 50), rectangle(0, 50, 50, 99), [20, u32(13)]];
test('what is inverted, blackened in a shape and inverted again is a drawing in that shape', () => {
  const { scene } = play(select(NO_PEN), ...invert(RED), ...brush(0, 2), [42, u32(0, 0, 50, 50)], ...invert(RED));
  expect(scene).toMatchObject([{ type: 'group', items: [{ fill: { color: [255, 0, 0, 1] } }, { fill: { color: [255, 0, 0, 1] } }] }]);
  // Only once, it is shown as on a white page.
  expect(items(select(NO_PEN), ...invert(RED))).toMatchObject([{ fill: { color: [0, 255, 255, 1] } }, {}]);
});

test('the size of the device is taken from where the header really ends', () => {
  // A description follows the shortest kind of header, where longer ones have more numbers.
  const data = emf(select(NO_PEN), rectangle(10, 20, 30, 40));
  data.set(little(u32(5, 88)), 60);
  data.set(little(u32(7, 7)), 100);
  expect(flat(playEmf(data, fixedFonts()).scene).map(drawn)).toEqual(['M10 20 L30 20 L30 40 L10 40 Z']);
});

test('a gradient between two corners', () => {
  const corner = (x: number, y: number, red: number): Part => little(u32(x, y), u16(red, 0, 0, 0));
  const [item] = items([118, u32(0, 0, 0, 0), u32(2, 1, 0), corner(0, 0, 0xff00), corner(50, 10, 0), u32(0, 1)]) as PathItem[];
  expect(item!.fill).toMatchObject({ type: 'linear', stops: [{ color: [255, 0, 0, 1] }, { color: [0, 0, 0, 1] }] });
});

test('damaged records are left out, and the rest is drawn', () => {
  const found = paths(select(NO_PEN), [3, u32(0, 0, 0, 0, 0x7fffffff)], [37], ...brush(RED), [81, u32(1, 2)], rectangle(1, 1, 2, 2));
  expect(found).toEqual(['M1 1 L2 1 L2 2 L1 2 Z']);
  expect(playEmf(emf(rectangle(1, 1, 2, 2)).subarray(0, 120), fixedFonts()).scene).toEqual([]);
});
