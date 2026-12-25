import { expect, test } from 'vitest';
import type { Shape } from '../model.ts';
import { PRESET_SHAPES } from '../geometry/preset-shapes.ts';
import { loadPresets } from '../geometry/presets.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { frameMatrix } from '../geometry/transform.ts';
import { applyAll } from '../../document/op.ts';
import { transformPoint, type PathData } from '../../paint/scene.ts';
import { addPoint, contoursOf, drawn, editPoints, moveControl, movePoint, pathOf, removePoint, setClosed, setSegment, type Contour } from './points.ts';

const presets = await loadPresets();
const selection = { drawings: [{ path: ['shapes', 0] }] };
const rect: Shape = { type: 'shape', id: '1', geometry: { preset: 'rect' }, frame: { x: 10, y: 10, width: 100, height: 50 } };
const line = (path: PathData) => path.map(([letter, ...values]) => `${letter}${values.map((value) => Math.round((value as number) * 10) / 10 || 0).join(' ')}`).join(' ');
const edited = (shape: Shape, change: Parameters<typeof editPoints>[2]): Shape => {
  const document = { shapes: [shape] };
  return applyAll(document, editPoints(document, selection, change, { presets }).ops).shapes[0]!;
};
// The first outline as it is on the page.
const seen = ({ geometry, frame }: Shape) => resolveGeometry(geometry, frame!.width, frame!.height, presets).paths[0]!.path
  .flatMap((command) => (command.length > 1 ? [transformPoint(frameMatrix(frame!), command.at(-2) as number, command.at(-1) as number).map((value) => Math.round(value * 10) / 10 || 0)] : []));

test('moving a point makes the frame fit and leaves the others where they are', () => {
  const shape = edited(rect, movePoint({ contour: 0, node: 0 }, [-20, -10]));
  expect(shape.frame).toEqual({ x: -10, y: 0, width: 120, height: 60 });
  expect(seen(shape)).toEqual([[-10, 0], [110, 10], [110, 60], [10, 60]]);
});

test('so too in a shape that is turned and mirrored', () => {
  const turned: Shape = { ...rect, frame: { ...rect.frame!, rotation: 30, flipH: true } }, before = seen(turned);
  expect(seen(edited(turned, movePoint({ contour: 0, node: 2 }, [130, 80]))).toSpliced(2, 1)).toEqual(before.toSpliced(2, 1));
});

test('contours go through the same places as the outline, for every preset', () => {
  const ends = (path: PathData) => path.flatMap((command) => (command.length > 1 ? [command.slice(-2) as unknown as [number, number]] : []));
  const covers = (some: [number, number][], all: [number, number][]) => all.every(([x, y]) => some.some(([a, b]) => Math.hypot(a - x, b - y) < 0.01));
  for (const preset of Object.keys(PRESET_SHAPES)) {
    const outline = ends(resolveGeometry({ preset }, 120, 90, presets).paths.flatMap(({ path }) => path)), found = ends(pathOf(contoursOf({ preset }, 120, 90, { presets })));
    expect(covers(found, outline) && covers(outline, found), preset).toBe(true);
  }
});

const triangle: Contour[] = [{ path: 0, closed: true, nodes: [{ at: [0, 0] }, { at: [10, 0] }, { at: [10, 10] }] }];

test('points are added, taken away, and joined by lines or curves', () => {
  expect(line(pathOf(addPoint({ contour: 0, node: 0 })(triangle)))).toBe('M0 0 L5 0 L10 0 L10 10 Z');
  expect(line(pathOf(addPoint({ contour: 0, node: 2 })(triangle)))).toBe('M0 0 L10 0 L10 10 L5 5 Z');
  expect(line(pathOf(removePoint({ contour: 0, node: 1 })(triangle)))).toBe('M0 0 L10 10 Z');
  expect(removePoint({ contour: 0, node: 0 })(removePoint({ contour: 0, node: 1 })(triangle))[0]!.nodes).toHaveLength(2);
  const curved = setSegment({ contour: 0, node: 0 }, 'curve')(triangle);
  expect(line(pathOf(curved))).toBe('M0 0 C3.3 0 6.7 0 10 0 L10 10 Z');
  expect(line(pathOf(setSegment({ contour: 0, node: 0 }, 'line')(curved)))).toBe('M0 0 L10 0 L10 10 Z');
  expect(line(pathOf(setClosed(0, false)(triangle)))).toBe('M0 0 L10 0 L10 10');
});

test('a point added to a curve does not change it', () => {
  const [circle] = contoursOf({ preset: 'ellipse' }, 100, 100, { presets });
  const more = addPoint({ contour: 0, node: 0 }, 0.3)([circle!])[0]!;
  expect(more.nodes).toHaveLength(circle!.nodes.length + 1);
  const [x, y] = more.nodes[1]!.at;
  expect(Math.hypot(x - 50, y - 50)).toBeCloseTo(50, 0);
});

test('control points of a smooth point turn together', () => {
  const contours: Contour[] = [{ path: 0, closed: false, nodes: [{ at: [0, 0] }, { at: [10, 0], in: [5, 0], out: [20, 0] }, { at: [30, 0] }] }];
  const node = (keep?: 'corner' | 'smooth' | 'symmetric') => moveControl({ contour: 0, node: 1 }, 'in', [10, 5], keep)(contours)[0]!.nodes[1];
  expect(node()).toEqual({ at: [10, 0], in: [10, 5], out: [20, 0] });
  expect(node('smooth')).toEqual({ at: [10, 0], in: [10, 5], out: [10, -10] });
  expect(node('symmetric')).toEqual({ at: [10, 0], in: [10, 5], out: [10, -5] });
});

test('what someone has drawn becomes a shape', () => {
  expect(drawn([{ path: 0, closed: false, nodes: [{ at: [10, 10] }, { at: [30, 50] }] }], false)).toEqual({
    frame: { x: 10, y: 10, width: 20, height: 40 },
    geometry: { custom: { paths: [{ width: 254000, height: 508000, fill: 'none', commands: [['moveTo', 0, 0], ['lineTo', 254000, 508000]] }] } },
  });
});
