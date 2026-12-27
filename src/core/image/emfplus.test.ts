import { concat } from '../package/bytes.ts';
import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import type { Item, Paint, PathItem, TextItem } from '../paint/scene.ts';
import { playEmf } from './emf.ts';
import { encodePng } from './png.ts';
import type { Raster } from './raster.ts';
import type { RawPicture } from './recorder.ts';
import { drawn, emf, emfPlus, f32, flat, little, plusComment, u16, u32, u8, wide, wmf, type Part } from './testing.ts';

type Records = Parameters<typeof emfPlus>;
const play = (...records: Records): RawPicture => playEmf(emfPlus(...records), fixedFonts());
const items = (...records: Records): Item[] => flat(play(...records).scene);

const VERSION = u32(0xdbc01002), RED = 0xffff0000, COLOR = 0x8000;
const BRUSH = 1, PEN = 2, PATH = 3, REGION = 4, IMAGE = 5, FONT = 6;
const object = (type: number, id: number, ...parts: Part[]): Records[0] => [8, (type << 8) | id, VERSION, ...parts];
const fillRect = (x: number, y: number, width: number, height: number, color = RED): Records[0] => [0x0a, COLOR, u32(color, 1), f32(x, y, width, height)];
const solidPen = (width: number, flags = 0, ...optional: Part[]): Part[] => [u32(0, flags, 0), f32(width), ...optional, VERSION, u32(0, RED)];

test('a shape with a color of its own, which may be transparent', () => {
  const [item] = items(fillRect(10, 20, 30, 40, 0x80ff0000)) as PathItem[];
  expect(item!.fill).toMatchObject({ color: [255, 0, 0, expect.closeTo(0.5, 2)] });
  expect(drawn(item)).toBe('M10 20 L40 20 L40 60 L10 60 Z');
});

test('transforms of the world add up, and are restored with the state', () => {
  const found = items([0x25, 0, u32(1)], [0x2d, 0, f32(10, 0)], [0x2e, 0, f32(2, 2)], fillRect(0, 0, 10, 10), [0x26, 0, u32(1)], fillRect(0, 0, 10, 10));
  expect(found.map(drawn)).toEqual(['M10 0 L30 0 L30 20 L10 20 Z', 'M0 0 L10 0 L10 10 L0 10 Z']);
});

test('pages in inches are as large as the device says they are', () => {
  const header: Records[0] = [1, 0, VERSION, u32(0, 72, 72)];
  expect(items(header, [0x30, 4, f32(1)], fillRect(0, 0, 1, 0.5)).map(drawn)).toEqual(['M0 0 L72 0 L72 36 L0 36 Z']);
});

test('the EMF records around it are only played where they are meant to be', () => {
  const rectangle = (at: number) => [43, u32(at, at, at + 1, at + 1)] as const, noPen = [37, u32(0x80000008)] as const;
  const picture = playEmf(emf(plusComment(fillRect(0, 0, 1, 1)), noPen, rectangle(5), plusComment([4, 0]), noPen, rectangle(7), plusComment([2, 0])), fixedFonts());
  expect(flat(picture.scene).map(drawn)).toEqual(['M0 0 L1 0 L1 1 L0 1 Z', 'M7 7 L8 7 L8 8 L7 8 Z']);
});

test('GDI+ records that only start later are those of a part, and the EMF records are the picture', () => {
  const rectangle = [43, u32(5, 5, 6, 6)] as const, noPen = [37, u32(0x80000008)] as const;
  expect(flat(playEmf(emf(noPen, plusComment(fillRect(0, 0, 1, 1)), rectangle), fixedFonts()).scene).map(drawn)).toEqual(['M5 5 L6 5 L6 6 L5 6 Z']);
});

