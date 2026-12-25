import { expect, test } from 'vitest';
import { readJpeg, segments, withoutContradiction } from './jpeg.ts';
import { big, u16, u8, type Part } from './testing.ts';

const segment = (marker: number, ...parts: Part[]): Uint8Array => {
  const body = big(...parts);
  return big(u8(0xff, marker), u16(body.length + 2), body);
};
const frame = (marker: number, components: number): Uint8Array => segment(marker, u8(8), u16(20, 30), u8(components), new Uint8Array(components * 3));
const jpeg = (...parts: Part[]): Uint8Array => big(u8(0xff, 0xd8), ...parts, segment(0xda, u8(0)), u8(0xff, 0xd9));

test('the frame says how large it is, and of what', () => {
  expect(readJpeg(jpeg(segment(0xc4, u8(1, 2, 3)), frame(0xc0, 3)))).toMatchObject({ width: 30, height: 20, depth: 8, components: 3, progressive: false, inverted: false });
  expect(readJpeg(jpeg(frame(0xc2, 1)))).toMatchObject({ components: 1, progressive: true });
});

test('inks are upside down if Adobe wrote them', () => {
  const adobe = segment(0xee, 'Adobe', u16(100, 0, 0), u8(2));
  expect(readJpeg(jpeg(adobe, frame(0xc0, 4)))).toMatchObject({ transform: 2, inverted: true });
  expect(readJpeg(jpeg(frame(0xc0, 4)))).toMatchObject({ transform: undefined, inverted: false });
});

test('what is JFIF is not RGB, whatever Adobe says', () => {
  const adobe = segment(0xee, 'Adobe', u16(100, 0, 0), u8(0)), jfif = segment(0xe0, 'JFIF\0', u8(1, 1, 0), u16(1, 1), u8(0, 0));
  const plain = jpeg(jfif, frame(0xc0, 3)), rgb = jpeg(adobe, frame(0xc0, 3)), inks = jpeg(jfif, adobe, frame(0xc0, 4));
  expect(withoutContradiction(jpeg(jfif, adobe, frame(0xc0, 3)))).toEqual(plain);
  for (const file of [plain, rgb, inks]) expect(withoutContradiction(file)).toBe(file);
});

test('the resolution, in inches or centimeters', () => {
  const jfif = (unit: number) => segment(0xe0, 'JFIF\0', u8(1, 1, unit), u16(100, 50), u8(0, 0));
  expect(readJpeg(jpeg(jfif(1), frame(0xc0, 3)))!.dpi).toEqual([100, 50]);
  expect(readJpeg(jpeg(jfif(2), frame(0xc0, 3)))!.dpi).toEqual([254, 127]);
  expect(readJpeg(jpeg(jfif(0), frame(0xc0, 3)))!.dpi).toBeUndefined();
});

test('which side is up is in the EXIF data', () => {
  const exif = segment(0xe1, 'Exif\0\0MM', u16(42), u8(0, 0, 0, 8), u16(1, 0x112, 3, 0, 1, 6, 0, 0, 0));
  expect(readJpeg(jpeg(exif, frame(0xc0, 3)))!.orientation).toBe(6);
});

test('padding is passed over, and what is cut short ends', () => {
  expect(readJpeg(jpeg(u8(0xff, 0xff, 0xff), frame(0xc0, 3).subarray(1)))).toMatchObject({ width: 30 });
  expect(readJpeg(big(u8(0xff, 0xd8), frame(0xc0, 3).subarray(0, 6)))).toBeUndefined();
  expect([...segments(jpeg(frame(0xc0, 3)))].map(({ marker }) => marker)).toEqual([0xc0, 0xda]);
});
