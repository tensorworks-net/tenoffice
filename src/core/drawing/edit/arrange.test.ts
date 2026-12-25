import { expect, test } from 'vitest';
import type { Drawing, Frame, Group, Shape } from '../model.ts';
import { applyAll, get, type Edit, type Path } from '../../document/op.ts';
import { flip, move, nudge, place, resize, resizeFrame, rotate } from './arrange.ts';
import { drawingAt, type DrawingSelection } from './places.ts';
import { toPage } from './transform.ts';

const shape = (id: string, x: number, y: number, width = 100, height = 50, more: Partial<Shape> & { rotation?: number } = {}): Shape => {
  const { rotation, ...rest } = more;
  return { type: 'shape', id, frame: { x, y, width, height, ...(rotation && { rotation }) }, ...rest };
};
const on = (...shapes: Drawing[]) => ({ shapes });
const select = (...paths: (number | Path)[]): DrawingSelection => ({ drawings: paths.map((path) => ({ path: typeof path === 'number' ? ['shapes', path] : path })) });
const after = <D>(document: D, { ops }: Edit<unknown>): D => applyAll(document, ops);
const frames = (document: { shapes: readonly Drawing[] }) => document.shapes.map(({ frame }) => round(frame!));
const round = (frame: Frame) => Object.fromEntries(Object.entries(frame).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 100) / 100 || 0 : value]));

test('moving says only what is new', () => {
  const document = on(shape('1', 0, 0), shape('2', 10, 10));
  expect(move(document, select(0, 1), [5, 0]).ops).toEqual([{ path: ['shapes', 0, 'frame', 'x'], set: 5 }, { path: ['shapes', 1, 'frame', 'x'], set: 15 }]);
  expect(nudge(document, select(0), 'up').ops).toEqual([{ path: ['shapes', 0, 'frame', 'y'], set: -6 }]);
});

test('what is locked stays', () => {
  const document = on(shape('1', 0, 0, 100, 50, { locks: ['move', 'resize', 'rotate'] }));
  for (const edit of [move(document, select(0), [5, 5]), resize(document, select(0), 'se', [5, 5]), rotate(document, select(0), 5), place(document, select(0), { x: 9, width: 9, rotation: 9 })]) expect(edit.ops).toEqual([]);
});

test('a drawing without a frame gets the one it has shown so far', () => {
  const document = on({ type: 'shape', id: '1', placeholder: { type: 'title' } });
  const frameOf = () => ({ x: 10, y: 20, width: 30, height: 40 });
  expect(move(document, select(0), [1, 1], { frameOf }).ops).toEqual([{ path: ['shapes', 0, 'frame'], set: { x: 11, y: 21, width: 30, height: 40 } }]);
  expect(move(document, select(0), [1, 1]).ops).toEqual([]);
});

test('resizing holds the opposite side, or the middle', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 };
  expect(round(resizeFrame(box, 'e', [10, 99]))).toMatchObject({ x: 0, y: 0, width: 110, height: 50 });
  expect(round(resizeFrame(box, 'nw', [10, 10]))).toMatchObject({ x: 10, y: 10, width: 90, height: 40 });
  expect(round(resizeFrame(box, 'e', [10, 0], { centered: true }))).toMatchObject({ x: -10, width: 120 });
  expect(round(resizeFrame(box, 'se', [100, 50], { proportional: true }))).toMatchObject({ x: 0, y: 0, width: 200, height: 100 });
  expect(round(resizeFrame(box, 'e', [100, 0], { proportional: true }))).toMatchObject({ x: 0, y: -25, width: 200, height: 100 });
});

test('a turned shape is resized along its own axes', () => {
  const turned = { x: 0, y: 0, width: 100, height: 50, rotation: 90 };
  // Its right side is at the bottom of the page. The left one, at the top, stays: its middle is 50, -25.
  expect(round(resizeFrame(turned, 'e', [0, 20]))).toMatchObject({ x: -10, y: 10, width: 120, height: 50, rotation: 90 });
});

test('dragged past its other side a shape is mirrored, but not a chart', () => {
  expect(round(resizeFrame({ x: 0, y: 0, width: 100, height: 50 }, 'e', [-150, 0]))).toMatchObject({ x: -50, width: 50, flipH: true });
  const document = on({ type: 'chart', id: '1', frame: { x: 0, y: 0, width: 100, height: 50 }, chart: {} as never });
  expect(frames(after(document, resize(document, select(0), 'e', [-150, 0])))).toEqual([{ x: -50, y: 0, width: 50, height: 50 }]);
});

