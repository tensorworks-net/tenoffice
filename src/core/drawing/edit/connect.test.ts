import { expect, test } from 'vitest';
import type { Drawing, Geometry, Shape } from '../model.ts';
import { loadPresets } from '../geometry/presets.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { frameMatrix } from '../geometry/transform.ts';
import { applyAll } from '../../document/op.ts';
import { transformPoint } from '../../paint/scene.ts';
import { move, rotate } from './arrange.ts';
import { endsOf, route, sitesOf } from './connect.ts';

const presets = await loadPresets();
const round = (values: readonly number[]) => values.map((value) => Math.round(value * 10) / 10 || 0);
const box = (id: string, x: number, y: number): Shape => ({ type: 'shape', id, geometry: { preset: 'rect' }, frame: { x, y, width: 100, height: 50 } });

// The corners a connector really goes through, by the definition of its preset.
function corners(start: Parameters<typeof route>[0], end: Parameters<typeof route>[1], preset = 'bentConnector3') {
  const { frame, geometry } = route(start, end, { preset });
  const matrix = frameMatrix(frame);
  const path = resolveGeometry(geometry, frame.width, frame.height, presets).paths[0]!.path;
  return path.map((command) => transformPoint(matrix, command.at(-2) as number, command.at(-1) as number));
}

test('sites are numbered from the top against the clock, and turn with the shape', () => {
  const sites = (more: object) => sitesOf(box('1', 0, 0), { x: 0, y: 0, width: 100, height: 50, ...more }, { presets }).map(({ at, out }) => [...round(at), Math.round(out)]);
  expect(sites({})).toEqual([[50, 0, 270], [0, 25, 180], [50, 50, 90], [100, 25, 0]]);
  expect(sites({ rotation: 90 })[0]).toEqual([75, 25, 0]);
  expect(sites({ flipH: true })[1]).toEqual([100, 25, 0]);
});

test('an elbow connector leaves and arrives the way its shapes face, wherever they are', () => {
  for (const [x, y] of [[200, 100], [200, -100], [-200, 100], [-200, -100], [10, 80], [-10, 80], [100, 0], [-100, 0], [0, 100], [0, -100]] as const) {
    for (const from of [0, 90, 180, 270]) {
      for (const to of [0, 90, 180, 270]) {
        const points = corners({ at: [0, 0], out: from }, { at: [x, y], out: to }), label = `${x}, ${y}: ${from} → ${to}`;
        const heading = ([a, b]: readonly number[], [c, d]: readonly number[]) => (Math.hypot(c! - a!, d! - b!) < 0.2 ? undefined : Math.round(((Math.atan2(d! - b!, c! - a!) * 180) / Math.PI + 360) % 360 / 90) * 90 % 360);
        expect(Math.hypot(points[0]![0], points[0]![1]), label).toBeLessThan(0.1);
        expect(Math.hypot(points.at(-1)![0] - x, points.at(-1)![1] - y), label).toBeLessThan(0.1);
        expect([from, undefined], label).toContain(heading(points[0]!, points[1]!));
        expect([(to + 180) % 360, undefined], label).toContain(heading(points.at(-2)!, points.at(-1)!));
      }
    }
  }
});

test('a free elbow has its bend in the middle; one that was moved stays', () => {
  expect(route({ at: [0, 0] }, { at: [100, 40] }, { preset: 'bentConnector3' })).toMatchObject({ geometry: { preset: 'bentConnector3' }, frame: { x: 0, y: 0, width: 100, height: 40 } });
  const moved: Geometry = { preset: 'bentConnector3', adjust: { adj1: 20000 } };
  expect(route({ at: [0, 0] }, { at: [300, 40] }, moved).geometry).toBe(moved);
  expect(route({ at: [0, 0] }, { at: [300, 40] }, { preset: 'bentConnector3', adjust: { adj1: 150000 } }).geometry).toEqual({ preset: 'bentConnector3' });
});

const line = (more: Partial<Shape> = {}): Shape => ({
  type: 'shape', id: '3', geometry: { preset: 'straightConnector1' }, frame: { x: 100, y: 25, width: 100, height: 0 }, connector: { start: { shape: '1', site: 3 }, end: { shape: '2', site: 1 } }, ...more,
});
const ends = (drawing: Drawing) => endsOf(drawing.frame!).map(round);

test('a connector follows the shapes it holds on to', () => {
  const document = { shapes: [box('1', 0, 0), box('2', 200, 0), line()] };
  const { ops } = move(document, { drawings: [{ path: ['shapes', 1] }] }, [0, 100], { presets });
  expect(ends(applyAll(document, ops).shapes[2]!)).toEqual([[100, 25], [200, 125]]);
  const turned = applyAll(document, rotate(document, { drawings: [{ path: ['shapes', 0] }] }, 90, { presets }).ops);
  expect(ends(turned.shapes[2]!)).toEqual([[50, 75], [200, 25]]);
});

test('moved with its shapes it just moves; moved alone it lets go', () => {
  const document = { shapes: [box('1', 0, 0), box('2', 200, 0), line()] };
  const all = move(document, { drawings: [0, 1, 2].map((i) => ({ path: ['shapes', i] })) }, [10, 0], { presets });
  expect(all.ops).toHaveLength(3);
  const alone = applyAll(document, move(document, { drawings: [{ path: ['shapes', 2] }] }, [0, 10], { presets }).ops);
  expect(alone.shapes[2]).toMatchObject({ connector: {}, frame: { x: 100, y: 35, width: 100, height: 0 } });
  expect((alone.shapes[2] as Shape).connector).toEqual({});
});

test('it follows a shape that moves with its group, and one whose other shape is gone stays there', () => {
  const group: Drawing = { type: 'group', id: '9', frame: { x: 200, y: 0, width: 100, height: 50 }, inner: { x: 0, y: 0, width: 100, height: 50 }, children: [box('2', 0, 0)] };
  const document = { shapes: [group, line({ connector: { start: { shape: '77', site: 3 }, end: { shape: '2', site: 1 } } })] };
  const { ops } = move(document, { drawings: [{ path: ['shapes', 0] }] }, [50, 50], { presets });
  expect(ends(applyAll(document, ops).shapes[1]!)).toEqual([[100, 25], [250, 75]]);
});
