import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { type Page, solid } from './scene.ts';
import { showPage } from './show.ts';

const canvasOf = (): { canvas: HTMLCanvasElement; calls: string[] } => {
  const calls: string[] = [];
  const context = new Proxy({}, {
    get: (_, name) => (name === 'getTransform' ? () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) : (...values: unknown[]) => { calls.push(`${String(name)} ${values.join()}`); }),
    set: () => true,
  });
  return { canvas: { width: 300, height: 150, style: {}, getContext: () => context } as unknown as HTMLCanvasElement, calls };
};
const page = (width: number, height: number, scene: Page['scene'] = []): Page => ({ width, height, scene });

test('the canvas has the pixels of the screen and the size of the page', async () => {
  const { canvas, calls } = canvasOf();
  await showPage(canvas, page(600, 800), { scale: 1, density: 2 });
  expect([canvas.width, canvas.height, canvas.style.width, canvas.style.height]).toEqual([1200, 1600, '600px', '800px']);
  expect(calls.slice(0, 3)).toEqual(['reset ', 'fillRect 0,0,1200,1600', 'scale 2,2']);
});

test('a page that would need more pixels than a canvas may have is less sharp', async () => {
  const { canvas } = canvasOf();
  await showPage(canvas, page(1000, 1000), { scale: 8, density: 2 });
  expect([canvas.width, canvas.style.width]).toEqual([4096, '8000px']);
});

test('what was asked for last is what is shown, also if an earlier page has pictures to wait for', async () => {
  const { canvas, calls } = canvasOf(), image = { type: 'image', x: 0, y: 0, width: 5, height: 5, media: 'gone' } as unknown as Page['scene'][number];
  const first = showPage(canvas, page(10, 10, [image]), { density: 1, scale: 1 });
  await showPage(canvas, page(20, 20), { density: 1, scale: 1 });
  await first;
  expect(calls.filter((call) => call.startsWith('fillRect'))).toEqual(['fillRect 0,0,20,20']);
});

test('thin lines are full pixels in a page to work on, and pale in a small one, as they are thin', async () => {
  const line = page(100, 100, [{ type: 'path', path: [['M', 0, 0], ['L', 100, 50]], stroke: { paint: solid([0, 0, 0, 1]), width: 0.1 } }]);
  const inkAt = async (scale: number): Promise<number> => {
    const canvas = createCanvas(1, 1) as unknown as HTMLCanvasElement;
    await showPage(canvas, line, { scale, density: 1, paper: '' });
    const { data } = canvas.getContext('2d')!.getImageData(canvas.width / 2, 0, 1, canvas.height);
    return data.reduce((sum, value) => sum + value, 0) / 255;
  };
  expect(await inkAt(1)).toBeGreaterThan(0.9);
  expect(await inkAt(0.4)).toBeLessThan(0.1);
});
