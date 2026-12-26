import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { encodeJpeg } from './jpeg-writer.ts';
import { readJpeg } from './jpeg.ts';
import type { Raster } from './raster.ts';

// Waves of color, with an edge in it.
const photo = (width: number, height: number): Raster => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) {
    data.set([128 + 100 * Math.sin(x / 9), 128 + 100 * Math.sin(y / 7), x > width / 2 ? 200 : 40, 255], at);
  }
  return { width, height, data };
};

async function decoded(data: Uint8Array): Promise<Uint8ClampedArray> {
  const image = await loadImage(Buffer.from(data)), context = createCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}
const distance = (a: ArrayLike<number>, b: ArrayLike<number>): number => Math.sqrt(Array.from(a, (value, i) => (value - b[i]!) ** 2).reduce((x, y) => x + y) / a.length);

test('a photo looks the same, the more so the better the quality is', async () => {
  const raster = photo(61, 43), at = async (quality: number) => distance(raster.data, await decoded(encodeJpeg(raster, { quality })));
  expect(await at(1)).toBeLessThan(1);
  expect(await at(0.93)).toBeLessThan(3);
  expect(await at(0.5)).toBeLessThan(12);
  expect(encodeJpeg(raster, { quality: 0.5 }).length).toBeLessThan(encodeJpeg(raster, { quality: 0.9 }).length);
});

test('it says how large it is and how dense', () => {
  expect(readJpeg(encodeJpeg(photo(17, 5), { density: 300 }))).toMatchObject({ width: 17, height: 5, components: 3, depth: 8, dpi: [300, 300] });
  expect(readJpeg(encodeJpeg(photo(1, 1)))?.dpi).toBeUndefined();
});

test('what is transparent is white', async () => {
  const [r, g, b] = await decoded(encodeJpeg({ width: 1, height: 1, data: new Uint8Array(4) }));
  expect([r, g, b]).toEqual([255, 255, 255]);
});

test('noise of all kinds comes back', async () => { // it takes all codes there are
  const data = new Uint8Array(256 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : (Math.imul(i, 2654435761) >>> 24) ** 2 / 255));
  expect(distance(data, await decoded(encodeJpeg({ width: 256, height: 64, data }, { quality: 1 })))).toBeLessThan(1.5);
});