test('pictures keep their proportions when a corner is dragged', () => {
  const document = on({ type: 'picture', id: '1', locks: ['aspect'], frame: { x: 0, y: 0, width: 100, height: 50 }, image: { type: 'image' } });
  expect(frames(after(document, resize(document, select(0), 'se', [100, 50])))).toEqual([{ x: 0, y: 0, width: 200, height: 100 }]);
  expect(frames(after(document, resize(document, select(0), 'e', [100, 0])))).toEqual([{ x: 0, y: 0, width: 200, height: 50 }]);
  expect(frames(after(document, place(document, select(0), { height: 100 })))).toEqual([{ x: 0, y: 0, width: 200, height: 100 }]);
});

test('several are resized as one', () => {
  const document = on(shape('1', 0, 0), shape('2', 100, 50, 50, 100, { rotation: 90 }));
  // Around both is 0, 0 to 175, 125: the second lies on its side.
  expect(frames(after(document, resize(document, select(0, 1), 'e', [175, 0])))).toEqual([{ x: 0, y: 0, width: 200, height: 50 }, { x: 225, y: 0, width: 50, height: 200, rotation: 90 }]);
});

test('turning goes about the middle of each, or of all', () => {
  const document = on(shape('1', 0, 0), shape('2', 100, 0));
  expect(frames(after(document, rotate(document, select(0, 1), 90)))).toEqual([{ x: 0, y: 0, width: 100, height: 50, rotation: 90 }, { x: 100, y: 0, width: 100, height: 50, rotation: 90 }]);
  expect(frames(after(document, rotate(document, select(0, 1), 90, { together: true })))).toEqual([{ x: 50, y: -50, width: 100, height: 50, rotation: 90 }, { x: 50, y: 50, width: 100, height: 50, rotation: 90 }]);
  expect(rotate(on(shape('1', 0, 0, 1, 1, { rotation: 350 })), select(0), 10).ops).toEqual([{ path: ['shapes', 0, 'frame', 'rotation'], set: undefined }]);
});

test('mirroring is what a mirror shows', () => {
  const document = on(shape('1', 0, 0, 100, 50, { rotation: 30 }), shape('2', 200, 0));
  expect(frames(after(document, flip(document, select(0), 'horizontal')))[0]).toEqual({ x: 0, y: 0, width: 100, height: 50, rotation: 330, flipH: true });
  const both = frames(after(document, flip(document, select(0, 1), 'horizontal')));
  expect(both[1]!['x'] as number).toBeLessThan(both[0]!['x'] as number);
});

test('distances in a group are those of the page, and the group closes around its children', () => {
  const group: Group = { type: 'group', id: '9', frame: { x: 100, y: 100, width: 200, height: 100, rotation: 90 }, inner: { x: 0, y: 0, width: 100, height: 50 }, children: [shape('1', 0, 0, 20, 20), shape('2', 80, 30, 20, 20)] };
  const document = on(group);
  const child = ['shapes', 0, 'children', 0], other = ['shapes', 0, 'children', 1];
  const where = (of: typeof document, path: Path) => round(toPage(of, path, drawingAt(of, path)!.frame!));
  const before = where(document, child), still = where(document, other);
  const moved = after(document, move(document, select(child), [30, -50]));
  expect(where(moved, child)).toEqual({ ...before, x: (before['x'] as number) + 30, y: (before['y'] as number) - 50 });
  expect(where(moved, other)).toEqual(still);
  const { inner, children } = get(moved, ['shapes', 0]) as Group;
  expect(round(inner)).toEqual({ x: round(children[0]!.frame!)['x'], y: round(children[0]!.frame!)['y'], width: 125, height: 65 });
});

test('a table that is resized has its columns and rows share the difference', () => {
  const document = on({ type: 'table', id: '1', frame: { x: 0, y: 0, width: 100, height: 40 }, table: { columns: [{ id: '1', width: 25 }, { id: '2', width: 75 }], rows: [{ id: '3', height: 40, cells: [] }] } });
  expect(resize(document, select(0), 'e', [100, 0]).ops).toEqual([
    { path: ['shapes', 0, 'frame', 'width'], set: 200 },
    { path: ['shapes', 0, 'table', 'columns', 0, 'width'], set: 50 },
    { path: ['shapes', 0, 'table', 'columns', 1, 'width'], set: 150 },
  ]);
});

test('what is in a selected group goes with the group', () => {
  const document = on({ type: 'group', id: '9', frame: { x: 0, y: 0, width: 10, height: 10 }, inner: { x: 0, y: 0, width: 10, height: 10 }, children: [shape('1', 0, 0, 10, 10)] });
  expect(move(document, select(['shapes', 0, 'children', 0], 0), [1, 0]).ops).toEqual([{ path: ['shapes', 0, 'frame', 'x'], set: 1 }]);
});
