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
  const images = await loadImages(media, ['good', 'bad', 'missing'], async (data) => {
    if (data[0] === 2) throw new Error('damaged');
    return { width: 3, height: 4 } as ImageBitmap;
  });
  expect([...images.keys()]).toEqual(['good']);
  expect(images.get('good')).toMatchObject({ width: 3, height: 4 });
});
