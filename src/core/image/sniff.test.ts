import { expect, test } from 'vitest';
import { encodePng } from './png.ts';
import { naturalSize, sniff } from './sniff.ts';
import { big, dib, emf, little, u16, u32, u8, wmf } from './testing.ts';

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const exif = big('Exif\0\0', 'MM', u16(42), u32(8), u16(1), u16(0x112, 3), u32(1), u16(6, 0), u32(0));
const jpeg = big(u8(0xff, 0xd8, 0xff, 0xe0, 0, 16), 'JFIF\0', u8(1, 1, 1), u16(300, 150), u8(0, 0), u8(0xff, 0xe1), u16(exif.length + 2), exif,
  u8(0xff, 0xc2, 0, 11, 8), u16(40, 70), u8(3, 1, 0x22, 0), u8(0xff, 0xda, 0, 2));

test('the kind and size of each sort of picture', () => {
  const known: [Uint8Array, string, number, number][] = [
    [encodePng({ width: 3, height: 2, data: new Uint8Array(24) }), 'image/png', 3, 2],
    [jpeg, 'image/jpeg', 70, 40],
    [little('GIF89a', u16(9, 8)), 'image/gif', 9, 8],
    [little('RIFF', u32(0), 'WEBPVP8X', u32(10), u32(0), u8(99, 0, 0, 49, 0, 0)), 'image/webp', 100, 50],
    [little('II', u16(42), u32(8), u16(2), u16(256, 3), u32(1, 12), u16(257, 3), u32(1, 7)), 'image/tiff', 12, 7],
    [little(u8(0x49, 0x49, 0xbc, 1), u32(8), u16(2), u16(0xbc80, 4), u32(1, 12), u16(0xbc81, 4), u32(1, 7)), 'image/vnd.ms-photo', 12, 7],
    [big(u32(16), 'ftypavif', u32(0), u32(20), 'ispe', u32(0, 64, 32)), 'image/avif', 64, 32],
    [big(u32(16), 'ftypheic', u32(0), u32(20), 'ispe', u32(0, 64, 32)), 'image/heic', 64, 32],
    [little(u16(0, 1, 2), u8(16, 16), new Uint8Array(14), u8(0, 0), new Uint8Array(14)), 'image/x-icon', 256, 256],
    [little(u8(10, 5, 1, 8), u16(0, 0, 9, 4, 72, 72), new Uint8Array(120)), 'image/x-pcx', 10, 5],
    [little(u8(0, 0, 2), new Uint8Array(9), u16(6, 5), u8(24, 0)), 'image/x-tga', 6, 5],
    [dib(4, 2, 24, [], [0]), 'image/bmp', 4, 2],
    [little('BM', u32(0, 0, 54), dib(4, -2, 24, [], [0])), 'image/bmp', 4, 2],
    [big(new Uint8Array(512), u16(0, 0, 0, 72, 144), u16(0x11, 0x2ff), u16(0)), 'image/x-pict', 192, 96],
    [text('%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 72 36\n'), 'image/x-eps', 96, 48],
  ];
  for (const [data, type, width, height] of known) expect(sniff(data), type).toMatchObject({ type, width, height });
});

test('metafiles are as large as their header says, in pixels of the screen', () => {
  expect(sniff(emf())).toMatchObject({ type: 'image/x-emf', vector: true, width: expect.closeTo(133.35, 1) });
  expect(sniff(wmf())).toMatchObject({ type: 'image/x-wmf', vector: true, width: expect.closeTo(133.33, 1) });
});

test('a photo on its side is as large as it stands upright, at its resolution', () => {
  const info = sniff(jpeg)!;
  expect(info).toMatchObject({ dpi: [300, 150], orientation: 6 });
  expect(naturalSize(info)).toEqual({ width: 40 * 72 / 150, height: 70 * 72 / 300 });
});

test('SVG tells its size in lengths, in a view box, or in one of them', () => {
  const size = (attributes: string) => sniff(text(`<?xml version="1.0"?>\n<!-- a > b -->\n<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>`));
  expect(size('width="1in" height="48"')).toMatchObject({ type: 'image/svg+xml', width: 96, height: 48 });
  expect(size('viewBox="0 0 40 20"')).toMatchObject({ width: 40, height: 20 });
  expect(size('viewBox="0 0 40 20" width="100"')).toMatchObject({ width: 100, height: 50 });
  expect(sniff(text('<html><svg width="3"/></html>'))).toBeUndefined();
});

test('what is cut short still has a type, and other files have none', () => {
  expect(sniff(little('GIF89a'))).toEqual({ type: 'image/gif', width: 0, height: 0 });
  expect(sniff(text('PK\u0003\u0004 and so on'))).toBeUndefined();
  expect(sniff(new Uint8Array())).toBeUndefined();
});