test('pens with dashes, and arrows that shorten the line', () => {
  const line: Records[0] = [0x0d, 1, u32(2), f32(0, 50, 80, 50)];
  const [dashed] = items(object(PEN, 1, ...solidPen(2, 0x20, u32(1))), line) as PathItem[];
  expect(dashed!.stroke).toMatchObject({ width: expect.closeTo(2, 1), dash: [expect.closeTo(6, 1), expect.closeTo(2, 1)] });
  const [shaft, head] = items(object(PEN, 1, ...solidPen(4, 4, u32(0x14))), line) as PathItem[];
  expect(shaft!.path[1]![1]).toBeCloseTo(75, 0);
  expect(drawn(head)).toBe('M80 50 L73 46 L73 54 Z');
});

test('paths with curves, given by points in short form', () => {
  const [found] = items(object(PATH, 2, u32(5, 0x4000), u16(0, 0, 10, 0, 20, 10, 20, 20, 0, 20), u8(0, 3, 3, 3, 0x81)), [0x14, COLOR | 2, u32(RED)]);
  expect(drawn(found)).toBe('M0 0 C10 0 20 10 20 20 L0 20 Z');
});

test('points that are given by how far they are from the last', () => {
  expect(drawn(items([0x0c, COLOR | 0x800, u32(RED, 3), u8(10, 10, 20, 0, 0x80, 100, 0x7b, 0)])[0])).toBe('M10 10 L30 10 L130 5 Z');
});

test('linear gradients repeat over what they fill, every second time backwards', () => {
  const brush = object(BRUSH, 3, u32(4, 0, 1), f32(0, 0, 10, 10), u32(RED, 0xff0000ff, 0, 0));
  const [item] = items(brush, [0x0a, 0, u32(3, 1), f32(0, 0, 20, 10)]) as PathItem[];
  expect(item!.fill).toMatchObject({ type: 'linear', from: [0, 0], to: [expect.closeTo(20, 1), 0] });
  expect((item!.fill as Paint & { type: 'linear' }).stops.map(({ color }) => color[0])).toEqual([255, 0, 0, 255]);
});

test('gradients around a center run from it to the edge', () => {
  const brush = object(BRUSH, 3, u32(3, 0, 4, RED), f32(5, 5), u32(1, 0xff0000ff, 4), f32(0, 0, 10, 0, 10, 10, 0, 10));
  const [item] = items(brush, [0x0a, 0, u32(3, 1), f32(0, 0, 10, 10)]) as PathItem[];
  expect(item!.fill).toMatchObject({ type: 'box', stops: [{ at: 0, color: [255, 0, 0, 1] }, { at: 1, color: [0, 0, 255, 1] }] });
});

test('gradients around a center are repeated like tiles', () => {
  const brush = object(BRUSH, 3, u32(3, 0, 0, RED), f32(5, 5), u32(1, 0xff0000ff, 4), f32(2, 2, 12, 2, 12, 12, 2, 12));
  const [item] = items(brush, [0x0a, 0, u32(3, 1), f32(0, 0, 40, 40)]) as PathItem[];
  expect(item!.fill).toMatchObject({ type: 'pattern', width: 10, height: 10, transform: [expect.closeTo(1), 0, 0, expect.closeTo(1), expect.closeTo(2), expect.closeTo(2)] });
});

test('corners with colors of their own are triangles', () => {
  const brush = object(BRUSH, 3, u32(3, 0, 4, RED), f32(5, 5), u32(4, 0xff0000ff, 0xff00ff00, 0xffffffff, 0xff000000, 4), f32(0, 0, 10, 0, 10, 10, 0, 10));
  const [item] = items(brush, [0x0a, 0, u32(3, 1), f32(0, 0, 10, 10)]) as PathItem[];
  expect((item!.fill as Paint & { type: 'pattern' }).tile).toMatchObject([{ type: 'group', items: [1, 2, 3, 4].map(() => ({ type: 'group' })) }]);
});

test('clips are put together from regions', () => {
  const square = (at: number): Part[] => [u32(0x10000000), f32(at, at, 10, 10)];
  const { scene } = play(object(REGION, 1, u32(2, 1), ...square(0), ...square(5)), [0x34, 1], fillRect(0, 0, 99, 99));
  expect(drawn({ type: 'path', path: (scene[0] as Item & { type: 'group' }).clip! })).toBe('M5 5 L10 5 L10 10 L5 10 Z');
});

