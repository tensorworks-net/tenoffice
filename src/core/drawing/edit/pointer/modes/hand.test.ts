import { describe, expect, test } from 'vitest';
import { distanceTo, flatten, type Point } from '../../../geometry/path.ts';
import type { Shape } from '../../../model.ts';
import { pathOf } from '../../points.ts';
import { dice } from '../../../../../../test/dice.ts';
import { fitted } from './fit.ts';
import { recognized } from './recognize.ts';
import { comeBack } from './trace.ts';

// A hand along a line through these corners, or along a curve: it trembles slowly and a little, and is seen at every pixel or so.
const TURN = 2 * Math.PI;
type Curve = (share: number) => Point;
function hand(curve: Curve, { seed = 1, count = 160, tremble = 0.8, from = 0, to = 1 }: { seed?: number; count?: number; tremble?: number; from?: number; to?: number } = {}): Point[] {
  const roll = dice(seed), waves = Array.from({ length: 6 }, (_, i) => [((roll(1000) - 500) / 500) * tremble * 0.5, 1 + i * 2, roll(1000) / 160] as const);
  const off = (share: number, k: number): number => waves.filter((_, i) => i % 2 === k).reduce((sum, [high, times, start]) => sum + high * Math.sin(times * share * TURN + start), 0);
  return Array.from({ length: count }, (_, i): Point => {
    const share = from + ((to - from) * i) / (count - 1), [x, y] = curve(share);
    return [Math.round((x + off(share, 0)) / 0.75) * 0.75, Math.round((y + off(share, 1)) / 0.75) * 0.75];
  });
}
const along = (corners: readonly Point[], closed: boolean): Curve => {
  const all = closed ? [...corners, corners[0]!] : corners, lengths = all.slice(1).map(([x, y], i) => Math.hypot(x - all[i]![0], y - all[i]![1])), whole = lengths.reduce((sum, long) => sum + long, 0);
  return (share) => {
    let left = (((share % 1) + 1) % 1 || (share && !closed ? 1 : 0)) * whole, i = 0;
    while (i < lengths.length - 1 && left > lengths[i]!) left -= lengths[i++]!;
    const [a, b, part] = [all[i]!, all[i + 1]!, left / lengths[i]!];
    return [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part];
  };
};
const oval = (x: number, y: number, a: number, b: number, turned = 0): Curve => (share) => {
  const [u, v] = [a * Math.cos(share * TURN), b * Math.sin(share * TURN)], angle = (turned * Math.PI) / 180;
  return [x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle)];
};
const farthest = (way: readonly Point[], nodes: ReturnType<typeof fitted>, closed = false): number => {
  const lines = flatten(pathOf([{ path: 0, closed, nodes }]), 0.02);
  return Math.max(...way.map((at) => distanceTo(lines, at)));
};

describe('fitting curves', () => {
  test('a wave takes a few points and is where the hand was', () => {
    const way = hand((share) => [260 * share, 60 * Math.sin(13 * share)]), nodes = fitted(way, 1);
    expect(nodes.length).toBeLessThan(12);
    expect(farthest(way, nodes)).toBeLessThan(2);
  });

  test('it goes on in the same direction where one curve takes over from another', () => {
    const nodes = fitted(hand(oval(0, 0, 80, 50)), 1, true);
    expect(nodes.length).toBeLessThan(8);
    for (const { at, in: into, out } of nodes) {
      const [a, b] = [[at[0] - into![0], at[1] - into![1]], [out![0] - at[0], out![1] - at[1]]] as const;
      expect((a[0] * b[0] + a[1] * b[1]) / Math.hypot(...a) / Math.hypot(...b)).toBeCloseTo(1, 6);
    }
  });

  test('corners stay corners, between straight lines', () => {
    const corners: Point[] = [[0, 0], [160, 0], [160, 90], [0, 90]], nodes = fitted(hand(along(corners, true), { from: 0.1, to: 1.095, tremble: 0.5 }), 1, true);
    expect(nodes).toHaveLength(4);
    for (const { at, in: into, out } of nodes) {
      expect([into, out]).toEqual([undefined, undefined]);
      expect(Math.min(...corners.map(([x, y]) => Math.hypot(x - at[0], y - at[1])))).toBeLessThan(2.5);
    }
  });

  test('a corner that fell between two places is where the lines meet', () => {
    const nodes = fitted([[0, 0], [8, 8], [16, 16], [24, 24], [36, 24], [44, 16], [52, 8], [60, 0]], 1);
    expect(nodes.map(({ at }) => at.map(Math.round))).toEqual([[0, 0], [30, 30], [60, 0]]);
  });

  test('a straight line is two points, and few places are no trouble', () => {
    expect(fitted(hand((share) => [200 * share, 70 * share]), 1)).toHaveLength(2);
    expect(fitted([[0, 0]], 1)).toHaveLength(1);
    expect(fitted([[0, 0], [5, 5]], 1)).toHaveLength(2);
    expect(fitted([[0, 0], [5, 5], [5, 5], [0, 0], [5, 5]], 1).flatMap(({ at }) => at).every(Number.isFinite)).toBe(true);
  });

  test('a way of 5,000 places does not take long', () => {
    const way = Array.from({ length: 5_000 }, (_, i): Point => [i / 2, 200 * Math.sin(i / 50) + (i % 7) / 3]), before = performance.now();
    expect(fitted(way, 1).length).toBeLessThan(500);
    expect(performance.now() - before).toBeLessThan(5000);
  });
});

