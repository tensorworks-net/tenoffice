import { createCanvas } from '@napi-rs/canvas';
import { expect, test, vi } from 'vitest';
import { type Item, type Page, rectPath, solid, translation } from './scene.ts';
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

test('zooming a letter page never rounds the canvas past its pixel limit', async () => {
  const { canvas } = canvasOf();
  await showPage(canvas, page(612, 792), { scale: 4, density: 3 });
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(1 << 24);
  expect(canvas.width).toBeGreaterThanOrEqual(3600);
  expect(canvas.style.width).toBe('2448px');
});

test('a long page fits on each side even while the canvas changes orientation', async () => {
  const { canvas } = canvasOf(), sizes: number[] = [];
  let width = 300, height = 150;
  Object.defineProperties(canvas, {
    width: { get: () => width, set: (n: number) => { width = n; sizes.push(n * height); } },
    height: { get: () => height, set: (n: number) => { height = n; sizes.push(n * width); } },
  });
  for (const paper of [page(500, 20_000), page(20_000, 500), page(500, 20_000)]) {
    await showPage(canvas, paper, { scale: 1, density: 1 });
    expect(Math.max(canvas.width, canvas.height)).toBe(16_384);
    expect(Math.min(canvas.width, canvas.height)).toBe(409);
  }
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1 << 24);
});

test('what was asked for last is what is shown, also if an earlier page has pictures to wait for', async () => {
  const { canvas, calls } = canvasOf(), image = { type: 'image', bounds: { x: 0, y: 0, width: 5, height: 5 }, image: 'gone' } as const;
  const first = showPage(canvas, page(10, 10, [image]), { density: 1, scale: 1 });
  await showPage(canvas, page(20, 20), { density: 1, scale: 1 });
  await first;
  expect(calls.filter((call) => call.startsWith('fillRect'))).toEqual(['fillRect 0,0,20,20']);
});

test('a restored canvas draws the most recent page once each time', async () => {
  const { canvas, calls } = canvasOf(), surface = Object.assign(new EventTarget(), canvas);
  await showPage(surface, page(100, 200), { density: 1, scale: 1 });
  await showPage(surface, page(40, 30), { density: 2, scale: 1 });
  calls.length = 0;
  surface.dispatchEvent(new Event('contextrestored'));
  surface.dispatchEvent(new Event('contextrestored'));
  expect(calls.filter((call) => call.startsWith('fillRect'))).toEqual(['fillRect 0,0,80,60', 'fillRect 0,0,80,60']);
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

test('what is drawn in haste, beside its place by a part of a pixel, is put right when nothing follows', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('OffscreenCanvas', function (width: number, height: number) { return createCanvas(width, height); });
  try {
    const many = Array.from({ length: 300 }, (_, i): Item => ({ type: 'group', items: [{ type: 'path', path: rectPath({ x: i % 40, y: i % 37, width: 9, height: 9 }), fill: solid([i % 256, 0, 0, 1]) }] }));
    const at = (x: number): Page => page(60, 60, many.map((item) => ({ ...item, transform: translation(x, 0) }) as Item)), canvas = createCanvas(1, 1) as unknown as HTMLCanvasElement, options = { scale: 1, density: 1 };
    const pixels = (shown: HTMLCanvasElement): number[] => [...shown.getContext('2d')!.getImageData(0, 0, 60, 60).data];
    const fresh = async (x: number): Promise<number[]> => { const other = createCanvas(1, 1) as unknown as HTMLCanvasElement; await showPage(other, at(x), options); return pixels(other); };
    const now = vi.spyOn(performance, 'now');
    let time = 0;
    now.mockImplementation(() => (time += 10));  // so slow a computer
    for (const x of [0, 1, 2, 5, 9.5]) await showPage(canvas, at(x), options);
    const hasty = pixels(canvas);
    await vi.advanceTimersByTimeAsync(1000);
    const [exact, rested, wanted] = [await fresh(9.5), pixels(canvas), await fresh(10)], far = (one: number[], other: number[]): number => Math.max(...one.map((value, i) => Math.abs(value - other[i]!)));
    expect([far(hasty, wanted) < 4, far(rested, exact) < 4, far(hasty, exact) < 4]).toEqual([true, true, false]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