test('containers begin afresh inside of what is around them', () => {
  const { scene } = play([0x32, 0, f32(0, 0, 50, 50)], [0x2d, 0, f32(10, 10)], [0x28, 0, u32(1)], [0x31, 0], fillRect(0, 0, 90, 90), [0x29, 0, u32(1)], [0x31, 0], fillRect(0, 0, 90, 90));
  expect(scene.map(({ type }) => type)).toEqual(['group', 'path']);
  expect(flat(scene).map(drawn)).toEqual(['M10 10 L100 10 L100 100 L10 100 Z', 'M10 10 L100 10 L100 100 L10 100 Z']);
});

test('pictures: a file, pixels, a part, and another metafile', () => {
  const place = [u32(0, 2), f32(0, 0, 2, 1), f32(10, 10, 20, 10)];
  const file = encodePng({ width: 2, height: 1, data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255) });
  const shown = play(object(IMAGE, 1, u32(1, 0, 0, 0, 0, 1), file), [0x1a, 1, ...place]);
  expect(flat(shown.scene)).toMatchObject([{ type: 'image', bounds: { x: expect.closeTo(10, 1), y: expect.closeTo(10, 1), width: expect.closeTo(20, 1), height: expect.closeTo(10, 1) } }]);
  expect(Object.values(shown.media)[0]!.data).toEqual(file);
  const pixels = object(IMAGE, 1, u32(1, 4, 1, 16, 0x26200a, 0), new Uint8Array(16).fill(255));
  expect(items(pixels, [0x1a, 1, ...place])).toMatchObject([{ type: 'image', crop: { x: 0, y: 0, width: 0.5, height: 1 } }]);
  const inner = wmf([0x2fa, u16(5, 0, 0), u32(0)], [0x12d, u16(0)], [0x41b, u16(100, 100, 0, 0)]);
  const { scene } = play(object(IMAGE, 1, u32(2, 1, inner.length), inner), [0x1a, 1, u32(0, 2), f32(0, 0, 100, 100), f32(10, 10, 20, 10)]);
  expect(scene).toMatchObject([{ type: 'group', transform: [expect.closeTo(0.2, 2), 0, 0, expect.closeTo(0.1, 2), expect.closeTo(10, 1), expect.closeTo(10, 1)] }]);
});

test('an ANSI label in an embedded WMF can be corroborated by the Unicode EMF recording', () => {
  type Gdi = Parameters<typeof emf>[number];
  const system = (charset: number): Gdi => [82, u32(1, -12, 0, 0, 0, 400), u8(0, 0, 0, charset), u32(0), wide('System\0')];
  const label = (text: string, length = text.length, flags = 0): Gdi =>
    [84, u32(0, 0, 0, 0, 1), f32(1, 1), u32(10, 20, length, 76, flags, 0, 0, 0, 0, 0), wide(text)];
  function show(bytes: number[], records: Gdi[], charset = 0, extended = false) {
    const inner = wmf([0x2fb, u16(-10, 0, 0, 0, 400), u8(0, 0, 0, charset, 0, 0, 0, 0), 'Arial\0'], [0x12d, u16(0)],
      extended ? [0x0a32, u16(20, 10, bytes.length, 4, 0, 0, 100, 100), u8(...bytes)] : [0x521, u16(bytes.length), u8(...bytes), u16(20, 10)]);
    const image = object(IMAGE, 1, u32(2, 1, inner.length), inner);
    const file = emf(plusComment(image, [0x1a, 1, u32(0, 2), f32(0, 0, 100, 100), f32(0, 0, 100, 100)]), ...records);
    return flat(playEmf(file, fixedFonts()).scene).map((item) => item.type === 'text' ? item.text : '').join('');
  }
  const slow = [0xc2, 0xfd], gbk = system(134);
  expect(show(slow, [label('慢'), gbk])).toBe('慢');
  expect(show([0x93, 0xfa, 0x96, 0x7b], [system(128), label('日本')], 1, true)).toBe('日本');
  expect(show(slow, [gbk])).toBe('Âý');
  expect(show(slow, [label('慢')])).toBe('Âý');
  expect(show(slow, [gbk, label('快'), label('慢')])).toBe('Âý');
  expect(show(slow, [gbk, label('慢'), label('快')])).toBe('Âý');
  expect(show(slow, [gbk, label('慢!')])).toBe('Âý');
  expect(show(slow, [gbk, label('慢', 0xffffffff)])).toBe('Âý');
  expect(show(slow, [gbk, label('慢', 1, 0x10)])).toBe('Âý'); // glyph indices
  expect(show(slow, [gbk, plusComment([0x2a, 0]), label('慢')])).toBe('Âý');
  expect(show(slow, [gbk, label('慢')], 204)).toBe('Вэ'); // explicit Cyrillic
});

