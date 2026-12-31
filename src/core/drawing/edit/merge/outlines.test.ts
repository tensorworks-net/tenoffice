import { expect, test } from 'vitest';
import type { PathData } from '../../../paint/scene.ts';
import { subpaths } from '../../geometry/path.ts';
import { mergeOutlines, type Merging } from './outlines.ts';
import { areaOf, box, lengthOf, oval, polygon, randomOutline } from './testing.ts';
import { dice } from '../../../../../test/dice.ts';

const merged = (how: Merging, ...paths: PathData[]): PathData[] => mergeOutlines(paths.map((path) => [path]), how)!;
const letters = (path: PathData | undefined): string => (path ?? []).map(([letter]) => letter).join('');
const area = (how: Merging, ...paths: PathData[]): number => areaOf(merged(how, ...paths));

test('even-odd crossings apply within a path while distinct shapes of a group still overlap', () => {
  const square = box(0, 0, 60, 60), small = box(20, 20, 20, 20), group = [[...square, ...small], box(25, 25, 10, 10)];
  expect(areaOf(mergeOutlines([group, [square]], 'intersect')!)).toBeCloseTo(3600, 6);
  expect(areaOf(mergeOutlines([group, [square]], 'intersect', 'evenodd')!)).toBeCloseTo(3300, 6);
  expect(areaOf(mergeOutlines([[[...square, ...square]], [small]], 'union', 'evenodd')!)).toBeCloseTo(400, 6);
});

test('two boxes that overlap', () => {
  const a = box(0, 0, 100, 60), b = box(50, 30, 100, 60);
  expect(merged('union', a, b)).toEqual([[['M', 0, 0], ['L', 100, 0], ['L', 100, 30], ['L', 150, 30], ['L', 150, 90], ['L', 50, 90], ['L', 50, 60], ['L', 0, 60], ['Z']]]);
  expect(merged('intersect', a, b)).toEqual([[['M', 50, 30], ['L', 100, 30], ['L', 100, 60], ['L', 50, 60], ['Z']]]);
  expect([area('subtract', a, b), area('combine', a, b), ...merged('fragment', a, b).map((path) => areaOf([path]))].map(Math.round)).toEqual([4500, 9000, 4500, 1500, 4500]);
});

test('boxes side by side become one box', () => {
  expect(merged('union', box(0, 0, 50, 40), box(50, 0, 50, 40)).map(letters)).toEqual(['MLLLZ']);
  expect(merged('union', box(0, 0, 50, 40), box(50 + 5e-5, 1e-5, 50, 40)).map(letters)).toEqual(['MLLLZ']); // as files round
  expect(merged('intersect', box(0, 0, 50, 40), box(50, 0, 50, 40))).toEqual([]);
});

test('curves stay curves, and are cut where they cross', () => {
  const [both] = merged('union', oval(0, 0, 50, 50), oval(60, 0, 50, 50));
  expect(letters(both)).toMatch(/^MC+Z$/);
  const crossings = subpaths(both!)[0]!.segments.map(([start]) => start!).filter(([x]) => Math.abs(x - 30) < 1e-6);
  expect(crossings.map(([, y]) => Math.round(Math.abs(y)))).toEqual([40, 40]);
  // The lens between two circles.
  expect(area('intersect', oval(0, 0, 50, 50), oval(60, 0, 50, 50))).toBeCloseTo(2 * 2500 * Math.acos(0.6) - 60 * 40, -1);
});

test('the same outline twice is itself, however it is drawn', () => {
  const circle = oval(0, 0, 50, 50);
  for (const other of [circle, oval(0, 0, 50, 50, 0, true), oval(0, 0, 50, 50, Math.PI / 2), oval(0, 0, 50, 50, 0.4)]) {
    expect(areaOf(merged('union', circle, other))).toBeCloseTo(areaOf([circle]), 0);
    expect(merged('subtract', circle, other)).toEqual([]);
    expect(merged('combine', circle, other)).toEqual([]);
    expect(merged('fragment', circle, other)).toHaveLength(1);
  }
  expect(letters(merged('union', circle, circle)[0])).toBe('MCCCCZ');
});

