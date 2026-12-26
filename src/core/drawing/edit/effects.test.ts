import { expect, test } from 'vitest';
import type { Media } from '../../document/document.ts';
import { applyAll, type Edit } from '../../document/op.ts';
import { decodeJxr } from '../../image/jxr/index.ts';
import { decodePng, encodePng } from '../../image/png.ts';
import { withDensity } from '../../image/density.ts';
import type { Drawing, ImageFill, Picture } from '../model.ts';
import { changeEffects, colorAt, resetPictures, type EffectChange } from './effects.ts';
import { ARTISTIC, BRIGHTNESSES, RECOLORS, SATURATIONS, SHARPNESSES, TEMPERATURES } from './gallery/index.ts';
import { recolorPicture, setTransparentColor } from './picture.ts';
import { sizeOf } from './media.ts';

const png = (width: number, height: number, at: (x: number) => readonly number[]): Media => ({
  type: 'image/png', name: 'hill.png', data: withDensity(encodePng({ width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => [...at((i >> 2) % width), 255][i & 3]!) }), 192),
});
interface Page { readonly media: Readonly<Record<string, Media>>; readonly shapes: readonly Drawing[] }
const page = (image: Partial<ImageFill> = {}): Page => ({
  media: { a: png(32, 16, (x) => [x * 4, 100, 60]) }, shapes: [{ type: 'picture', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, image: { type: 'image', media: 'a', ...image } }],
});
const first = { drawings: [{ path: ['shapes', 0] }] };
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const changed = async (document: Page, change: EffectChange | null): Promise<Page> => after(document, (await changeEffects(document, first, change))(document));
const imageOf = ({ shapes }: Page, i = 0): ImageFill => (shapes[i] as Picture).image;
const pixel = ({ media }: Page, id: string | undefined, x = 10): number[] => [...decodePng(media[id!]!.data).data.subarray(4 * x, 4 * x + 3)];

test('what is computed into a picture is written down, with the picture as it was', async () => {
  const made = await changed(page(), { light: { brightness: 0.4, contrast: 0 } }), { media, layer } = imageOf(made);
  expect(pixel(made, media)[1]).toBeGreaterThan(170);
  expect(layer).toEqual({ media: expect.any(String), effects: [{ type: 'light', brightness: 0.4, contrast: 0 }] });
  const original = made.media[layer!.media!]!;
  expect(original.type).toBe('image/vnd.ms-photo');
  expect(Math.abs(decodeJxr(original.data)!.data[41]! - 100)).toBeLessThan(5);
  // Its name and how large it is meant to be stay.
  expect(made.media[media!]).toMatchObject({ type: 'image/png', name: 'hill.png' });
  for (const one of [made.media[media!], original]) expect(sizeOf(one)!.width).toBeCloseTo(12, 1);
});

test('each kind of effect is there once, in the order of Office, computed from the picture as it was', async () => {
  let now = await changed(page(), { light: { brightness: 0.2, contrast: 0 } });
  const { layer: { media: original } = {} } = imageOf(now);
  now = await changed(now, { saturation: { amount: 0 } });
  now = await changed(now, { light: { brightness: -0.4, contrast: 0.2 }, artistic: { name: 'artisticBlur', amount: 2 }, sharpness: { amount: 0.25 } });
  expect(imageOf(now).layer!.effects.map(({ type }) => type)).toEqual(['artistic', 'sharpness', 'saturation', 'light']);
  expect(imageOf(now).layer!.media).toBe(original);
  const [red, green, blue] = pixel(now, imageOf(now).media);
  expect(red).toBe(green);
  expect(blue).toBe(green);
});

test('without effects that do anything, the picture is again what it was', async () => {
  const bright = await changed(page(), { light: { brightness: 0.4, contrast: 0 }, sharpness: { amount: 0 } });
  for (const change of [{ light: { brightness: 0, contrast: 0 } }, { light: null }, null]) {
    const back = await changed(bright, change), { layer, media } = imageOf(back);
    expect(layer).toBeUndefined();
    pixel(back, media).forEach((value, i) => expect(Math.abs(value - [40, 100, 60][i]!)).toBeLessThan(5));
  }
  expect((await changeEffects(page(), first, { sharpness: { amount: 0 } }))(page()).ops).toEqual([]);
  expect((await changeEffects(page(), first, null))(page()).ops).toEqual([]);
});

