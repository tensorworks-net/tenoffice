import { concat } from '../package/bytes.ts';
import { expect, test } from 'vitest';
import type { Media } from '../document/document.ts';
import { zlib } from '../package/deflate.ts';
import { readJpeg, segments } from './jpeg.ts';
import type { Raster } from './raster.ts';
import type { RawPicture } from './recorder.ts';
import { big, flat, little, u16, u32, u8, type Part } from './testing.ts';
import { readTiff, tiffSteps } from './tiff.ts';

const SHORT = 3, LONG = 4, UNDEFINED = 7;

// A TIFF of some tags and the strips or tiles, which come after the header.
function tiff(tags: Record<number, number | number[] | Uint8Array>, blocks: readonly Uint8Array[], put = little): Uint8Array {
  const [offsets, lengths] = tags[322] ? [324, 325] : [273, 279];
  let at = 8;
  const all: Record<number, number | number[] | Uint8Array> = { ...tags, [offsets]: blocks.map((block) => (at += block.length) - block.length), [lengths]: blocks.map((block) => block.length) };
  const entries = Object.keys(all).map(Number).sort((a, b) => a - b);
  let extra = at + 2 + entries.length * 12 + 4;
  const behind: Uint8Array[] = [];
  const list = entries.map((tag) => {
    const value = all[tag]!, values = typeof value === 'number' ? [value] : value;
    const type = value instanceof Uint8Array ? UNDEFINED : tag === offsets || tag === lengths ? LONG : SHORT, data = value instanceof Uint8Array ? value : put((type === LONG ? u32 : u16)(...values));
    if (data.length <= 4) return put(u16(tag, type), u32(values.length), data, new Uint8Array(4 - data.length));
    behind.push(data);
    return put(u16(tag, type), u32(values.length, (extra += data.length) - data.length));
  });
  return concat([put(put === big ? 'MM' : 'II', u16(42), u32(at)), ...blocks, put(u16(entries.length), ...list, u32(0)), ...behind]);
}
const pixels = (data: Uint8Array): number[][] => {
  const raster = readTiff(data) as Raster;
  return Array.from({ length: raster.width * raster.height }, (_, i) => [...raster.data.subarray(i * 4, i * 4 + 4)]);
};
const grays = (data: Uint8Array): number[] => pixels(data).map(([gray]) => gray!);
const strip = (...parts: Part[]): Uint8Array => big(...parts);

test('strips of colors, in either order of bytes', () => {
  const tags = { 256: 2, 257: 2, 258: [8, 8, 8], 262: 2, 277: 3, 278: 1 }, rows = [strip(u8(1, 2, 3, 4, 5, 6)), strip(u8(7, 8, 9, 10, 11, 12))];
  const expected = [[1, 2, 3, 255], [4, 5, 6, 255], [7, 8, 9, 255], [10, 11, 12, 255]];
  expect(pixels(tiff(tags, rows))).toEqual(expected);
  expect(pixels(tiff(tags, rows, big))).toEqual(expected);
});

test('the page may have its turn after each strip, however short', () => {
  const strips = [1, 2, 3].map((gray) => strip(u8(gray)));
  expect([...tiffSteps(tiff({ 256: 1, 257: 3, 258: 8, 262: 1, 278: 1 }, strips))]).toHaveLength(3);
});

test('tiles reach over the edge', () => {
  expect(grays(tiff({ 256: 3, 257: 1, 258: 8, 262: 1, 322: 2, 323: 2 }, [strip(u8(1, 2, 0, 0)), strip(u8(3, 9, 0, 0))]))).toEqual([1, 2, 3]);
});

test('planes of their own for each color', () => {
  expect(pixels(tiff({ 256: 2, 257: 1, 258: [8, 8, 8], 262: 2, 277: 3, 284: 2 }, [strip(u8(1, 2)), strip(u8(3, 4)), strip(u8(5, 6))]))).toEqual([[1, 3, 5, 255], [2, 4, 6, 255]]);
});

