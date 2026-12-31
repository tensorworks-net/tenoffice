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

test('or becomes as wide or as high as another', () => {
  const others = [box(500, 0, 80, 30), box(300, 300, 80, 200)];
  const result = snap(box(100, 100, 78, 31), others, { edges: { x: [1], y: [0] }, sizes: true, tolerance: 3 });
  expect(result).toMatchObject({ dx: 2, dy: 1, lines: [] });
  expect(result.gaps).toEqual([
    { axis: 'x', from: 300, to: 380, at: 400 }, { axis: 'x', from: 100, to: 180, at: expect.any(Number) }, // the nearer one of the two
    { axis: 'y', from: 0, to: 30, at: 540 }, { axis: 'y', from: 101, to: 131, at: expect.any(Number) },
  ]);
  expect(snap(box(100, 100, 78, 31), others, { edges: { x: [1], y: [0] }, tolerance: 3 })).toMatchObject({ dx: 0, dy: 0, gaps: [] });
});

test('a guide point attracts a nearby corner or center only when both coordinates meet', () => {
  const guides = [{ direction: 'point', at: [200, 100] }] as const;
  expect(snap(box(192, 86), [], { guides })).toMatchObject({ dx: -2, dy: 4 });
  expect(snap(box(202, 223), [], { guides })).toMatchObject({ dx: 0, dy: 0 });
  expect(snap(box(196, 97), [], { guides, edges: { x: [1], y: [1] } })).toMatchObject({ dx: 0, dy: 0 });
});

test('an angled guide draws the moving handle onto the nearest point on that line', () => {
  const guides = [{ direction: 'angled', at: [15, 15], angle: Math.PI / 4 }] as const;
  const near = snap(box(100, 104), [], { guides, edges: { x: [0], y: [0] } });
  expect(near.dx).toBeCloseTo(2);
  expect(near.dy).toBeCloseTo(-2);
  expect(snap(box(15, 56), [], { guides })).toMatchObject({ dx: 0, dy: 0 });
});
