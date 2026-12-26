import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { random } from '../../edit/testing.ts';
import { paint } from '../canvas.ts';
import { type Item, rectPath, type Scene, solid } from '../scene.ts';
import type { NewCanvas } from './layer.ts';
import type { Context, Painter } from './painter.ts';
import { paintAfter, type Shown } from './still.ts';

const newCanvas: NewCanvas = (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas;
const box = (x: number, y: number, green = 0, opacity = 1): Item => ({ type: 'group', items: [{ type: 'path', path: rectPath({ x, y, width: 12.5, height: 9 }), fill: solid([200, green, 40, opacity]) }] });
const painterOf = (): Painter => ({ context: createCanvas(60, 40).getContext('2d') as unknown as Context, visible: { x: 0, y: 0, width: 60, height: 40 }, createCanvas: newCanvas });
const pixels = ({ context }: Painter): Uint8ClampedArray => context.getImageData(0, 0, 60, 40).data;

// Shows one scene after the other, and gives how many items were drawn for the last.
function show(...scenes: readonly Scene[]) {
  let shown: Shown | undefined, drawn = 0, painter = painterOf();
  for (const scene of scenes) {
    drawn = 0;
    painter = painterOf();
    shown = paintAfter(painter, scene, shown, (inner, items) => { drawn += items.length; paint(inner, items); }, 0);
  }
  return { drawn, painter };
}
const directly = (scene: Scene): Uint8ClampedArray => { const painter = painterOf(); paint(painter, scene); return pixels(painter); };

test('what stays is drawn once, below the change and above it', () => {
  const below = [box(0, 0), box(5, 5, 90)], above = [box(20, 10, 180), box(25, 12)];
  const scenes = [0, 1, 2, 3, 4].map((x) => [...below, box(10 + x, 8, 250), ...above]);
  expect(show(...scenes.slice(0, 2)).drawn).toBe(5);
  const { drawn, painter } = show(...scenes);
  expect([drawn, pixels(painter)]).toEqual([1, directly(scenes[4]!)]);
});

test('what blends with what is behind it is never by itself, nor are films', () => {
  const blended: Item = { type: 'group', blend: 'multiply', items: [box(3, 3, 200)] }, below = [box(0, 0), box(0, 9)], above = box(8, 8);
  const scenes = [0, 1, 2, 3].map((x) => [...below, box(x, 20), blended, above]);
  const { drawn, painter } = show(...scenes);
  expect([drawn, pixels(painter)]).toEqual([2, directly(scenes[3]!)]);
});

test('whatever changes, it looks as if all had been drawn anew', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const dice = random(seed), one = (): Item => box(dice(50), dice(30), dice(250), dice(3) ? 1 : 0.5);
    let scene: Scene = Array.from({ length: 12 }, one);
    const scenes = [scene];
    for (let i = 0; i < 8; i++) {
      const at = dice(scene.length), [from, more] = [dice(4), dice(3)];
      scene = from === 0 ? scene.toSpliced(at, more, one()) : from === 1 ? [...scene.slice(at), ...scene.slice(0, at)] : scene.with(i % 4, one());
      scenes.push(scene);
    }
    const { painter } = show(...scenes), [is, expected] = [pixels(painter), directly(scene)];
    expect(is.reduce((most, value, i) => Math.max(most, Math.abs(value - expected[i]!)), 0), `seed ${seed}`).toBeLessThanOrEqual(3); // rounded once more where it is half transparent
  }
});
