import { expect, test } from 'vitest';
import type { Frame, Group, Shape } from '../model.ts';
import { frameInParent } from '../geometry/transform.ts';
import { boundsOf, frameInGroup, fromPage, tidy, toPage } from './transform.ts';

const box: Frame = { x: 10, y: 20, width: 100, height: 40 };
const near = (frame: Frame) => Object.fromEntries(Object.entries(tidy(frame)).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 1000) / 1000 : value]));

test('the bounds of a turned frame are around all of it', () => {
  expect(near(boundsOf({ ...box, rotation: 90 }))).toEqual({ x: 40, y: -10, width: 40, height: 100 });
});

test('tidy frames say nothing that is the default', () => {
  expect(tidy({ ...box, rotation: 360, flipH: false })).toEqual(box);
  expect(tidy({ ...box, rotation: -90 }).rotation).toBe(270);
});

test('into a group is the opposite of out of it, whatever is turned and mirrored', () => {
  for (const rotation of [0, 30, 90, 200]) {
    for (const flipH of [false, true]) {
      for (const flipV of [false, true]) {
        const group = { inner: { x: 5, y: 7, width: 50, height: 80 }, frame: { x: 200, y: 100, width: 200, height: 100, rotation, flipH, flipV } };
        for (const child of [box, { ...box, rotation: 60, flipH: true }, { ...box, rotation: 170, flipV: true }, { ...box, height: 0 }]) {
          expect(near(frameInGroup(frameInParent(child, group), group))).toEqual(near(child));
        }
      }
    }
  }
});

test('a drawing in groups within groups has its place on the page, and the other way round', () => {
  const shape: Shape = { type: 'shape', id: '3', frame: { x: 1, y: 2, width: 10, height: 10 } };
  const group = (id: string, frame: Frame, children: Group['children']): Group => ({ type: 'group', id, frame, inner: { x: 0, y: 0, width: 100, height: 100 }, children });
  const document = { shapes: [group('1', { x: 0, y: 0, width: 200, height: 200, rotation: 90 }, [group('2', { x: 10, y: 10, width: 50, height: 50 }, [shape])])] };
  const path = ['shapes', 0, 'children', 0, 'children', 0];
  const placed = toPage(document, path, shape.frame!);
  expect(near(placed)).toEqual({ x: 168, y: 21, width: 10, height: 10, rotation: 90 });
  expect(near(fromPage(document, path, placed))).toEqual(shape.frame);
});