test('a circle in a box touches it at its sides', () => {
  const circle = oval(50, 50, 50, 50), square = box(0, 0, 100, 100);
  expect(merged('union', square, circle).map(letters)).toEqual(['MLLLZ']);
  expect(merged('fragment', square, circle)).toHaveLength(5);
  expect(letters(merged('intersect', square, circle)[0])).toBe('MCCCCZ');
});

test('what is inside becomes a hole, and holes stay holes', () => {
  const ring = [...oval(0, 0, 50, 50), ...oval(0, 0, 25, 25, 0, true)];
  expect(subpaths(merged('subtract', box(0, 0, 90, 90), box(30, 30, 30, 30))[0]!)).toHaveLength(2);
  expect(area('union', ring, box(100, 0, 10, 10))).toBeCloseTo(areaOf([ring]) + 100, 3);
  expect(area('union', ring, oval(0, 0, 25, 25))).toBeCloseTo(areaOf([oval(0, 0, 50, 50)]), 3);
});

test('several paths of a shape are one area', () => {
  expect(areaOf(mergeOutlines([[box(0, 0, 50, 50), box(25, 0, 50, 50)], [box(0, 0, 10, 10)]], 'subtract')!)).toBeCloseTo(75 * 50 - 100, 6);
});

test('an outline that crosses itself is filled as it is painted', () => {
  expect(area('union', polygon([0, 0], [40, 40], [40, 0], [0, 40]))).toBeCloseTo(800, 6);
});

const RUNS = Number(process.env['FUZZ'] ?? 25), SEED = Number(process.env['SEED'] ?? 1);

test('areas add up', () => {
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const die = dice(seed), roll = (): number => die(2 ** 30) / 2 ** 30, [a, b] = [randomOutline(roll), randomOutline(roll)], single = (path: PathData): number => area('union', path);
    const both = area('intersect', a, b), one = single(a), other = single(b), room = 0.01 * lengthOf([a, b]) + 0.1;
    const near = (value: number, wanted: number, what: string): void => { if (Math.abs(value - wanted) > room) expect.fail(`seed ${seed}: ${what} is ${value}, not ${wanted}\n${JSON.stringify([a, b])}`); };
    near(area('union', a, b), one + other - both, 'the union');
    near(area('subtract', a, b), one - both, 'the first alone');
    near(area('combine', a, b), one + other - 2 * both, 'what is in one only');
    near(area('fragment', a, b), one + other - both, 'the sum of the fragments');
    const c = randomOutline(roll), all = merged('fragment', a, b, c);
    if (Math.abs(areaOf(all) - area('union', a, b, c)) > room + 0.01 * lengthOf([c])) expect.fail(`seed ${seed}: three`);
    for (const piece of all) if (areaOf([piece]) <= 0) expect.fail(`seed ${seed}: an empty fragment`);
  }
}, 600_000);

test('a curve that comes back to where it was is not taken for one that goes there directly', () => {
  const loops: PathData = [['M', 70, 70], ['C', 40, 10, 10, 0, 40, 20], ['C', 30, 70, 80, 40, 20, 10], ['C', 80, 60, 40, 50, 70, 70], ['Z']];
  const both = merged('union', loops, box(10, 10, 40, 7.44));
  expect(areaOf(mergeOutlines([both, [loops]], 'intersect')!)).toBeCloseTo(area('union', loops), 0);
});

test('what would take an application minutes, or make thousands of pieces, is refused', () => {
  const bars = (count: number): PathData[][] => Array.from({ length: count }, (_, i) => [i % 2 ? box(i * 5, 0, 3, 5 * count) : box(0, i * 5, 5 * count, 3)]);
  expect(mergeOutlines(bars(20), 'fragment')).toHaveLength(310);
  expect(mergeOutlines(bars(90), 'fragment')).toBeUndefined();
  expect(mergeOutlines(bars(90), 'union')).toHaveLength(1); // one shape, however many went into it
  expect(mergeOutlines(bars(6000), 'union')).toBeUndefined();
});
