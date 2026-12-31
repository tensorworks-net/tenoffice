import { expect, test } from 'vitest';
import { flatten, isInside, outlineBounds } from '../../core/drawing/geometry/path.ts';
import { solid, type PathData, type Stroke } from '../../core/paint/scene.ts';
import { closedStroke, dashOf } from './lines.ts';
import { sectionLines } from './strokes.ts';

const straight: PathData = [['M', 0, 0], ['L', 144, 0]];
const paint = solid([128, 64, 32, 0.5]);

function bands(kind: number, stroke: Stroke, path = straight): PathData {
  const [line] = sectionLines([{ type: 'path', path, stroke }], stroke, kind, false);
  if (line?.type !== 'path' || line.fill !== paint) throw new Error('Expected one fill with the original paint');
  return line.path;
}

test('a thick and a thin line have a clear gap and a shared round end', () => {
  const path = bands(2, { width: 10, cap: 'round', paint }), lines = flatten(path);
  expect(outlineBounds(path)).toEqual({ x: -5, y: -5, width: 154, height: 10 });
  expect([-4, 0, 2, 4].map((y) => isInside(lines, [10, y]))).toEqual([true, true, false, true]);
  expect(isInside(lines, [-2, 2])).toBe(true);
  const square = flatten(bands(2, { width: 10, cap: 'square', paint }));
  expect(isInside(square, [-4, 2])).toBe(false);
  expect(isInside(square, [-4, 4])).toBe(true);
});

test('the inner and outer bands end together on a bent dash and leave arrowheads untouched', () => {
  const stroke: Stroke = { width: 10, cap: 'butt', join: 'miter', paint, dash: dashOf(2, 10, 'butt')! };
  const path: PathData = [['M', 0, 0], ['L', 40, 0], ['L', 40, 110]];
  const lines = flatten(bands(1, stroke, path));
  for (const x of [36, 44]) expect([35, 41, 75, 81].map((y) => isInside(lines, [x, y]))).toEqual([true, false, false, true]);
  expect(isInside(lines, [40, 35])).toBe(false);
  const head = { type: 'path', path, stroke: { ...stroke } } as const;
  expect(sectionLines([{ type: 'path', path, stroke }, head], stroke, 4, false)[1]).toBe(head);
});

test('a closed figure starts dashing on its last edge, separate figures have separate ends', () => {
  const box: PathData = [['M', 0, 0], ['L', 80, 0], ['L', 80, 50], ['L', 0, 50], ['Z']];
  for (const cap of ['round', 'butt', 'square'] as const) {
    const stroke = { width: 4, cap, paint, dash: dashOf(2, 4, cap)! };
    const single = closedStroke(box, stroke, false);
    expect(single.path.slice(0, 2)).toEqual([['M', 0, 50], ['L', 0, 0]]);
    expect(single.stroke.dashOffset ?? 0).toBe(cap === 'round' ? -4 : cap === 'square' ? -2 : 0);
    const many = closedStroke([...box, ...straight], stroke, false);
    expect(many.stroke).toBe(stroke);
    expect(many.path).toEqual([...box.slice(0, 4), ['L', 0, 0], ...straight]);
  }
});

test('a thin pen, unknown compound type or excessive dash count keeps the ordinary stroke', () => {
  const path: PathData = [['M', 0, 0], ['L', 1e12, 0]];
  for (const [kind, width] of [[1, 1], [5, 2], [3, 2]] as const) {
    const stroke = { paint, width, dash: [16, 8] };
    expect(sectionLines([{ type: 'path', path, stroke }], stroke, kind, false)).toEqual([{ type: 'path', path, stroke }]);
  }
  expect(dashOf(2.5, 1, 'round')).toBeUndefined();
});
