import { expect, test } from 'vitest';
import { multiply, transformPoint } from '../../paint/scene.ts';
import type { Frame } from '../model.ts';
import { loadPresets, parseDefinition } from './presets.ts';
import { PRESET_ADJUSTMENTS } from './preset-adjustments.ts';
import { PRESET_SHAPES } from './preset-shapes.ts';
import { PRESET_WARPS } from './preset-warps.ts';
import { resolveGeometry, resolveHandles } from './shape.ts';
import { frameInParent, frameMatrix, scaleInGroup } from './transform.ts';

const presets = await loadPresets();
const round = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 || 0 : v));

test('a rounded rectangle follows its size and adjustment', () => {
  const { paths, textRect, sites } = resolveGeometry({ preset: 'roundRect', adjust: { adj: 25000 } }, 100, 40, presets);
  expect(round(paths[0]!.path)).toEqual([
    ['M', 0, 10], ['C', 0, 4.48, 4.48, 0, 10, 0], ['L', 90, 0], ['C', 95.52, 0, 100, 4.48, 100, 10], ['L', 100, 30], ['C', 100, 35.52, 95.52, 40, 90, 40],
    ['L', 10, 40], ['C', 4.48, 40, 0, 35.52, 0, 30], ['Z'],
  ]);
  expect(round(textRect)).toEqual({ x: 2.93, y: 2.93, width: 94.14, height: 34.14 });
  expect(round(sites[0])).toEqual({ x: 50, y: 0, angle: 270 });
});

test('the angles of arcs are those one sees, not the parameters of the ellipse', () => {
  const pie = resolveGeometry({ preset: 'pie', adjust: { adj1: 0, adj2: 45 * 60000 } }, 200, 100, presets).paths[0]!.path;
  const end = pie.findLast((command) => command[0] === 'C')!;
  const [x, y] = [end[5]! - 100, end[6]! - 50];
  expect(x).toBeCloseTo(y); // at 45° from the middle
  expect((x / 100) ** 2 + (y / 50) ** 2).toBeCloseTo(1);
});

test('an arc goes around once at most', () => {
  const turned = (sweep: number) => resolveGeometry({ custom: { paths: [{ commands: [['moveTo', 10, 5], ['arcTo', 5, 5, 0, sweep]] }] } }, 10, 10).paths[0]!.path;
  expect(turned(21600000)).toHaveLength(5);
  expect(turned(2.5 * 21600000)).toEqual(turned(21600000));
  expect(turned(-2.5 * 21600000)).toEqual(turned(-21600000));
});

test('without the definitions a preset is a rectangle', () => {
  expect(resolveGeometry({ preset: 'star5' }, 10, 10).paths[0]!.path).toHaveLength(5);
  expect(resolveGeometry({ preset: 'bentConnector3' }, 10, 10).paths[0]!.path).toEqual([['M', 0, 0], ['L', 10, 10]]);
});

test('coordinates of a path are scaled to the shape', () => {
  const { paths } = resolveGeometry({ custom: { paths: [{ width: 10, height: 20, stroke: false, commands: [['moveTo', 0, 0], ['lineTo', 10, 10], ['close'], ['lineTo', 5, 20]] }] } }, 100, 100);
  expect(paths).toEqual([{ path: [['M', 0, 0], ['L', 100, 50], ['Z'], ['M', 0, 0], ['L', 50, 100]], fill: 'norm', stroke: false }]);
});

test('handles have their limits as numbers', () => {
  expect(round(resolveHandles({ preset: 'chevron' }, 100, 50, presets)[0])).toMatchObject({ x: 75, y: 0, handle: { horizontal: { adjust: 'adj', min: 0, max: 200000 } } });
});

test('every preset gives finite outlines, at its defaults, at extremes and with no size', () => {
  for (const [definitions, find] of [[PRESET_SHAPES, presets.shape], [PRESET_WARPS, presets.warp]] as const) {
    for (const name of Object.keys(definitions)) {
      const custom = find(name)!;
      for (const factor of [1, 0, -3, 7]) {
        const adjust = Object.fromEntries(Object.entries(custom.adjust!).map(([key, value]) => [key, value * factor]));
        for (const [width, height] of [[120, 80], [0, 50], [0, 0]] as const) {
          const { paths, textRect } = resolveGeometry({ custom: { ...custom, adjust } }, width, height);
          expect(paths.length).toBeGreaterThan(0);
          const numbers = [...paths.flatMap(({ path }) => path.flat()), ...Object.values(textRect)].filter((value) => typeof value === 'number');
          if (!numbers.every(Number.isFinite)) throw new Error(`${name} × ${factor} at ${width} × ${height}`);
        }
      }
    }
  }
});