test('pixels as they are, in every format', () => {
  const pixel = (format: number, ...bytes: Part[]) => {
    const { media } = play(object(IMAGE, 1, u32(1, 1, 1, 8, format, 0), ...bytes, new Uint8Array(8)), [0x1a, 1, u32(0, 2), f32(0, 0, 1, 1), f32(0, 0, 9, 9)]);
    return Array.from((Object.values(media)[0] as Raster).data);
  };
  const palette = little(u32(0, 2), u8(1, 2, 3, 255, 30, 20, 10, 128)); // blue, green, red, alpha
  expect(pixel(0x30101, palette, u8(0x80))).toEqual([10, 20, 30, 128]);
  expect(pixel(0x30402, palette, u8(0x10))).toEqual([10, 20, 30, 128]);
  expect(pixel(0x30803, palette, u8(0))).toEqual([3, 2, 1, 255]);
  expect(pixel(0x30803, palette, u8(9))).toEqual([0, 0, 0, 0]);         // not in the palette
  expect(pixel(0x101004, u16(0x8000))).toEqual([128, 128, 128, 255]);
  expect(pixel(0x21005, u16(0x7c00))).toEqual([255, 0, 0, 255]);
  expect(pixel(0x21006, u16(0x07e0))).toEqual([0, 255, 0, 255]);
  expect([0x801f, 0x001f].map((value) => pixel(0x61007, u16(value)))).toEqual([[0, 0, 255, 255], [0, 0, 255, 0]]);
  expect(pixel(0x21808, u8(1, 2, 3))).toEqual([3, 2, 1, 255]);
  expect(pixel(0x22009, u8(1, 2, 3, 4))).toEqual([3, 2, 1, 255]);
  expect(pixel(0x26200a, u8(1, 2, 3, 4))).toEqual([3, 2, 1, 4]);
  expect(pixel(0xe200b, u8(0, 64, 128, 128))).toEqual([255, 128, 0, 128]);
  expect(pixel(0x10300c, u16(0, 1783, 8192))).toEqual([255, 127, 0, 255]);
  expect(pixel(0x34400d, u16(0, 0, 8192, 4096))).toEqual([255, 0, 0, 127]);
});

test('a part of another metafile', () => {
  const inner = wmf([0x2fa, u16(5, 0, 0), u32(0)], [0x12d, u16(0)], [0x41b, u16(100, 100, 0, 0)]), across = 100; // which is that many wide and high
  const { scene } = play(object(IMAGE, 1, u32(2, 1, inner.length), inner), [0x1a, 1, u32(0, 2), f32(across / 2, 0, across / 4, across), f32(0, 0, 25, 100)]);
  expect(scene).toMatchObject([{ type: 'group', transform: [expect.closeTo(1, 2), 0, 0, expect.closeTo(1, 2), expect.closeTo(-50, 1), 0] }]);
  expect(drawn({ type: 'path', path: (scene[0] as Item & { type: 'group' }).clip! })).toBe('M50 0 L75 0 L75 100 L50 100 Z');
});

