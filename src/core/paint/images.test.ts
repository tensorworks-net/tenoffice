import { expect, test } from 'vitest';
import { imagesIn, loadImages } from './images.ts';
import type { Scene } from './scene.ts';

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