test('gray of few and of many bits, and with white as nothing', () => {
  expect(grays(tiff({ 256: 4, 257: 1, 258: 2, 262: 1 }, [strip(u8(0b00011011))]))).toEqual([0, 85, 170, 255]);
  expect(grays(tiff({ 256: 2, 257: 1, 258: 16, 262: 1 }, [little(u16(0x1234, 0xff00))]))).toEqual([0x12, 0xff]);
  expect(grays(tiff({ 256: 3, 257: 1, 258: 1, 262: 0 }, [strip(u8(0b10100000))]))).toEqual([0, 255, 0]);
});

test('samples that are not whole bytes', () => {
  expect(grays(tiff({ 256: 2, 257: 1, 258: 12, 262: 1 }, [strip(u8(0x80, 0x0f, 0xff))]))).toEqual([127, 255]);
});

test('what was scanned on its side is upright', () => {
  const turned = (orientation: number) => grays(tiff({ 256: 3, 257: 2, 258: 8, 262: 1, 274: orientation }, [strip(u8(1, 2, 3, 4, 5, 6))]));
  expect([2, 3, 4, 5, 6, 7, 8].map(turned)).toEqual([
    [3, 2, 1, 6, 5, 4], [6, 5, 4, 3, 2, 1], [4, 5, 6, 1, 2, 3], [1, 4, 2, 5, 3, 6], [4, 1, 5, 2, 6, 3], [6, 3, 5, 2, 4, 1], [3, 6, 2, 5, 1, 4],
  ]);
});

test('palettes, inks, and brightness with color differences', () => {
  expect(pixels(tiff({ 256: 2, 257: 1, 258: 1, 262: 3, 320: [0, 0xff00, 0, 0x8000, 0, 0x100] }, [strip(u8(0b01000000))]))).toEqual([[0, 0, 0, 255], [255, 128, 1, 255]]);
  expect(pixels(tiff({ 256: 1, 257: 1, 258: [8, 8, 8, 8], 262: 5, 277: 4 }, [strip(u8(0, 255, 0, 0))]))).toEqual([[255, 0, 255, 255]]);
  // Four brightnesses share a color.
  expect(pixels(tiff({ 256: 2, 257: 2, 258: [8, 8, 8], 262: 6, 277: 3, 530: [2, 2] }, [strip(u8(10, 20, 30, 40, 128, 128))]))).toEqual([10, 20, 30, 40].map((v) => [v, v, v, 255]));
});

test('a fourth sample is transparency, unless it is said to be something else', () => {
  const tags = { 256: 1, 257: 1, 258: [8, 8, 8, 8], 262: 2, 277: 4 }, data = [strip(u8(50, 100, 0, 128))];
  expect(pixels(tiff(tags, data))).toEqual([[99, 199, 0, 128]]);
  expect(pixels(tiff({ ...tags, 338: 7 }, data))).toEqual([[50, 100, 0, 255]]);
  expect(pixels(tiff({ ...tags, 338: 2 }, data))).toEqual([[50, 100, 0, 128]]);
  expect(pixels(tiff({ ...tags, 338: 1 }, data))).toEqual([[99, 199, 0, 128]]); // multiplied into the colors
});

test('packed strips, and differences between neighbors', () => {
  const tags = { 256: 4, 257: 1, 258: 8, 262: 1 };
  expect(grays(tiff({ ...tags, 259: 32773 }, [strip(u8(0xfe, 7, 0, 9))]))).toEqual([7, 7, 7, 9]);
  expect(grays(tiff({ ...tags, 259: 8, 317: 2 }, [zlib(Uint8Array.of(1, 1, 1, 255))]))).toEqual([1, 2, 3, 2]);
  // LZW: clear, 7, the string that is just being made (7 7), 9, end; nine bits each.
  const codes = [256, 7, 258, 9, 257].map((code) => code.toString(2).padStart(9, '0')).join('').padEnd(48, '0');
  expect(grays(tiff({ ...tags, 259: 5 }, [Uint8Array.from(codes.match(/.{8}/g)!, (byte) => parseInt(byte, 2))]))).toEqual([7, 7, 7, 9]);
});

test('a damaged strip leaves the others alone', () => {
  const tags = { 256: 2, 257: 2, 258: 8, 262: 1, 259: 8, 278: 1 };
  expect(pixels(tiff(tags, [strip(u8(1, 2, 3)), zlib(Uint8Array.of(5, 6))]))).toEqual([[0, 0, 0, 0], [0, 0, 0, 0], [5, 5, 5, 255], [6, 6, 6, 255]]);
});