test('an object may be spread over several records', () => {
  const whole = little(VERSION, u32(5, 0x4000), u16(0, 0, 10, 0, 20, 10, 20, 20, 0, 20), u8(0, 1, 1, 1, 0x81)), CONTINUES = 0x8000;
  const part = (from: number, to: number): Records[0] => [8, CONTINUES | (PATH << 8) | 2, u32(whole.length), whole.subarray(from, to)];
  expect(items(part(0, 12), part(12, whole.length), [0x14, COLOR | 2, u32(RED)]).map(drawn)).toEqual(['M0 0 L10 0 L20 10 L20 20 L0 20 Z']);
});

const font = object(FONT, 4, f32(10), u32(0, 1, 0, 5), wide('Arial'));
test('sizes of fonts are in units of the page, if they are not in points', () => {
  const size = (unit: number, ...page: Records[0]): number => {
    const [found] = items(page, object(FONT, 4, f32(10), u32(unit, 0, 0, 5), wide('Arial')), [0x36, COLOR | 4, u32(RED, 1, 0, 1), wide('a\0'), f32(1, 1)]) as TextItem[];
    return Math.round(found!.font.size);
  };
  expect(size(2, 0x30, 2, f32(0.5))).toBe(5);
  expect(size(3, 0x30, 4, f32(1))).toBe(13); // a point is 96/72 of the device's units, of which there are 72 to the inch here
});

test('text in a box is wrapped and aligned', () => {
  const string = (text: string, format: number, ...box: number[]): Records[0] => [0x1c, COLOR | 4, u32(RED, format, text.length), f32(...box), wide(text)];
  const found = items(font, string('ab cd', 9, 0, 0, 20, 50)) as TextItem[];
  expect(found.map(({ text, y }) => [text, Math.round(y)])).toEqual([['ab', 8], ['cd', 18]]);
  expect(found[0]!.font).toMatchObject({ family: 'Arial', bold: true });
  const centered = object(7, 5, u32(0, 0, 1, 0, 0, 0), f32(0), u32(0), f32(0, 0, 1), u32(0, 0, 0));
  expect((items(font, centered, string('ab', 5, 0, 0, 50, 50)) as TextItem[])[0]!.x).toBeCloseTo(20, 0);
  // Read from right to left it starts on the right, and the period at its end is on the left.
  const fromRight = object(7, 5, u32(1, 0, 0, 0, 0, 0), f32(0), u32(0), f32(0, 0, 1), u32(0, 0, 0));
  const read = items(font, fromRight, string('ab.', 5, 0, 0, 50, 50)) as TextItem[];
  expect(read.toSorted((a, b) => a.x - b.x).map(({ text }) => text)).toEqual(['.', 'ab']);
  expect(Math.max(...read.map(({ x, width }) => x + width!))).toBeCloseTo(50, 0);
});

test('characters with a place each are lines again', () => {
  const [found, ...others] = items(font, [0x36, COLOR | 4, u32(RED, 1, 0, 3), wide('abc'), f32(10, 20, 15, 20, 20, 20)]) as TextItem[];
  expect(found).toMatchObject({ text: 'abc', x: expect.closeTo(10, 1), y: expect.closeTo(20, 1) });
  expect(others).toEqual([]);
});

test('damaged records and objects are left out', () => {
  expect(items([0x0a, 7, u32(3, 1), f32(0, 0, 1, 1)], object(REGION, 1, u32(2, 1), u32(1)), [0x34, 1], [0x0c, COLOR, u32(RED, 0x7fffffff)], fillRect(0, 0, 1, 1))).toHaveLength(1);
  const cut = emfPlus(fillRect(0, 0, 1, 1));
  expect(() => playEmf(concat([cut.subarray(0, 140), new Uint8Array(3)]), fixedFonts())).not.toThrow();
});
