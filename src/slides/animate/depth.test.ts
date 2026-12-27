import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { paintScene, type Context } from '../../core/paint/canvas.ts';
import { rectPath, solid, type GroupItem, type Item, type Scene } from '../../core/paint/scene.ts';
import { IN_DEPTH } from './depth.ts';
import { paintTransition } from './transition.ts';

const size = { width: 960, height: 540 };
const slide = (red: number, green: number): Scene => [{ type: 'group', items: [{ type: 'path', path: rectPath({ x: 0, y: 0, ...size }), fill: solid([red, green, 0, 1]) }] }];
const before = slide(255, 0), after = slide(0, 255);
const play = (type: string, share: number, options = {}): Item[] => [...paintTransition({ type, options }, share, before, after, size, IN_DEPTH)];
const numbers = (value: unknown): number[] => (typeof value === 'number' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbers) : []);
// The strips and pieces of a slide that are seen.
const shows = (items: Scene, scene: Scene): GroupItem[] =>
  items.flatMap((item) => (item.type !== 'group' ? [] : item.items.includes(scene[0]!) ? [item] : shows(item.items, scene)));
// How much of the picture shows each: the first is red, the other one green.
function seen(scene: Scene): readonly [before: number, after: number] {
  const context = createCanvas(96, 54).getContext('2d') as unknown as Context, counts = [0, 0];
  context.scale(0.1, 0.1);
  for (const _ of [1, 2]) paintScene(context, scene, { moving: true, createCanvas: (width, height) => createCanvas(width, height) as unknown as OffscreenCanvas });
  const { data } = context.getImageData(0, 0, 96, 54);
  for (let i = 0; i < data.length; i += 4) for (const color of [0, 1]) if (data[i + color]! > 100 && data[i + 1 - color]! < 100) counts[color]! += 4 / data.length;
  return counts as [number, number];
}

test('the options PowerPoint 2021 uses when no option is given', () => {
  for (const [type, options] of [['warp', { dir: 'out' }], ['doors', { dir: 'horz' }], ['window', { dir: 'horz' }], ['glitter', { pattern: 'diamond' }]] as const) {
    expect(JSON.stringify(play(type, 0.4)) === JSON.stringify(play(type, 0.4, options)), type).toBe(true);
  }
});

test.each(Object.keys(IN_DEPTH))('%s goes from one slide to the other', (type) => {
  for (const options of [{}, { dir: 'u' }, { dir: 'r', invX: '1' }, { dir: 'horz', pattern: 'diamond' }, { dir: 'out', pattern: 'rectangle' }, { isContent: '1' }, { isInverted: '1', dir: 'd' }, { dir: 'nowhere' }]) {
    for (const share of [0, 1e-9, 0.2, 0.5, 0.8, 1 - 1e-9, 1]) expect(numbers(play(type, share, options)).every(Number.isFinite)).toBe(true);
    expect(seen(play(type, 0.001, options))[0], JSON.stringify(options)).toBeGreaterThan(0.95);
    expect(seen(play(type, 0.999, options))[1], JSON.stringify(options)).toBeGreaterThan(0.95);
  }
});

test('a side of a cube is higher where it is nearer', () => {
  const strips = shows(play('prism', 0.5), before).map(({ transform }) => transform![3]);
  expect(strips.length).toBeGreaterThan(20);
  expect(strips.every((high, i) => i === 0 || high > strips[i - 1]!)).toBe(true);
  expect(strips.at(-1)).toBeCloseTo(1, 1);
  // Level ones, where it turns upward.
  expect(shows(play('prism', 0.5, { dir: 'u' }), before).every(({ transform }) => transform![0] !== 1 && transform![1] === 0)).toBe(true);
});

test('what is on the back of a card can be read', () => {
  expect(shows(play('flip', 0.3), after)).toEqual([]);
  const turned = shows(play('flip', 0.7), after);
  expect(turned.length).toBeGreaterThan(20);
  expect(turned.every(({ transform }) => transform![0] > 0)).toBe(true);
  expect(shows(play('flip', 0.7), before)).toEqual([]);
});

test('a slide that stands before them is one piece', () => {
  expect(shows(play('conveyor', 0.5), after)).toHaveLength(2);   // and its reflection
});