test('a callout that points into itself has no tip', () => { // in PowerPoint; by the definitions it had a notch
  const reach = (preset: string, adj1: number, adj2: number) => {
    const path = resolveGeometry({ preset, adjust: { adj1, adj2 } }, 100, 100, presets).paths[0]!.path, corners = path.filter(([type]) => type === 'M' || type === 'L').map((command) => command.slice(1) as number[]);
    return Math.min(...corners.map(([x, y]) => Math.max(Math.abs(x! - 50), Math.abs(y! - 50))));
  };
  for (const preset of ['wedgeRectCallout', 'wedgeRoundRectCallout']) expect([reach(preset, 0, 0), reach(preset, -30_000, 20_000)].map(Math.round)).toEqual([50, 50]);
  const start = (adj1: number) => {
    const [, x, y] = resolveGeometry({ preset: 'wedgeEllipseCallout', adjust: { adj1, adj2: 0 } }, 100, 100, presets).paths[0]!.path[0]! as readonly ['M', number, number];
    return Math.round(Math.hypot(x - 50, y - 50));
  };
  expect([0, -20_000, -70_000].map(start)).toEqual([50, 50, 70]);
});

test('the text of every preset has its place inside the shape', () => { // the standard has two sides of the pie's exchanged
  for (const name of Object.keys(PRESET_SHAPES)) {
    const { x, y, width, height } = resolveGeometry({ preset: name }, 300, 100, presets).textRect;
    expect([name, width > 0 && height > 0 && x > -1 && y > -1 && x + width < 301 && y + height < 101]).toEqual([name, true]);
  }
});

test('the short form of definitions', () => {
  expect(parseDefinition('adj 5;b 6|x */ w adj 10|x t xy adj 0 x - - -|0 r vc|l t x b|none 0 10 - M 1 x A 5 5 0 cd4 Z')).toEqual({
    adjust: { adj: 5, b: 6 },
    guides: [['x', '*/ w adj 10']],
    handles: [{ x: 'x', y: 't', type: 'xy', horizontal: { adjust: 'adj', min: 0, max: 'x' } }],
    sites: [{ angle: 0, x: 'r', y: 'vc' }],
    textRect: { left: 'l', top: 't', right: 'x', bottom: 'b' },
    paths: [{ fill: 'none', stroke: false, width: 10, commands: [['moveTo', 1, 'x'], ['arcTo', 5, 5, 0, 'cd4'], ['close']] }],
  });
});

test('ungrouping leaves everything where it is seen', () => {
  const inner: Frame = { x: 10, y: 20, width: 100, height: 50 };
  for (const flips of [{}, { flipH: true }, { flipV: true }, { flipH: true, flipV: true }]) {
    const group = { frame: { x: 5, y: 7, width: 300, height: 100, rotation: 30, ...flips }, inner };
    for (const child of [{ x: 20, y: 30, width: 30, height: 10, rotation: 20 }, { x: 40, y: 25, width: 20, height: 8, rotation: 90, flipH: true }] as Frame[]) {
      const within = scaleInGroup(child, group), beside = frameInParent(child, group);
      const seen = multiply(frameMatrix(group.frame), frameMatrix(within)), alone = frameMatrix(beside);
      for (const [x, y] of [[0, 0], [within.width, 0], [3, within.height]] as const) {
        expect(round(transformPoint(alone, x, y))).toEqual(round(transformPoint(seen, x, y)));
      }
    }
  }
});

test('the small table of adjustments says what the definitions say', () => {
  for (const [name, definition] of Object.entries(PRESET_SHAPES)) expect(PRESET_ADJUSTMENTS[name] ?? '', name).toBe(definition.slice(0, definition.indexOf('|')));
  expect(Object.keys(PRESET_ADJUSTMENTS).filter((name) => !(name in PRESET_SHAPES))).toEqual([]);
});