test('a picture that was replaced meanwhile stays as it is', async () => {
  const command = await changeEffects(page(), first, { saturation: { amount: 0 } });
  expect(command(page({ media: 'b' })).ops).toEqual([]);
  expect(command(page({ crop: { left: 0.5, top: 0, right: 0, bottom: 0 } })).ops).not.toEqual([]);
});

test('the background goes, and what stays says where it is', async () => {
  const document = { ...page(), media: { a: png(32, 16, (x) => (x > 8 && x < 20 ? [200, 30, 30] : [240, 240, 240])) } }, cut = await changed(document, { background: {} });
  const [effect] = imageOf(cut).layer!.effects;
  expect(effect).toMatchObject({ type: 'background', box: { top: 0, bottom: 0 } });
  expect((effect as { box: { left: number } }).box.left * 32).toBeCloseTo(9, 0);
  const alpha = (document: Page, x: number): number => decodePng(document.media[imageOf(document).media!]!.data).data[4 * x + 3]!;
  expect([alpha(cut, 1), alpha(cut, 14)]).toEqual([0, 255]);
  // What was cut out stays cut out, whatever is done then; and a picture without such a background as it is.
  expect([alpha(await changed(cut, { saturation: { amount: 0 } }), 1), alpha(await changed(cut, { background: null, saturation: { amount: 0 } }), 1)]).toEqual([0, 255]);
  expect((await changeEffects(page(), first, { background: {} }))(page()).ops).toEqual([]);
});

test('a picture that fills a shape has them too, and drawings have none', async () => {
  const filled = { ...page(), shapes: [{ type: 'shape', id: '1', frame: { x: 0, y: 0, width: 9, height: 9 }, fill: { type: 'image', media: 'a' } }] } satisfies Page;
  expect((await changed(filled, { saturation: { amount: 0 } })).shapes[0]).toMatchObject({ fill: { layer: { effects: [{ type: 'saturation', amount: 0 }] } } });
  const drawn = { ...page(), media: { a: { type: 'image/svg+xml', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>') } } };
  expect((await changeEffects(drawn, first, { saturation: { amount: 0 } }))(drawn).ops).toEqual([]);
});

test('reset, a picture has nothing of all that', async () => {
  const document = await changed(page({ opacity: 0.5, crop: { left: 0.5, top: 0, right: 0, bottom: 0 } }), { artistic: { name: 'artisticCutout' } });
  const back = after(document, (await resetPictures(document, first, { size: true }))(document));
  expect(imageOf(back)).toEqual({ type: 'image', media: expect.any(String) });
  expect(back.shapes[0]!.frame!.width).toBeCloseTo(12, 1);
});

test('other colors leave a transparent one as it is', async () => {
  const document = page(), color = await colorAt(document, document.shapes[0] as Picture, [0.99, 0]);
  expect(color).toBe('7C643C');
  const clear = after(document, setTransparentColor(document, first, color)), gray = after(clear, recolorPicture(clear, first, RECOLORS[1]!.changes));
  expect(imageOf(gray).changes!.map(({ type }) => type)).toEqual(['recolor', 'grayscale']);
  expect(imageOf(after(gray, recolorPicture(gray, first, []))).changes).toHaveLength(1);
  expect(imageOf(after(clear, setTransparentColor(clear, first, undefined))).changes).toBeUndefined();
});

test('the galleries are whole', () => {
  const all = { ARTISTIC, BRIGHTNESSES, RECOLORS, SATURATIONS, SHARPNESSES, TEMPERATURES };
  expect(Object.entries(all).map(([name, choices]) => [name, new Set(choices.map((choice) => choice.name)).size, choices.length])).toEqual(
    [['ARTISTIC', 23, 23], ['BRIGHTNESSES', 25, 25], ['RECOLORS', 21, 21], ['SATURATIONS', 7, 7], ['SHARPNESSES', 5, 5], ['TEMPERATURES', 7, 7]]);
});
