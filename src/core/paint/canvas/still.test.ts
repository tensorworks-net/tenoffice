import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { random } from '../../edit/testing.ts';
import { paint } from '../canvas.ts';
import { IDENTITY, type Item, rectPath, type Scene, solid } from '../scene.ts';
import type { NewCanvas } from './layer.ts';
import type { Context, Painter } from './painter.ts';
import { paintAfter, type Shown } from './still.ts';

const newCanvas: NewCanvas = (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas;
const box = (x: number, y: number, green = 0, opacity = 1): Item => ({ type: 'group', items: [{ type: 'path', path: rectPath({ x, y, width: 12.5, height: 9 }), fill: solid([200, green, 40, opacity]) }] });
const painterOf = (): Painter => {
  const context = createCanvas(60, 40).getContext('2d') as unknown as Context;
  return { context, visible: { x: 0, y: 0, width: 60, height: 40 }, createCanvas: newCanvas, page: context.canvas, base: IDENTITY };
};
const pixels = ({ context }: Painter): Uint8ClampedArray => context.getImageData(0, 0, 60, 40).data;

// Shows one scene after the other, and gives how many shapes were drawn for the last.
const shapesIn = (scene: Scene): number => scene.reduce((sum, item) => sum + (item.type === 'group' ? shapesIn(item.items) : 1), 0);
function show(...scenes: readonly Scene[]) {
  let shown: Shown | undefined, drawn = 0, painter = painterOf();
  for (const scene of scenes) {
    drawn = 0;
    painter = painterOf();
    shown = paintAfter(painter, scene, shown, (inner, items, inside) => { if (!inside) drawn += shapesIn(items); paint(inner, items, inside); }, 0);
  }
  return { drawn, painter };
}
const directly = (scene: Scene): Uint8ClampedArray => { const painter = painterOf(); paint(painter, scene); return pixels(painter); };

const difference = (is: Uint8ClampedArray, expected: Uint8ClampedArray): number => is.reduce((most, value, i) => Math.max(most, Math.abs(value - expected[i]!)), 0);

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

test('so it is in a group of which only a part changes, as in a table where one cell is written in', () => {
  const cell = (x: number, y: number, says: Scene, id: string): Item => ({ type: 'group', items: says, tag: { role: 'TD', id }, transform: [1, 0, 0, 1, x, y] });
  const others = Array.from({ length: 9 }, (_, i) => [box(0, 0, i * 25)]), table = (turn: number): Item => ({
    type: 'group', transform: [1, 0, 0, 1, 2, 3], clip: rectPath({ x: 0, y: 0, width: 50, height: 30 }), tag: { role: 'Table', id: `t${turn}` },
    items: Array.from({ length: 3 }, (_, row): Item => ({ type: 'group', items: [0, 1, 2].map((column) => cell(column * 14, row * 10, row === 1 && column === 1 ? [box(1, 1, turn)] : others[row * 3 + column]!, `t${turn}.${row}.${column}`)) })),
  });
  const written = [0, 40, 80, 120, 160, 200, 240].map((turn) => [box(0, 30), table(turn), box(40, 28)]), last = show(...written);
  expect(last.drawn).toBe(1);              // and not one in the other cells
  expect(pixels(last.painter)).toEqual(directly(written.at(-1)!));
});

test('whatever changes, it looks as if all had been drawn anew', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const dice = random(seed), one = (): Item => box(dice(50), dice(30), dice(250), dice(3) ? 1 : 0.5);
    const many = (): Item => ({ type: 'group', items: Array.from({ length: 6 }, one), ...(dice(2) && { transform: [1, 0, 0, 1, dice(9), dice(5)] }), ...(dice(4) === 0 && { opacity: 0.5 }), ...(dice(3) === 0 && { clip: rectPath({ x: 5, y: 5, width: 40, height: 25 }) }) });
    let scene: Scene = [...Array.from({ length: 10 }, one), many(), many()];
    const scenes = [scene];
    for (let i = 0; i < 8; i++) {
      const at = dice(scene.length), [from, more] = [dice(4), dice(3)];
      const group = scene.findIndex((item) => item.type === 'group' && item.items.length > 1), own = scene[group];
      if (dice(3) === 0) scene = scene.map((item, j): Item => (item.type === 'group' && j >= at && j < at + 5 ? { ...item, transform: [1, 0, 0, 1, (item.transform?.[4] ?? 0) + from, (item.transform?.[5] ?? 0) - more] } : item));
      else if (own?.type === 'group' && dice(2)) scene = scene.with(group, { ...own, items: own.items.with(dice(own.items.length), one()) });
      else scene = from === 0 ? scene.toSpliced(at, more, one()) : from === 1 ? [...scene.slice(at), ...scene.slice(0, at)] : scene.with(i % 4, one());
      scenes.push(scene);
    }
    const { painter } = show(...scenes), [is, expected] = [pixels(painter), directly(scene)];
    expect(difference(is, expected), `seed ${seed}`).toBeLessThanOrEqual(3); // rounded once more where it is half transparent
  }
});

test('what is moved together goes as one, and half a pixel beside its place only until it rests', () => {
  const many = Array.from({ length: 30 }, (_, i) => box((i * 7) % 45, (i * 11) % 28, i * 8)), behind: Item = { type: 'path', path: rectPath({ x: 0, y: 0, width: 60, height: 40 }), fill: solid([0, 0, 90, 1]) };
  const at = (x: number, y: number): Scene => [behind, ...many.map((item): Item => (item.type === 'group' ? { ...item, transform: [1, 0, 0, 1, x, y] } : item)), box(1, 1)];
  const whole = [at(0, 0), at(0, 0), at(3, 1), at(6, 2), at(-4, 5)], half = at(2.5, 3.25);
  // Nothing is drawn directly, not even the one behind and the one above. A layer laid over another rounds a color by one or two.
  const looks = (scenes: readonly Scene[], like: Scene, anew = 0): void => {
    const { drawn, painter } = show(...scenes);
    expect(drawn).toBe(anew);
    expect(difference(pixels(painter), directly(like))).toBeLessThanOrEqual(3);
  };
  looks(whole, at(-4, 5));
  looks([...whole, half], at(3, 3));
  looks([...whole, half, half], half, many.length);
  looks([...whole, half, half, at(3.5, 3.25)], at(3.5, 3.25));
});

test('some of many are moved, over and under others', () => {
  const all = Array.from({ length: 24 }, (_, i) => box((i * 5) % 45, (i * 13) % 28, i * 10));
  const moved = (x: number): Scene => all.map((item, i): Item => (i >= 8 && i < 16 && item.type === 'group' ? { ...item, transform: [1, 0, 0, 1, x, -x] } : item));
  const { drawn, painter } = show(moved(0), moved(1), moved(2), moved(3), moved(-5));
  expect(drawn).toBe(0);
  expect(difference(pixels(painter), directly(moved(-5)))).toBeLessThanOrEqual(3);
});