test('what sticks out where a way closes is cut off, but not the ends of a way that crosses itself', () => {
  const ring = comeBack(hand(oval(0, 0, 60, 60), { from: 0, to: 1.03 }), 10, 20)!;
  expect(ring.length).toBeLessThan(158);
  expect(comeBack(hand((share) => { const t = 3 * share - 1.5; return [60 * t * t, 40 * (t ** 3 - t)]; }), 10, 20)).toBeUndefined();
  expect(comeBack([[0, 0], [1, 0], [0, 0]], 10, 20)).toBeUndefined();
});

describe('what was meant', () => {
  const said = (...strokes: Point[][]) => recognized(strokes) as Shape | undefined, presetOf = (one: Shape | undefined) => one?.geometry && 'preset' in one.geometry ? one.geometry.preset : undefined;
  const BOX: Point[] = [[20, 20], [180, 20], [180, 110], [20, 110]], TIP: Point[] = [[100, 20], [180, 140], [20, 140]], DIAMOND: Point[] = [[100, 20], [170, 80], [100, 140], [30, 80]];

  test('wherever the hand begins, whichever way it goes, whether it stops too soon or too late', () => {
    const outlines = [['rect', along(BOX, true)], ['ellipse', oval(100, 80, 80, 45)], ['ellipse', oval(100, 80, 60, 60)], ['triangle', along(TIP, true)], ['diamond', along(DIAMOND, true)]] as const;
    let wrong = 0;
    for (const [preset, curve] of outlines) {
      for (let seed = 0; seed < 100; seed++) {
        const from = seed / 37, long = 0.95 + (seed % 10) / 60, way = hand(curve, { seed, from, to: from + long, tremble: 1 + (seed % 4) });
        if (presetOf(said(seed % 2 ? way : way.toReversed())) !== preset) wrong++;
      }
    }
    expect(wrong).toBeLessThanOrEqual(5);  // of 500
  });

  test('a shape is where it was drawn, as large, and level', () => {
    const near = (value: number) => expect.closeTo(value, -0.8);
    expect(said(hand(along(BOX, true)))).toMatchObject({ frame: { x: near(20), y: near(20), width: near(160), height: near(90) } });
    expect(said(hand(along(BOX, true)))!.frame!.rotation).toBeUndefined();
    expect(said(hand(oval(100, 80, 80, 45)))).toMatchObject({ frame: { x: near(20), y: near(35), width: near(160), height: near(90) } });
    expect(said(hand(oval(100, 80, 80, 40, 30)))!.frame!.rotation).toBeCloseTo(30, -1);
    expect(said(hand(along([[60, 0], [130, 60], [70, 130], [0, 70]], true)))!.frame).toBeDefined();
    const turned = said(hand(along([[0, 0], [139, 80], [99, 149], [-40, 69]], true)))!;
    expect(turned).toMatchObject({ geometry: { preset: 'rect' }, frame: { rotation: near(30), width: near(160), height: near(80) } });
  });

  test('the tip of a triangle is where it was drawn, also below', () => {
    expect(said(hand(along([[60, 20], [180, 140], [20, 140]], true)))).toMatchObject({ geometry: { preset: 'triangle', adjust: { adj: expect.closeTo(25_000, -4) } } });
    expect(said(hand(along([[20, 20], [180, 20], [100, 140]], true)))).toMatchObject({ geometry: { preset: 'triangle' }, frame: { flipV: true, y: expect.closeTo(20, -1), height: expect.closeTo(120, -1) } });
  });

  test('lines, a little off level or not', () => {
    const level = said(hand((share) => [200 * share, 50 + 6 * share]))!;
    expect(level).toMatchObject({ connector: {}, geometry: { preset: 'line' }, frame: { height: 0 } });
    expect(said(hand((share) => [200 * share, 100 * share]))!.frame).toMatchObject({ width: expect.closeTo(200, -1), height: expect.closeTo(100, -1) });
  });

  test('arrows in one stroke, in two, and to both sides', () => {
    const ends = (one: Shape | undefined) => [one?.line?.head?.type, one?.line?.tail?.type], shaft = hand(along([[0, 0], [200, 60]], false)), head = hand(along([[176, 78], [200, 60], [172, 30]], false), { count: 40 });
    expect(ends(said(hand(along([[0, 0], [200, 60], [176, 78], [200, 60], [172, 30]], false))))).toEqual([undefined, 'triangle']);
    expect(ends(said(shaft, head))).toEqual([undefined, 'triangle']);
    expect(ends(said(head, shaft.toReversed()))).toEqual(['triangle', undefined]);
    expect(ends(said(shaft, head, hand(along([[30, -14], [0, 0], [20, 26]], false), { count: 40 })))).toEqual(['triangle', 'triangle']);
  });

  test('a box in four strokes', () => {
    const [a, b, c, d] = BOX as [Point, Point, Point, Point];
    expect(presetOf(said(...([[a, b], [d, c], [a, d], [b, c]] as const).map((side, seed) => hand(along(side, false), { seed, count: 50 }))))).toBe('rect');
  });

  test('what is something else stays as it was drawn', () => {
    const star = Array.from({ length: 10 }, (_, i): Point => { const far = i % 2 ? 30 : 80; return [100 + far * Math.sin((i * TURN) / 10), 100 - far * Math.cos((i * TURN) / 10)]; });
    const others: Curve[] = [
      along(star, true), (share) => [260 * share, 60 * Math.sin(13 * share)], (share) => [100 + 90 * share * Math.cos(20 * share), 100 + 90 * share * Math.sin(20 * share)], along([[0, 0], [100, 0], [100, 80]], false),
      along([[0, 0], [160, 0], [120, 80], [40, 80]], true), along([[0, 0], [60, 0], [60, 40], [120, 40], [120, 100], [0, 100]], true), along([[0, 0], [200, 0], [170, 25]], false),
    ];
    expect(others.map((curve, seed) => presetOf(said(hand(curve, { seed }))))).toEqual(others.map(() => undefined));
  });
});
