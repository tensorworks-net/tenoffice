import { expect, test } from 'vitest';
import type { Rect } from '../../paint/scene.ts';
import { snap } from './snap.ts';

const box = (x: number, y: number, width = 10, height = 10): Rect => ({ x, y, width, height });

test('edges and middles snap to those of others, and the lines say to what', () => {
  const result = snap(box(102, 200), [box(100, 0, 50, 20)]);
  expect(result).toMatchObject({ dx: -2, dy: 0 });
  expect(result.lines).toEqual([{ axis: 'x', at: 100, from: 0, to: 210 }]);
  expect(snap(box(118, 200), [box(100, 0, 50, 20)])).toMatchObject({ dx: 2, lines: [{ at: 125 }] });
});

test('nothing near, nothing done; or the grid', () => {
  expect(snap(box(33, 44), [box(100, 200)])).toEqual({ dx: 0, dy: 0, lines: [], gaps: [] });
  expect(snap(box(33, 44), [], { grid: 10 })).toMatchObject({ dx: -3, dy: -4 });
});

test('the middle of the slide and guides', () => {
  const within = box(0, 0, 720, 540);
  expect(snap(box(353, 100), [], { within })).toMatchObject({ dx: 2, lines: [{ axis: 'x', at: 360, from: 0, to: 540 }] });
  expect(snap(box(203, 303), [], { within, guides: [{ direction: 'vertical', at: 200 }, { direction: 'horizontal', at: 300 }] })).toMatchObject({ dx: -3, dy: -3, lines: [{ axis: 'x', at: 200 }, { axis: 'y', at: 300 }] });
});

test('the same distance as between others', () => {
  const others = [box(0, 0), box(30, 0)];
  const after = snap(box(62, 3, 10, 13), others, { tolerance: 2.5 });
  expect(after.dx).toBe(-2);
  expect(after.gaps).toEqual([{ axis: 'x', from: 10, to: 30, at: 5 }, { axis: 'x', from: 40, to: 60, at: expect.any(Number) }]);
  expect(snap(box(47, 3, 10, 13), [box(0, 0), box(90, 0)], { tolerance: 2.5 })).toMatchObject({ dx: -2 + 0, gaps: [{ from: 10, to: 45 }, { from: 55, to: 90 }] });
});

test('when resizing only the side that is dragged snaps', () => {
  expect(snap(box(1, 0, 97), [box(0, 100, 100)], { edges: { x: [1], y: [] } })).toMatchObject({ dx: 2, dy: 0, lines: [{ axis: 'x', at: 100 }], gaps: [] });
});