// A JPEG of 16 by 8 pixels in one color plane, with made up contents: nothing here decodes it.
const table = (n: number) => u8(0xff, 0xdb, 0, 3, n);
const jpeg = (rows: number, ...scan: number[]) => big(u8(0xff, 0xd8), table(1), u8(0xff, 0xc0, 0, 11, 8, 0, rows, 0, 16, 1, 1, 0x11, 0), u8(0xff, 0xda, 0, 2), u8(...scan), u8(0xff, 0xd9));

test('strips of JPEG become one that starts afresh at each', () => {
  const media = readTiff(tiff({ 256: 16, 257: 20, 258: 8, 259: 7, 262: 1, 278: 8 }, [jpeg(8, 1, 0xff, 0, 2), jpeg(8, 3), jpeg(4, 4)])) as Media;
  expect(media.type).toBe('image/jpeg');
  expect(readJpeg(media.data)).toMatchObject({ width: 16, height: 20 });
  const parts = [...segments(media.data)];
  expect([...parts.find(({ marker }) => marker === 0xdd)!.body]).toEqual([0, 2]); // two squares to a strip
  const { start } = parts.at(-1)!;
  expect([...media.data.subarray(start + 4)]).toEqual([1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd1, 4, 0xff, 0xd9]);
});

test('tiles of JPEG become a drawing, with the tables all of them share', () => {
  const picture = readTiff(tiff({ 256: 20, 257: 8, 258: 8, 259: 7, 262: 1, 322: 16, 323: 8, 347: big(u8(0xff, 0xd8), table(9), u8(0xff, 0xd9)) }, [jpeg(8, 1), jpeg(8, 2)])) as RawPicture;
  expect(flat(picture.scene).map((item) => item.type === 'image' && item.bounds)).toEqual([{ x: 0, y: 0, width: 16, height: 8 }, { x: 16, y: 0, width: 16, height: 8 }]);
  for (const { data } of Object.values(picture.media)) expect([...segments(data)][0]!.body[0]).toBe(9);
});

test('CMYK in a JPEG is not shown, for it would be a negative', () => {
  expect(() => readTiff(tiff({ 256: 16, 257: 8, 258: [8, 8, 8, 8], 259: 7, 262: 5, 277: 4 }, [jpeg(8, 1)]))).toThrow(RangeError);
});

test('JPEG that holds red, green and blue as they are says so', () => {
  const media = readTiff(tiff({ 256: 16, 257: 8, 258: [8, 8, 8], 259: 7, 262: 2, 277: 3 }, [jpeg(8, 1)])) as Media;
  expect(readJpeg(media.data)!.transform).toBe(0);
});

test('sizes that cannot be are refused before there is memory for them', () => {
  expect(() => readTiff(tiff({ 256: 65535, 257: 65535, 258: 8, 262: 1 }, [strip(u8(1))]))).toThrow(RangeError);
});

test('strips that would unpack to more than there is in a strip, all in one place, and tiles much larger than the picture', () => {
  const packed = zlib(new Uint8Array(3e7).fill(200)), rows = 1000, whole = tiff({ 256: 1, 257: rows, 258: 8, 259: 8, 262: 1, 277: 1, 278: 1 }, [packed, ...Array.from({ length: rows - 1 }, () => new Uint8Array())]);
  // The empty ones begin where the first ends: here all begin where it does.
  const view = new DataView(whole.buffer), end = 8 + packed.length;
  for (let at = whole.length - rows * 8; at < whole.length; at += 4) if (view.getUint32(at, true) === end) view.setUint32(at, 8, true); else if (!view.getUint32(at, true)) view.setUint32(at, packed.length, true);
  const start = performance.now();
  expect(grays(whole).every((gray) => gray === 200)).toBe(true);
  expect(performance.now() - start).toBeLessThan(5000);
  expect(() => readTiff(tiff({ 256: 10_000, 257: 1, 258: 8, 259: 8, 262: 1, 277: 1, 322: 1, 323: 60_000 }, [packed]))).toThrow(RangeError);
});
