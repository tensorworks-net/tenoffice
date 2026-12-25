import { expect, test } from 'vitest';
import { fixedFonts } from '../fonts/fixed-fonts.ts';
import { toDisplayable } from './displayable.ts';
import { decodePng, encodePng } from './png.ts';
import type { Picture } from './recorder.ts';
import { dib, emf, little, u16, u32, u8, wmf } from './testing.ts';

const media = (data: Uint8Array, type = '') => ({ type, data });
const pixels = async (data: Uint8Array): Promise<number[]> => [...decodePng((await toDisplayable(media(data)) as { data: Uint8Array }).data).data];
const RED = [255, 0, 0, 255];

test('what browsers show stays as it is, under the type it really has', async () => {
  const png = media(encodePng({ width: 1, height: 1, data: Uint8Array.from(RED) }), 'image/png');
  expect(await toDisplayable(png)).toBe(png);
  expect(await toDisplayable({ ...png, type: 'image/x-wmf' })).toEqual(png);
});

test('pixels of other kinds become a PNG', async () => {
  const tiff = little('II', u16(42), u32(8), u16(6), u16(256, 3), u32(1, 1), u16(257, 3), u32(1, 1), u16(258, 3), u32(1, 8), u16(262, 3), u32(1, 1), u16(273, 4), u32(1, 86), u16(279, 4), u32(1, 1), u32(0), u8(9));
  expect(await pixels(tiff)).toEqual([9, 9, 9, 255]);
  expect(await pixels(dib(1, 1, 24, [], [0, 0, 255, 0]))).toEqual(RED);
});

test('metafiles become drawings, for which there have to be fonts', async () => {
  for (const data of [emf(), wmf()]) {
    expect(await toDisplayable(media(data), fixedFonts())).toMatchObject({ scene: [] });
    expect(await toDisplayable(media(data))).toBeUndefined();
  }
});

test('large pictures are compressed bit by bit, and those in drawings only once', async () => {
  const SIZE = 300, noise = Array.from({ length: SIZE * SIZE * 3 }, (_, i) => (i * i) >> 5 & 255), bits = dib(SIZE, SIZE, 24, [], noise);
  const shown = await pixels(bits);
  expect([shown.length, ...shown.slice(0, 4)]).toEqual([SIZE * SIZE * 4, ...[2, 1, 0].map((i) => noise[(SIZE - 1) * SIZE * 3 + i]), 255]);
  const draw = [81, u32(0, 0, 0, 0, 0, 0, 0, 0, SIZE, SIZE, 80, 40, 120, bits.length - 40, 0, 0xcc0020, 50, 50), bits] as const;
  const picture = await toDisplayable(media(emf(draw, draw)), fixedFonts());
  expect(picture).toHaveProperty('scene.length', 2);
  expect(Object.values((picture as Picture).media).map(({ type, data }) => [type, [...decodePng(data).data].join() === shown.join()])).toEqual([['image/png', true]]);
});

test('EPS is shown by its preview, if it has one', async () => {
  const preview = wmf(), postscript = '%!PS-Adobe-3.0 EPSF-3.0';
  const withPreview = little(u32(0xc6d3d0c5, 30, postscript.length, 30 + postscript.length, preview.length, 0, 0), u16(0xffff), postscript, preview);
  expect(await toDisplayable(media(withPreview), fixedFonts())).toHaveProperty('scene');
  expect(await toDisplayable(media(little(postscript)), fixedFonts())).toBeUndefined();
  expect(await pixels(little(`${postscript}\n%%BeginPreview: 4 1 1 1\n% 50\n%%EndPreview`))).toEqual([255, 0, 255, 0].flatMap((v) => [v, v, v, 255]));
});

test('what is too damaged to show is nothing', async () => {
  expect(await toDisplayable(media(little('II', u16(42), u32(9999))))).toBeUndefined();
});
