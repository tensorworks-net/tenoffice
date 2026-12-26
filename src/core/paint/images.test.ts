import { expect, test } from 'vitest';
import { encodePng } from '../image/png.ts';
import { decoded, drawnIn, imagesIn, loadImages } from './images.ts';
import type { Item, Scene } from './scene.ts';

const bounds = { x: 0, y: 0, width: 1, height: 1 };

test('the pictures of a scene are found in groups and in patterns', () => {
  const scene: Scene = [
    { type: 'group', items: [{ type: 'image', image: 'a', bounds }] },
    { type: 'path', path: [], fill: { type: 'pattern', width: 1, height: 1, tile: [{ type: 'image', image: 'b', bounds }] } },
    { type: 'image', image: 'a', bounds },
  ];
  expect([...imagesIn(scene)]).toEqual(['a', 'b']);
});

test('a picture that is missing or cannot be decoded is left out', async () => {
  const media = { good: { type: 'image/png', data: Uint8Array.of(1) }, bad: { type: 'image/png', data: Uint8Array.of(2) } };
  const images = await loadImages(media, ['good', 'bad', 'missing'], {
    async decode(data) {
      if (data[0] === 2) throw new Error('damaged');
      return { width: 3, height: 4 } as ImageBitmap;
    },
  });
  expect([...images.keys()]).toEqual(['good']);
  expect(images.get('good')).toMatchObject({ width: 3, height: 4 });
});

test('pictures may be decoded later, when somebody wants their pixels', async () => {
  let count = 0;
  const media = { a: { type: 'image/png', data: encodePng({ width: 3, height: 2, data: new Uint8Array(24) }) } }, decode = async () => { count++; return { width: 3, height: 2 } as OffscreenCanvas; };
  const image = (await loadImages(media, ['a'], { decode, later: true })).get('a')!;
  expect([image.width, image.height, image.source, count]).toEqual([3, 2, undefined, 0]);
  expect([await decoded(image, { decode }), count]).toEqual([{ width: 3, height: 2 }, 1]);
});

test('what is drawn has to be decoded at once', () => {
  const one = (image: string, more = {}): Item => ({ type: 'image', image, bounds: { x: 0, y: 0, width: 1, height: 1 }, ...more });
  const tile: Item = { type: 'path', path: [], fill: { type: 'pattern', tile: [one('tile')], width: 1, height: 1 } };
  expect([...drawnIn([one('plain'), { type: 'group', items: [one('inside')] }, tile, one('gray', { filters: [{ type: 'grayscale' }] }), { type: 'group', items: [one('soft')], effects: [{ type: 'blur', radius: 1 }] }])]).toEqual(['tile', 'gray', 'soft']);
});

test('a picture is only decoded again when it is another one', async () => {
  let decoded = 0;
  const decode = async (): Promise<ImageBitmap> => { decoded++; return { width: 3, height: 4 } as ImageBitmap; }, one = { type: 'image/png', data: Uint8Array.of(1) };
  const [first, again, other] = [await loadImages({ a: one }, ['a'], { decode }), await loadImages({ b: one }, ['b'], { decode }), await loadImages({ a: { ...one } }, ['a'], { decode })];
  expect(again.get('b')).toBe(first.get('a'));
  expect(other.get('a')).not.toBe(first.get('a'));
  expect(decoded).toBe(2);
});

test('a bitmap without the header of a file becomes a PNG', async () => {
  const dib = new Uint8Array(44), view = new DataView(dib.buffer);
  for (const [at, value] of [[0, 40], [4, 1], [8, 1]] as const) view.setUint32(at, value, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, 24, true);
  const images = await loadImages({ a: { type: 'image/bmp', data: dib } }, ['a'], { decode: async (data, type) => ({ width: data[1]!, height: 1, type }) as unknown as ImageBitmap });
  expect(images.get('a')).toMatchObject({ width: 0x50, media: { type: 'image/png' } });
});

test('a photo is shown as it is stored, whichever way the camera was held', async () => {
  const start = [0xff, 0xd8], exif = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0], end = [0xff, 0xda, 0, 2, 7];
  const images = await loadImages({ a: { type: 'image/jpeg', data: Uint8Array.of(...start, ...exif, ...end) } }, ['a'], { decode: async ({ length }) => ({ width: length, height: 1 }) as ImageBitmap });
  expect(images.get('a')?.media.data).toEqual(Uint8Array.of(...start, ...end));
});

test('the profile of a picture stays, but not what else it says about a screen', async () => { // its reds came out pink
  const chunk = (type: string, ...body: number[]): number[] => [0, 0, 0, body.length, ...Buffer.from(type), ...body, 0, 0, 0, 0];
  const start = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', 0, 0, 0, 1), ...chunk('iCCP', 80, 0, 0, 1)], end = [...chunk('IDAT', 7), ...chunk('gAMA', 9), ...chunk('IEND')];
  const png = Uint8Array.of(...start, ...chunk('gAMA', 0, 0, 0xd9, 3), ...chunk('cHRM', 1), ...end);
  const images = await loadImages({ a: { type: 'image/png', data: png } }, ['a'], { decode: async ({ length }) => ({ width: length, height: 1 }) as ImageBitmap });
  expect(images.get('a')?.media.data).toEqual(Uint8Array.of(...start, ...end));
});

test('a PNG whose last bytes are missing gets them, or else WebKit would not show it', async () => {
  const png = encodePng({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) });
  for (const missing of [4, 12]) {
    const images = await loadImages({ a: { type: 'image/png', data: png.slice(0, -missing) } }, ['a'], { decode: async ({ length }) => ({ width: length, height: 1 }) as ImageBitmap });
    expect(images.get('a')?.media.data).toEqual(png);
  }
});

test('an SVG without a size gets that of its view box', async () => {
  const load = async (attributes: string): Promise<string> => {
    const data = new TextEncoder().encode(`<?xml version="1.0"?><svg id="é"${attributes}><path/></svg>`);
    const images = await loadImages({ a: { type: 'image/svg+xml', data } }, ['a'], { decode: async () => ({ width: 1, height: 1 }) as ImageBitmap });
    return new TextDecoder().decode(images.get('a')?.media.data);
  };
  expect(await load(' viewBox="0 0 96 48"')).toBe('<?xml version="1.0"?><svg width="96" height="48" id="é" viewBox="0 0 96 48"><path/></svg>');
  expect(await load(' width="5" height="6"')).toBe('<?xml version="1.0"?><svg id="é" width="5" height="6"><path/></svg>');
});

test('a picture that says it has billions of pixels is not even tried', async () => {
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 1, 0, 0, 0, 0, 0, 0, 0, 0);
  let tried = 0;
  const images = await loadImages({ a: { type: 'image/png', data: png } }, ['a'], { decode: async () => { tried++; return { width: 60_000, height: 60_000 } as ImageBitmap; } });
  expect([images.size, tried]).toEqual([0, 0]);
});
